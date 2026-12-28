begin;
-- Merchant pre-approvals are not Auth accounts. Only a verified matching session
-- may claim one; the customer chooses their own password via existing Auth.
create table cw.merchant_invites (
  email text primary key check(email=lower(email) and length(email) between 3 and 254),
  company text not null check(length(company) between 1 and 80),
  contact text not null check(length(contact) between 1 and 80),
  device_cap int not null check(device_cap between 1 and 100),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  cancelled_at timestamptz,
  check(claimed_at is null or cancelled_at is null)
);
alter table cw.merchant_invites enable row level security;
revoke all on cw.merchant_invites from public,anon,authenticated;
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
  credential text := nullif(current_setting('request.headers',true),'')::jsonb->>'x-cw-worker';
begin
  if credential is null or credential !~ '^[a-f0-9]{64}$' or not exists (
    select from cw.worker_keys where digest=sha256(convert_to(credential,'UTF8'))
  ) then
    return '{"error":"unauthorized"}';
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
  result := public.cw_dispatch(action,payload,identity);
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
