begin;
-- Two memberships, one verified Auth identity. Existing grants, shop data,
-- the public RPC gateway and its feed-recovery wrapper stay unchanged.
-- Replace the three implementations in place so the private ACLs survive.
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
    if action in ('admin_check','list','review','feed_status') then
      if not is_admin then
        return '{"error":"forbidden"}';
      end if;
      -- A verified administrator may enroll a factor. No merchant data
      -- or administrative capabilities are available before AAL2.
      if action='admin_check' then return '{"result":{"allowed":true}}'; end if;
      if (identity->>'mfa')::boolean is not true then return '{"error":"mfa_required"}'; end if;
      if action='feed_status' then
        select * into b from cw.batches order by slot desc limit 1;
        return jsonb_build_object('result',jsonb_build_object(
          'observedAt',b.observed,
          'current',coalesce(b.slot=floor(extract(epoch from now())/3600),false),
          'fresh',coalesce(b.observed>now()-interval '2 hours',false),
          'count',(select count(*) from jsonb_object_keys(b.rates))));
      end if;
      if action='list' then
        return jsonb_build_object('result',coalesce((select jsonb_agg(cw.snapshot(t,false,platform_emblem)
          order by t.submitted desc) from cw.companies t),'[]'));
      end if;
      select * into c from cw.companies where email=payload->>'email' for update;
      if not found then return '{"error":"not_registered"}'; end if;
      -- Reviewing your own store would allow self-approval and quota changes.
      if c.uid=actor_id or lower(c.email)=lower(identity->>'email') then return '{"error":"forbidden"}'; end if;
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
    if action not in ('register','me','publish','pair_claim','pair_revoke') then
      return '{"error":"forbidden"}';
    end if;
    if action='register' then
      insert into cw.companies(uid,email,company,contact,pub)
      values(actor_id,lower(identity->>'email'),payload->>'company',payload->>'contact',
        cw.emblem_view(payload->'pub',false)||jsonb_build_object('id',1,'at',floor(extract(epoch from now())*1000)))
      on conflict(uid) do nothing;
    end if;

    select * into c from cw.companies where uid=actor_id for update;
    if not found and is_admin then return '{"error":"forbidden"}'; end if;
    if not found then return '{"error":"not_registered"}'; end if;
    if c.email<>lower(identity->>'email') then return '{"error":"forbidden"}'; end if;
    select count(*) into reserved from cw.pairs where uid=c.uid;
    if exists(select from cw.pairs where uid=c.uid and id=device_id) then
      return '{"error":"device_limit"}';
    end if;
    delete from cw.sessions where uid=c.uid and seen<=now()-interval '45 seconds';
    if exists(select from cw.sessions s where s.uid=c.uid and s.sid=session_id and s.device<>device_id) then
      return '{"error":"device_limit"}';
    end if;
    -- The company lock serializes replacement of this browser's prior session.
    -- Never consume a second management seat on reauthentication, or evict
    -- a different device. Pair claims are transient, not a new management lease.
    if action in ('me','register') then
      delete from cw.sessions s where s.uid=c.uid and s.device=device_id and s.sid<>session_id;
    elsif exists(select from cw.sessions s where s.uid=c.uid and s.device=device_id and s.sid<>session_id) then
      return '{"error":"device_limit"}';
    end if;
    -- A TV signs in only to claim once, then signs out. Count its permanent
    -- binding, without charging a second slot for the transient login. Keep
    -- one slot available for the company's manager even when currently offline.
    if action='pair_claim' then
      if not c.approved then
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
  end if;

  -- Rule versions and source versions share one monotonic publication id.
  -- Materialize an hourly change on the next read, without creating a user edit.
  perform pg_advisory_xact_lock_shared(79213015);
  select * into b from cw.batches order by slot desc limit 1;
  fresh := b.slot is not null and b.observed>now()-interval '2 hours';
  live := c.approved;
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
  return jsonb_build_object('result',cw.snapshot(c,live and fresh,platform_emblem)
    ||case when is_admin then '{"hasAdmin":true}'::jsonb else '{}'::jsonb end,'fresh',fresh);
end;
$$;

