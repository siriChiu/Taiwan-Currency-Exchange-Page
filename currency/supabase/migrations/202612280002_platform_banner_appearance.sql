begin;
-- Admin-controlled single versioned banner; no direct table access.
create table cw.platform_banner (
  singleton boolean primary key check(singleton),
  version uuid unique,
  image text check(image is null or length(image) between 32 and 350000),
  check((version is null)=(image is null)),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table cw.platform_banner enable row level security;
revoke all on cw.platform_banner from public,anon,authenticated;
create or replace function public.cw_worker(action text, payload jsonb, identity jsonb)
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
    if not exists(select from cw.platform_admins where uid=actor_id)
      or exists(select from cw.companies where uid=actor_id) then return '{"error":"forbidden"}'; end if;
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
  if action in ('register','register_invited','admin_check','merchant_invites_list','merchant_invite_create','merchant_invite_cancel') then
    actor_id := (identity->>'actor')::uuid;
    user_email := lower(identity->>'email');
    if not exists(select 1 from auth.sessions s join auth.users u on s.user_id=u.id
       where u.id=actor_id and s.id=(identity->>'sid')::uuid
         and u.email_confirmed_at is not null and lower(u.email)=user_email)
       or (identity->>'device')::uuid is null then
      return '{"error":"unauthorized"}';
    end if;
    if action in ('merchant_invites_list','merchant_invite_create','merchant_invite_cancel') then
      if not exists(select from cw.platform_admins where uid=actor_id)
        or exists(select from cw.companies where uid=actor_id) then return '{"error":"forbidden"}'; end if;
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
      if exists(select from cw.companies where email=target_email)
        or exists(select from cw.platform_admin_invites where email=target_email)
        or exists(select from cw.platform_admins a join auth.users u on u.id=a.uid where lower(u.email)=target_email)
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
    if action in ('register','register_invited') and exists(select from cw.platform_admin_invites where email=user_email and claimed_at is null) then
      return '{"error":"forbidden"}';
    end if;
    if action in ('register','register_invited') then
      if exists(select from cw.platform_admins where uid=actor_id) then return '{"error":"forbidden"}'; end if;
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
    if action='admin_check' and not exists(select from cw.companies where uid=actor_id)
       and not exists(select from cw.platform_admins where uid=actor_id) then
      update cw.platform_admin_invites set claimed_at=now()
        where email=user_email and claimed_at is null;
      if found then
        insert into cw.platform_admins(uid) values(actor_id) on conflict do nothing;
      end if;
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
revoke all on function public.cw_worker(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.cw_worker(text,jsonb,jsonb) to anon;
notify pgrst, 'reload schema';
commit;
