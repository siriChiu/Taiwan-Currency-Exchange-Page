begin;
create schema cw;
revoke all on schema cw from public, anon, authenticated;
create table cw.companies (
  uid uuid primary key references auth.users(id) on delete cascade,
  email text not null unique check(email=lower(email)),
  company text not null check(length(company) between 1 and 80),
  contact text not null check(length(contact) between 1 and 80),
  approved boolean not null default false,
  device_cap int not null default 5 check(device_cap between 1 and 100),
  trial timestamptz,
  pub jsonb not null,
  source_slot bigint,
  history jsonb not null default '[]',
  submitted timestamptz not null default now()
);
create table cw.platform_admins (
  uid uuid primary key references auth.users(id) on delete cascade
);
create table cw.sessions (
  uid uuid not null references cw.companies on delete cascade,
  sid uuid not null references auth.sessions(id) on delete cascade,
  device uuid not null,
  seen timestamptz not null,
  primary key(uid,sid), unique(uid,device)
);
-- A challenge becomes a binding exactly once. The one-time code hash is
-- removed on claim. No cleartext credentials enter Postgres.
create table cw.pairs (
  id uuid primary key default gen_random_uuid(),
  secret_hash text unique not null check(secret_hash ~ '^[0-9a-f]{64}$'),
  code_hash text unique check(code_hash ~ '^[0-9a-f]{64}$'),
  expires timestamptz default now()+interval '5 minutes',
  uid uuid references cw.companies on delete cascade,
  name text check(length(name) between 1 and 40),
  seen timestamptz not null default now(),
  check ((uid is null and name is null and code_hash is not null and expires is not null)
      or (uid is not null and name is not null and code_hash is null and expires is null))
);
create index on cw.pairs(uid) where uid is not null;
create index on cw.pairs(expires) where uid is null;
create table cw.batches (
  slot bigint primary key, observed timestamptz not null,
  received timestamptz not null default now(), rates jsonb not null
);
create table cw.audit (
  actor uuid not null, company_uid uuid not null, event text not null,
  details jsonb not null, created timestamptz not null default now()
);
alter table cw.platform_admins enable row level security;
alter table cw.companies enable row level security;
alter table cw.sessions enable row level security;
alter table cw.pairs enable row level security;
alter table cw.batches enable row level security;
alter table cw.audit enable row level security;
revoke all on all tables in schema cw from public, anon, authenticated;

-- Preserve order and use a blank base for explicit missing prices.
create function cw.hydrate(p jsonb, rates jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_set(p,'{rates}',jsonb_agg(
     r || jsonb_build_object('base',coalesce(rates->>(r->>'code'),''))
     order by pos))
  from jsonb_array_elements(p->'rates') with ordinality as e(r,pos)
$$;

-- Calculate in NUMERIC and round once, matching the merchant-side BigInt quote.
create function cw.price(r jsonb) returns numeric language sql immutable set search_path='' as $$
  select round(case r->>'mode' when 'fixed' then
      nullif(r->>'base','')::numeric-(r->>'deduction')::numeric
    else nullif(r->>'base','')::numeric*(100-(r->>'deduction')::numeric)*0.01 end,
    (r->>'precision')::integer)
$$;

-- Return a projection, never a modified Store. Hide disabled currencies, raw
-- source prices, adjustments and all contact, session and billing information.
create function cw.display_publication(p jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_build_object('id',p->'id','at',p->'at','look',p->'look',
    'rates',coalesce(jsonb_agg(jsonb_build_object(
      'code',r->>'code','enabled',true,'precision',r->'precision',
      'paused',coalesce((r->>'paused')::boolean,false),'mode','fixed','deduction','0',
      'base',case when cw.price(r)>0 and not coalesce((r->>'paused')::boolean,false)
        then cw.price(r)::text else '' end) order by pos),'[]'))
  from jsonb_array_elements(p->'rates') with ordinality e(r,pos)
  where (r->>'enabled')::boolean
$$;

create function cw.snapshot(c cw.companies, authorized boolean) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'company',c.company,'contact',c.contact,'email',c.email,'approved',c.approved,'limit',c.device_cap,
    'pub',case when authorized then c.pub else cw.hydrate(c.pub,'{}') end,
    'history',case when authorized then c.history else '[]'::jsonb end,
    'devices',coalesce((
       select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,
        'type',d.mode,'last',floor(extract(epoch from d.seen)*1000)) order by d.seen desc)
       from (
         select s.device as id,left(s.device::text,8) as name,'manage' as mode,s.seen
         from cw.sessions s where s.uid=c.uid and s.seen>now()-interval '45 seconds'
         union all
         select p.id,p.name,'display',p.seen from cw.pairs p where p.uid=c.uid
       ) d),'[]'),
    'plan',jsonb_build_object(
      'status',case when c.trial is null then 'new'
                    when c.trial+interval '168 hours'>now() then 'trial' else 'expired' end,
      'trialStart',coalesce(floor(extract(epoch from c.trial)*1000),0),
      'start',coalesce(floor(extract(epoch from c.trial)*1000),0),
      'end',coalesce(floor(extract(epoch from c.trial+interval '168 hours')*1000),0),
      'auto',false,'cycle','M1','original',599,'paid',0,'periodsPaid',0))