create or replace function cw.worker_before_admin_roles(action text, payload jsonb, identity jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid;
  result jsonb;
  observation cw.rate_observations;
  observed_at timestamptz;
  fetched_at timestamptz;
  cash jsonb;
  user_email text;
  target_email text;
  invitation cw.merchant_invites;
  banner_version uuid;
  banner_data text;
  company_row cw.companies;
  next_appearance jsonb;
  credential text := nullif(current_setting('request.headers',true),'')::jsonb->>'x-cw-worker';
begin
  if credential is null or credential !~ '^[a-f0-9]{64}$' or not exists (
    select from cw.worker_keys where digest=sha256(convert_to(credential,'UTF8'))
  ) then
    return '{"error":"unauthorized"}';
  end if;
  if action='banner_asset' then
    select image into banner_data from cw.platform_banner where version::text=payload->>'version';
    if not found then return '{"error":"not_found"}'; end if;
    return jsonb_build_object('result',jsonb_build_object('image',banner_data));
  end if;
  if action in ('banner_get','banner_set','banner_remove') then
    actor_id := (identity->>'actor')::uuid;
    if not exists(select 1 from auth.sessions s join auth.users u on s.user_id=u.id
       where u.id=actor_id and s.id=(identity->>'sid')::uuid
         and u.email_confirmed_at is not null and lower(u.email)=lower(identity->>'email'))
       or (identity->>'device')::uuid is null then return '{"error":"unauthorized"}'; end if;
    if not exists(select from cw.platform_admins where uid=actor_id) then return '{"error":"forbidden"}'; end if;
    if (identity->>'mfa')::boolean is not true then return '{"error":"mfa_required"}'; end if;
    if action='banner_get' then
      return jsonb_build_object('result',jsonb_build_object('version',(select version from cw.platform_banner)));
    end if;
    perform pg_advisory_xact_lock(79213018);
    if action='banner_remove' then
      update cw.platform_banner set version=null,image=null,updated_by=actor_id,updated_at=now();
      -- Removing the platform asset also clears past opt-ins, so a future
      -- upload cannot silently resurrect a removed banner on any merchant.
      update cw.companies set pub=cw.emblem_view(pub,false)||jsonb_build_object('id',(pub->>'id')::bigint+1),history=cw.no_emblem_history(history)
        where pub#>'{look,bankEmblem}'='true'::jsonb or history @> '[{"look":{"bankEmblem":true}}]'::jsonb;
      return '{"result":{"version":null}}';
    end if;
    banner_data := payload->>'image';
    if payload->'authorized' is distinct from 'true'::jsonb or banner_data is null
       or length(banner_data)>350000 or banner_data !~ '^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$'
       or length(banner_data)%4<>0 then return '{"error":"invalid"}'; end if;
    insert into cw.platform_banner(singleton,version,image,updated_by)
      values(true,gen_random_uuid(),banner_data,actor_id)
      on conflict(singleton) do update set version=excluded.version,image=excluded.image,
        updated_by=excluded.updated_by,updated_at=now()
      returning version into banner_version;
    return jsonb_build_object('result',jsonb_build_object('version',banner_version));
  end if;
  -- The database owns the platform flag. A worker deployment variable or
  -- browser JSON can never authorize an image which has not been uploaded.
  if action in ('register','register_invited','me','publish','appearance','pair_view','list','review') then
    perform pg_advisory_xact_lock_shared(79213018);
    select version into banner_version from cw.platform_banner;
    identity := identity || jsonb_build_object('platformEmblem',banner_version is not null);
  end if;
  if action='observe_mirror' then
    observed_at := (payload->>'observedAt')::timestamptz;
    fetched_at := (payload->>'fetchedAt')::timestamptz;
    cash := payload->'cashBuy';
    if payload->>'bank' is distinct from 'BOT' or payload->>'base' is distinct from 'TWD'
       or observed_at is null or fetched_at is null or observed_at>fetched_at
       or fetched_at>now()+interval '10 seconds'
       or jsonb_typeof(cash) is distinct from 'object' then
      return '{"error":"invalid"}';
    end if;
    if not (cash ?& array['USD','JPY','EUR','HKD','CNY','GBP','KRW','AUD','CAD','SGD','VND','THB','MYR','CHF','NZD','PHP','IDR','ZAR','SEK'])
       or (select count(*) from jsonb_object_keys(cash))<>19
       or not exists(select from jsonb_each(cash) where value<>'null'::jsonb)
       or exists(select from jsonb_each(cash) where value<>'null'::jsonb and
          case when jsonb_typeof(value)='string' and value#>>'{}' ~ '^[0-9]{1,8}(\.[0-9]{1,8})?$'
               then (value#>>'{}')::numeric<=0 else true end) then
      return '{"error":"invalid"}';
    end if;
    insert into cw.rate_observations(observed,source_fetched,cash_buy) values(observed_at,fetched_at,cash)
      on conflict(observed) do nothing;
    -- A changed payload with an identical source timestamp is not a new rate.
    if not exists(select from cw.rate_observations where observed=observed_at and cash_buy=cash) then
      return '{"error":"source_unavailable"}';
    end if;
    return '{"result":{"ok":true}}';
  end if;
  if action='ready' then
    return jsonb_build_object('result',jsonb_build_object(
      'accessMode','approval',
      'fresh',coalesce((select observed>now()-interval '2 hours'
                          from cw.batches order by slot desc limit 1),false),
      'admin',exists(select from cw.platform_admins)
    ));
  end if;
  if action in ('register','register_invited','merchant_invites_list','merchant_invite_create','merchant_invite_cancel') then
    actor_id := (identity->>'actor')::uuid;
    user_email := lower(identity->>'email');
    if not exists(select 1 from auth.sessions s join auth.users u on s.user_id=u.id
       where u.id=actor_id and s.id=(identity->>'sid')::uuid
         and u.email_confirmed_at is not null and lower(u.email)=user_email)
       or (identity->>'device')::uuid is null then
      return '{"error":"unauthorized"}';
    end if;
    if action in ('merchant_invites_list','merchant_invite_create','merchant_invite_cancel') then
      if not exists(select from cw.platform_admins where uid=actor_id) then return '{"error":"forbidden"}'; end if;
      if (identity->>'mfa')::boolean is not true then return '{"error":"mfa_required"}'; end if;
      if action='merchant_invites_list' then
        return jsonb_build_object('result',coalesce((select jsonb_agg(jsonb_build_object(
          'email',i.email,'company',i.company,'contact',i.contact,'limit',i.device_cap)
          order by i.created_at desc) from cw.merchant_invites i where i.claimed_at is null and i.cancelled_at is null),'[]'));
      end if;
      target_email := lower(btrim(payload->>'email'));
      if target_email is null or length(target_email)>254 or target_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
        return '{"error":"invalid"}';
      end if;
      perform pg_advisory_xact_lock(hashtextextended(target_email,79213017));
      if action='merchant_invite_cancel' then
        update cw.merchant_invites set cancelled_at=now() where email=target_email and claimed_at is null and cancelled_at is null;
        if not found then return '{"error":"conflict"}'; end if;
        return '{"result":{"ok":true}}';
      end if;
      if coalesce(length(btrim(payload->>'company')),0) not between 1 and 80
         or coalesce(length(btrim(payload->>'contact')),0) not between 1 and 80
         or coalesce(payload->>'limit','') !~ '^[0-9]{1,3}$'
         or (payload->>'limit')::int not between 1 and 100 then
        return '{"error":"invalid"}';
      end if;
      if target_email=user_email then return '{"error":"forbidden"}'; end if;
      if exists(select from cw.companies where email=target_email)
        or exists(select from cw.merchant_invites where email=target_email and cancelled_at is null) then
        return '{"error":"conflict"}';
      end if;
      insert into cw.merchant_invites(email,company,contact,device_cap,created_by)
      values(target_email,btrim(payload->>'company'),btrim(payload->>'contact'),(payload->>'limit')::int,actor_id)
      on conflict(email) do update set company=excluded.company,contact=excluded.contact,device_cap=excluded.device_cap,
        created_by=excluded.created_by,created_at=now(),claimed_at=null,cancelled_at=null
        where cw.merchant_invites.cancelled_at is not null
      returning * into invitation;
      if not found then return '{"error":"conflict"}'; end if;
      return jsonb_build_object('result',jsonb_build_object('email',invitation.email,'company',invitation.company,
        'contact',invitation.contact,'limit',invitation.device_cap));
    end if;
    -- Both approval and claim serialize by verified email; no client can select an invitation by ID.
    perform pg_advisory_xact_lock(hashtextextended(user_email,79213017));
    perform pg_advisory_xact_lock(hashtextextended(actor_id::text,79213016));
    if action in ('register','register_invited') then
      if not exists(select from cw.companies where uid=actor_id) then
        select * into invitation from cw.merchant_invites
          where email=user_email and claimed_at is null and cancelled_at is null for update;
        if found then
          if exists(select from cw.companies where email=user_email) then return '{"error":"conflict"}'; end if;
          insert into cw.companies(uid,email,company,contact,approved,device_cap,pub)
          values(actor_id,user_email,invitation.company,invitation.contact,true,invitation.device_cap,
            cw.emblem_view(jsonb_set(payload->'pub','{look,shop}',to_jsonb(invitation.company)),false)
              ||jsonb_build_object('id',1,'at',floor(extract(epoch from now())*1000)));
          update cw.merchant_invites set claimed_at=now() where email=user_email;
        elsif action='register_invited' then return '{"error":"not_invited"}';
        end if;
      end if;
      if action='register_invited' then action := 'me'; end if;
    end if;
  end if;
  if action='appearance' then
    -- Reuse the existing authenticated 'me' operation, including approval,
    -- device/session checks, source synchronization and the company row lock.
    -- This new action does not replace or change cw_dispatch at all.
    result := public.cw_dispatch('me','{}',identity);
    if result ? 'error' then return result; end if;
    if result#>'{result,approved}' is distinct from 'true'::jsonb then return '{"error":"forbidden"}'; end if;
    select * into company_row from cw.companies where uid=(identity->>'actor')::uuid for update;
    if not found then return '{"error":"not_registered"}'; end if;
    if payload#>'{look,bankEmblem}'='true'::jsonb and not (company_row.emblem_allowed and banner_version is not null)
      then return '{"error":"emblem_disabled"}'; end if;
    if company_row.pub->>'id' is distinct from payload->>'expectedId' then return '{"error":"conflict"}'; end if;
    if jsonb_typeof(payload->'look') is distinct from 'object' then return '{"error":"invalid"}'; end if;
    -- Leave the rates, observed time, source slot and first-setup state intact.
    next_appearance := company_row.pub || jsonb_build_object('look',payload->'look','id',(company_row.pub->>'id')::bigint+1);
    update cw.companies set history=case when jsonb_array_length(history)=0 then history else
      jsonb_build_array(pub)||case when jsonb_array_length(history)>=20 then history-19 else history end end,
      pub=next_appearance where uid=company_row.uid;
    insert into cw.audit values(company_row.uid,company_row.uid,'appearance',
      jsonb_build_object('version',next_appearance->'id'),now());
    action := 'me';
    payload := '{}';
  end if;
  result := public.cw_dispatch(action,payload,identity);
  -- Only an approved merchant with a grant (or an opted-in paired screen)
  -- receives a versioned asset reference. The uploaded bytes do not enter
  -- any merchant snapshot, polling response or publication history.
  if banner_version is not null and jsonb_typeof(result#>'{result,pub}')='object'
    and ((result#>'{result,emblemAllowed}'='true'::jsonb and result#>'{result,approved}'='true'::jsonb)
      or (action='pair_view' and result#>'{result,pub,look,bankEmblem}'='true'::jsonb)) then
    result := jsonb_set(result,'{result,pub,bannerVersion}',to_jsonb(banner_version));
  end if;
  -- Only a fully authorized admin may see the historic archive status.
  -- Do not set current/fresh or hydrate a merchant's quote from this archive.
  if action='feed_status' and result ? 'result' and result->'result'->>'observedAt' is null then
    select * into observation from cw.rate_observations order by observed desc limit 1;
    if found then
      return jsonb_build_object('result',jsonb_build_object(
        'observedAt',observation.observed,'current',false,'fresh',false,'archived',true,
        'count',(select count(*) from jsonb_each(observation.cash_buy) where value<>'null'::jsonb)));
    end if;
  end if;
  return result;
end;
$$;

create or replace function cw.worker_before_feed_recovery(action text,payload jsonb,identity jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  credential text := nullif(current_setting('request.headers',true),'')::jsonb->>'x-cw-worker';
  actor_id uuid;
  actor_email text;
  actor_role text;
  has_shop boolean;
  issued_at timestamptz;
  target_email text;
  target_uid uuid;
  target_role text;
  next_role text;
  target_status text;
  expected_role text;
begin
  if credential is null or credential !~ '^[a-f0-9]{64}$' or not exists (
    select from cw.worker_keys where digest=sha256(convert_to(credential,'UTF8'))
  ) then return '{"error":"unauthorized"}'; end if;

  if action in ('admin_check','admin_permissions','admin_members','admin_invite','admin_role','admin_remove',
    'list','review','merchant_invites_list','merchant_invite_create','merchant_invite_cancel',
    'banner_get','banner_set','banner_remove','feed_status','feed_refresh_check') then
    actor_id := (identity->>'actor')::uuid;
    actor_email := lower(identity->>'email');
    if not exists(select 1 from auth.sessions s join auth.users u on s.user_id=u.id
      where u.id=actor_id and s.id=(identity->>'sid')::uuid and u.email_confirmed_at is not null
        and lower(u.email)=actor_email)
      or (identity->>'device')::uuid is null then return '{"error":"unauthorized"}'; end if;
    -- Serialize membership mutations and claims; operational requests hold a
    -- shared lock until their transaction completes, and see the current role.
    if action in ('admin_check','admin_invite','admin_role','admin_remove') then
      perform pg_advisory_xact_lock(79213019);
    else
      perform pg_advisory_xact_lock_shared(79213019);
    end if;
    has_shop := exists(select from cw.companies where uid=actor_id and email=actor_email);
    select role into actor_role from cw.platform_admins where uid=actor_id;
    if action='admin_check' then
      if actor_role is null then
        perform pg_advisory_xact_lock(hashtextextended(actor_email,79213017));
        perform pg_advisory_xact_lock(hashtextextended(actor_id::text,79213016));
        -- Only the address verified by Auth may receive this invitation.
        -- A saved merchant password alone cannot activate a new admin grant.
        select created_at into issued_at from cw.platform_admin_invites
          where email=actor_email and claimed_at is null for update;
        if not found then return '{"error":"forbidden"}'; end if;
        has_shop := exists(select from cw.companies where uid=actor_id and email=actor_email);
        if exists(select from cw.companies where uid=actor_id or email=actor_email) and not has_shop
          then return '{"error":"forbidden"}'; end if;
        if has_shop and not coalesce((identity->>'emailOtpAt')::bigint between
          greatest(floor(extract(epoch from issued_at)),floor(extract(epoch from now()))-3600)
          and floor(extract(epoch from now()))+10,false)
          then return '{"error":"invite_verification_required"}'; end if;
        update cw.platform_admin_invites set claimed_at=now()
          where email=actor_email and claimed_at is null returning role into actor_role;
        if not found then return '{"error":"forbidden"}'; end if;
        insert into cw.platform_admins(uid,role) values(actor_id,actor_role);
        insert into cw.admin_audit(actor,email,event,details)
          values(actor_id,actor_email,'activated',jsonb_build_object('role',actor_role));
      end if;
      return jsonb_build_object('result',jsonb_build_object('allowed',true)
        ||case when has_shop then '{"hasMerchant":true}'::jsonb else '{}'::jsonb end);
    end if;
    if actor_role is null then return '{"error":"forbidden"}'; end if;
    if (identity->>'mfa')::boolean is not true then return '{"error":"mfa_required"}'; end if;
    if action='admin_permissions' then
      return jsonb_build_object('result',jsonb_build_object('role',actor_role,'email',actor_email)
        ||case when has_shop then '{"hasMerchant":true}'::jsonb
               when exists(select from cw.merchant_invites where email=actor_email and claimed_at is null and cancelled_at is null)
                 then '{"hasMerchantInvite":true}'::jsonb else '{}'::jsonb end);
    end if;
    if action in ('admin_members','admin_invite','admin_role','admin_remove') then
      if actor_role<>'super_admin' then return '{"error":"forbidden"}'; end if;
      if action='admin_members' then
        return jsonb_build_object('result',coalesce((
          select jsonb_agg(r.entry order by r.active desc,r.email) from (
            select lower(u.email) as email,true as active,jsonb_build_object(
              'email',lower(u.email),'role',a.role,'status','active','self',a.uid=actor_id) as entry
              from cw.platform_admins a join auth.users u on u.id=a.uid
            union all
            select i.email,false,jsonb_build_object('email',i.email,'role',i.role,'status','pending','self',false)
              from cw.platform_admin_invites i where i.claimed_at is null
          ) r
        ),'[]'::jsonb));
      end if;
      target_email := lower(btrim(payload->>'email'));
      next_role := payload->>'role';
      target_status := payload->>'status';
      expected_role := payload->>'expectedRole';
      if target_email is null or length(target_email)>254
        or target_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
        return '{"error":"invalid"}'; end if;
      if target_email=actor_email then return '{"error":"self_admin"}'; end if;
      if action in ('admin_invite','admin_role') and (next_role is null or next_role not in ('super_admin','admin','viewer'))
        then return '{"error":"invalid"}'; end if;
      perform pg_advisory_xact_lock(hashtextextended(target_email,79213017));
      select a.uid,a.role into target_uid,target_role from cw.platform_admins a
        join auth.users u on a.uid=u.id where lower(u.email)=target_email;
      if action='admin_invite' then
        if target_uid is not null or exists(select from cw.platform_admin_invites where email=target_email and claimed_at is null)
          then return '{"error":"conflict"}'; end if;
        -- A consumed invitation stays consumed unless a super admin explicitly re-invites.
        insert into cw.platform_admin_invites(email,role) values(target_email,next_role)
          on conflict(email) do update set role=excluded.role,created_at=now(),claimed_at=null
          where cw.platform_admin_invites.claimed_at is not null;
        if not found then return '{"error":"conflict"}'; end if;
        insert into cw.admin_audit(actor,email,event,details)
          values(actor_id,target_email,'invited',jsonb_build_object('role',next_role));
      else
        if target_status is null or target_status not in ('active','pending')
          or expected_role is null or expected_role not in ('super_admin','admin','viewer')
          then return '{"error":"invalid"}'; end if;
        if target_status='pending' then
          if target_uid is not null then return '{"error":"conflict"}'; end if;
          select role into target_role from cw.platform_admin_invites
            where email=target_email and claimed_at is null for update;
          if not found or target_role is distinct from expected_role then return '{"error":"conflict"}'; end if;
          if action='admin_role' then
            update cw.platform_admin_invites set role=next_role where email=target_email;
          else
            -- Consume the pending invite without enabling any account.
            update cw.platform_admin_invites set claimed_at=now() where email=target_email;
          end if;
        else
          if target_uid is null or target_role is distinct from expected_role then return '{"error":"conflict"}'; end if;
          if target_uid=actor_id then return '{"error":"self_admin"}'; end if;
          if target_role='super_admin' and (action='admin_remove' or next_role<>'super_admin')
            and not exists(select from cw.platform_admins where role='super_admin' and uid<>target_uid)
            then return '{"error":"last_super_admin"}'; end if;
          if action='admin_role' then
            update cw.platform_admins set role=next_role where uid=target_uid;
          else
            delete from cw.platform_admins where uid=target_uid;
            update cw.platform_admin_invites set claimed_at=coalesce(claimed_at,now()) where email=target_email;
          end if;
        end if;
        insert into cw.admin_audit(actor,email,event,details)
          values(actor_id,target_email,case when action='admin_role' then 'role_changed'
            when target_status='pending' then 'invite_cancelled' else 'removed' end,
            jsonb_build_object('before',target_role,'after',case when action='admin_role' then next_role else null end));
      end if;
      return '{"result":{"ok":true}}';
    end if;
    -- General admins retain all operations; viewers can only read.
    if actor_role='viewer' and action in ('review','merchant_invite_create','merchant_invite_cancel',
       'banner_set','banner_remove','feed_refresh_check') then return '{"error":"forbidden"}'; end if;
    if action='feed_refresh_check' then action := 'feed_status'; end if;
  end if;
  return cw.worker_before_admin_roles(action,payload,identity);
end;
$$;

revoke all on function public.cw_dispatch(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.cw_dispatch(text,jsonb,jsonb) to service_role;
revoke all on function cw.worker_before_admin_roles(text,jsonb,jsonb) from public,anon,authenticated,service_role;
revoke all on function cw.worker_before_feed_recovery(text,jsonb,jsonb) from public,anon,authenticated,service_role;
notify pgrst, 'reload schema';
commit;
