begin;
-- Apply after 202612220001_currency.sql. The Worker supplies the platform flag
-- from its deployment environment, never from request JSON.
alter table cw.companies add column emblem_allowed boolean not null default false;

create function cw.emblem_view(p jsonb, allowed boolean) returns jsonb
language sql immutable set search_path='' as $$
  select case when allowed then p else jsonb_set(p,'{look,bankEmblem}','false') end
$$;

create function cw.no_emblem_history(h jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select coalesce(jsonb_agg(cw.emblem_view(p,false) order by pos),'[]'::jsonb)
  from jsonb_array_elements(h) with ordinality as e(p,pos)
$$;

create function cw.without_emblem(p jsonb) returns jsonb
language sql volatile set search_path='' as $$
  select cw.emblem_view(p,false)||jsonb_build_object(
    'id',(p->>'id')::bigint+1,'at',floor(extract(epoch from clock_timestamp())*1000))
$$;

-- Existing companies start unapproved for logo use. Drop old opt-ins from
-- active and historical versions before any grant can be made.
update cw.companies set pub=cw.without_emblem(pub), history=cw.no_emblem_history(history)
 where pub#>'{look,bankEmblem}' = 'true'::jsonb
    or history @> '[{"look":{"bankEmblem":true}}]'::jsonb;

drop function cw.snapshot(cw.companies,boolean);
create function cw.snapshot(c cw.companies, authorized boolean, platform_emblem boolean) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'company',c.company,'contact',c.contact,'email',c.email,'approved',c.approved,'limit',c.device_cap,
    'emblemAllowed',c.emblem_allowed,
    'pub',cw.emblem_view(case when authorized then c.pub else cw.hydrate(c.pub,'{}') end,
      c.emblem_allowed and platform_emblem),
    'history',case when not authorized then '[]'::jsonb
                   when c.emblem_allowed and platform_emblem then c.history
                   else cw.no_emblem_history(c.history) end,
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
create or replace function public.cw_dispatch(action text, payload jsonb, identity jsonb)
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
  platform_emblem boolean := (identity->'platformEmblem' = 'true'::jsonb) is true;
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
        return jsonb_build_object('result',coalesce((select jsonb_agg(cw.snapshot(t,false,platform_emblem)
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
          'before',jsonb_build_object('approved',c.approved,'limit',c.device_cap,'emblemAllowed',c.emblem_allowed),
          'patch',payload-'email'),now());
      -- Revocation invalidates existing drafts even if the company is reapproved later.
      if c.emblem_allowed and payload->'emblemAllowed' = 'false'::jsonb then
        c.pub := cw.without_emblem(c.pub);
        c.history := cw.no_emblem_history(c.history);
      end if;
      update cw.companies set approved=coalesce((payload->>'approved')::boolean,approved),
        emblem_allowed=coalesce((payload->>'emblemAllowed')::boolean,emblem_allowed),
        pub=c.pub, history=c.history,
        device_cap=coalesce((payload->>'limit')::int,device_cap)
        where uid=c.uid returning * into c;
      delete from cw.sessions where uid=c.uid and sid in
        (select s.sid from cw.sessions s where s.uid=c.uid order by s.seen desc,s.sid offset (c.device_cap-reserved));
      return jsonb_build_object('result',cw.snapshot(c,false,platform_emblem));
    end if;
    if is_admin or action not in ('register','me','trial','publish','pair_claim','pair_revoke') then
      return '{"error":"forbidden"}';
    end if;
    if action='register' then
      insert into cw.companies(uid,email,company,contact,pub)
      values(actor_id,lower(identity->>'email'),payload->>'company',payload->>'contact',
        cw.emblem_view(payload->'pub',false)||jsonb_build_object('id',1,'at',floor(extract(epoch from now())*1000)))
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
      'status','ready','deviceId',screen.id,'pub',cw.display_publication(cw.emblem_view(c.pub,c.emblem_allowed and platform_emblem))),'fresh',true);
  end if;
  if action='publish' then
    if payload#>'{pub,look,bankEmblem}' = 'true'::jsonb and not (c.emblem_allowed and platform_emblem)
      then return '{"error":"emblem_disabled"}'; end if;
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
  return jsonb_build_object('result',cw.snapshot(c,live and fresh,platform_emblem),'fresh',fresh);
end;
$$;
revoke all on all functions in schema cw from public,anon,authenticated;
revoke all on function public.cw_dispatch(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.cw_dispatch(text,jsonb,jsonb) to service_role;
commit;