$$;

-- Invoked only with a server-side service key. Identity comes from verified Auth,
-- never a browser JSON field. Company row locks cover allocation and publication.
create function public.cw_dispatch(action text, payload jsonb, identity jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid := (identity->>'actor')::uuid;
  session_id uuid := (identity->>'sid')::uuid;
  device_id uuid := (identity->>'device')::uuid;
  c cw.companies;
  b cw.batches;
  current_time_ms bigint;
  fresh boolean;
  live boolean;
  next_pub jsonb;
  is_admin boolean;
  new_slot bigint;
  observed_at timestamptz;
  screen cw.pairs;
  replaced uuid;
  reserved int;
begin
  if action='feed' then
    perform pg_advisory_xact_lock(79213015);
    new_slot := (payload->>'slot')::bigint;
    observed_at := (payload->>'observedAt')::timestamptz;
    select * into b from cw.batches order by slot desc limit 1;
    if b.slot>=new_slot then return '{"result":{"duplicate":true}}'; end if;
    if observed_at < b.observed or observed_at>now()+interval '10 seconds'
       or observed_at<=now()-interval '2 hours'
       or new_slot<>floor(extract(epoch from now())/3600) then
      return '{"error":"source_unavailable"}';
    end if;
    insert into cw.batches(slot,observed,rates) values(new_slot,observed_at,payload->'rates');
    return '{"result":{"ok":true}}';
  end if;

  if action='pair_start' then
    delete from cw.pairs where uid is null and expires<=now();
    insert into cw.pairs(code_hash,secret_hash)
      values(payload->>'codeHash',payload->>'secretHash') returning * into screen;
    return jsonb_build_object('result',jsonb_build_object(
      'expiresAt',floor(extract(epoch from screen.expires)*1000)));
  end if;

  if action='pair_view' then
    select * into screen from cw.pairs where secret_hash=payload->>'secretHash';
    if not found or screen.expires<=now() then return '{"error":"expired"}'; end if;
    if screen.uid is null then return '{"result":{"status":"pending"}}'; end if;
    -- Serialize against replacement/revocation, then re-check the binding under
    -- the company lock. No public request can choose the company or screen id.
    select * into c from cw.companies where uid=screen.uid for update;
    update cw.pairs set seen=now() where id=screen.id and uid=c.uid
      and secret_hash=payload->>'secretHash';
    if not found then return '{"error":"expired"}'; end if;
  else
    if not exists(select 1 from auth.sessions s join auth.users u on s.user_id=u.id
       where u.id=actor_id and s.id=session_id and u.email_confirmed_at is not null
         and lower(u.email)=lower(identity->>'email')) or device_id is null then
      return '{"error":"unauthorized"}';
    end if;
    if action='logout' then
      delete from cw.sessions where uid=actor_id and sid=session_id;
      return '{"result":{"ok":true}}';
    end if;

    is_admin := exists(select from cw.platform_admins where uid=actor_id);
    if action in ('list','review') then
      if not is_admin or exists(select from cw.companies where uid=actor_id) then
        return '{"error":"forbidden"}';
      end if;
      if (identity->>'mfa')::boolean is not true then return '{"error":"mfa_required"}'; end if;
      if action='list' then
        return jsonb_build_object('result',coalesce((select jsonb_agg(cw.snapshot(t,false)
          order by t.submitted desc) from cw.companies t),'[]'));
      end if;
      select * into c from cw.companies where email=payload->>'email' for update;
      if not found then return '{"error":"not_registered"}'; end if;
      -- Never strand an account with every slot assigned to persistent screens.
      select count(*) into reserved from cw.pairs where uid=c.uid;
      if coalesce((payload->>'limit')::int,c.device_cap)<=reserved then
        return '{"error":"device_limit"}';
      end if;
      insert into cw.audit values(actor_id,c.uid,action,jsonb_build_object(
          'before',jsonb_build_object('approved',c.approved,'limit',c.device_cap),
          'patch',payload-'email'),now());
      update cw.companies set approved=coalesce((payload->>'approved')::boolean,approved),
        device_cap=coalesce((payload->>'limit')::int,device_cap)
        where uid=c.uid returning * into c;
      delete from cw.sessions where uid=c.uid and sid in
        (select s.sid from cw.sessions s where s.uid=c.uid order by s.seen desc,s.sid offset (c.device_cap-reserved));
      return jsonb_build_object('result',cw.snapshot(c,false));
    end if;
    if is_admin or action not in ('register','me','trial','publish','pair_claim','pair_revoke') then
      return '{"error":"forbidden"}';
    end if;
    if action='register' then
      insert into cw.companies(uid,email,company,contact,pub)
      values(actor_id,lower(identity->>'email'),payload->>'company',payload->>'contact',
        payload->'pub'||jsonb_build_object('id',1,'at',floor(extract(epoch from now())*1000)))
      on conflict(uid) do nothing;
    end if;

    select * into c from cw.companies where uid=actor_id for update;
    if not found then return '{"error":"not_registered"}'; end if;
    if c.email<>lower(identity->>'email') then return '{"error":"forbidden"}'; end if;
    select count(*) into reserved from cw.pairs where uid=c.uid;
    if exists(select from cw.pairs where uid=c.uid and id=device_id) then
      return '{"error":"device_limit"}';
    end if;
    delete from cw.sessions where uid=c.uid and seen<=now()-interval '45 seconds';
    if exists(select from cw.sessions s where s.uid=c.uid and
        ((s.device=device_id and s.sid<>session_id) or (s.sid=session_id and s.device<>device_id))) then
      return '{"error":"device_limit"}';
    end if;
    -- A TV signs in only to claim once, then signs out. Count its permanent
    -- binding, without charging a second slot for the transient login. Keep
    -- one slot available for the company's manager even when currently offline.
    if action='pair_claim' then
      if not c.approved or c.trial is null or c.trial+interval '168 hours'<=now() then
        return '{"error":"forbidden"}';
      end if;
      select * into screen from cw.pairs where code_hash=payload->>'codeHash'
        and uid is null for update;
      if not found or screen.expires<=clock_timestamp() then return '{"error":"expired"}'; end if;
      replaced := (payload->>'replaceId')::uuid;
      if replaced is not null then
        -- All checks precede deletion. A failed update rolls back the entire RPC.
        delete from cw.pairs where uid=c.uid and id=replaced;
        if not found then return '{"error":"expired"}'; end if;
      elsif reserved+greatest(1,(select count(*) from cw.sessions where uid=c.uid))>=c.device_cap then
        return '{"error":"device_limit"}';
      end if;
      update cw.pairs set uid=c.uid,name=payload->>'name',code_hash=null,
        expires=null,seen=now() where id=screen.id;
      insert into cw.audit values(actor_id,c.uid,action,
        jsonb_build_object('device',screen.id,'replaced',replaced),now());
      return '{"result":{"ok":true}}';
    end if;

    if not exists(select from cw.sessions s where s.uid=c.uid and s.sid=session_id)
       and reserved+(select count(*) from cw.sessions s where s.uid=c.uid)>=c.device_cap then
      return '{"error":"device_limit"}';
    end if;
    insert into cw.sessions(uid,sid,device,seen)
       values(c.uid,session_id,device_id,now())
       on conflict(uid,sid) do update set seen=excluded.seen;

    if action='pair_revoke' then
      delete from cw.pairs where uid=c.uid and id=(payload->>'id')::uuid returning * into screen;
      if not found then return '{"error":"expired"}'; end if;
      insert into cw.audit values(actor_id,c.uid,action,jsonb_build_object('device',screen.id),now());
      return '{"result":{"ok":true}}';
    end if;
    if action='trial' then
      if not c.approved then return '{"error":"not_approved"}'; end if;
      if c.trial is null then
        update cw.companies set trial=now() where uid=c.uid returning * into c;
        insert into cw.audit values(actor_id,c.uid,action,'{}',now());
      elsif c.trial+interval '168 hours'<=now() then return '{"error":"expired"}';
      end if;
    end if;

  end if;

  -- Rule versions and source versions share one monotonic publication id.
  -- Materialize an hourly change on the next read, without creating a user edit.
  perform pg_advisory_xact_lock_shared(79213015);
  select * into b from cw.batches order by slot desc limit 1;
  fresh := b.slot is not null and b.observed>now()-interval '2 hours';
  live := c.approved and c.trial is not null and c.trial+interval '168 hours'>now();
  current_time_ms := floor(extract(epoch from clock_timestamp())*1000);
  if live and fresh and c.source_slot is distinct from b.slot then
    next_pub := cw.hydrate(c.pub,b.rates)||jsonb_build_object(
      'id',(c.pub->>'id')::bigint+1,'at',floor(extract(epoch from b.received)*1000));
    update cw.companies set pub=next_pub,source_slot=b.slot where uid=c.uid returning * into c;
  end if;
  if action='pair_view' then
    if not live or not fresh or jsonb_array_length(c.history)=0 then return '{"result":{"status":"stopped"}}'; end if;
    return jsonb_build_object('result',jsonb_build_object(
      'status','ready','deviceId',screen.id,'pub',cw.display_publication(c.pub)),'fresh',true);
  end if;
  if action='publish' then
    if not live then return '{"error":"forbidden"}'; end if;
    if not fresh then return '{"error":"source_unavailable"}'; end if;
    if c.pub->>'id' is distinct from payload->>'expectedId' then return '{"error":"conflict"}'; end if;
    next_pub := cw.hydrate(payload->'pub',b.rates)||jsonb_build_object(
      'id',(c.pub->>'id')::bigint+1,'at',current_time_ms);
    if exists (
      select from jsonb_array_elements(next_pub->'rates') r
       where (r->>'enabled')::boolean and r->>'base'<>'' and
       cw.price(r)<=0
    ) then return '{"error":"invalid"}'; end if;
    update cw.companies set history=jsonb_build_array(pub)||
      case when jsonb_array_length(history)>=20 then history-19 else history end,
      pub=next_pub where uid=c.uid returning * into c;
    insert into cw.audit values(actor_id,c.uid,action,jsonb_build_object(
      'version',next_pub->'id','slot',b.slot),now());
  end if;
  return jsonb_build_object('result',cw.snapshot(c,live and fresh),'fresh',fresh);
end;
$$;
revoke all on all functions in schema cw from public,anon,authenticated;
revoke all on function public.cw_dispatch(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.cw_dispatch(text,jsonb,jsonb) to service_role;
commit;
