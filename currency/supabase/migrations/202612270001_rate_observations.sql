begin;
-- An immutable observation archive, not a live price batch. In particular,
-- the original posting time is never replaced by the ingestion time.
create table cw.rate_observations (
  observed timestamptz primary key,
  source_fetched timestamptz not null check (source_fetched>=observed),
  received timestamptz not null default now(),
  cash_buy jsonb not null check(jsonb_typeof(cash_buy)='object'),
  source text not null default 'haotool/app@data'
);
alter table cw.rate_observations enable row level security;
revoke all on cw.rate_observations from public,anon,authenticated;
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
  if action in ('register','admin_check') then
    actor_id := (identity->>'actor')::uuid;
    user_email := lower(identity->>'email');
    if not exists(select 1 from auth.sessions s join auth.users u on s.user_id=u.id
       where u.id=actor_id and s.id=(identity->>'sid')::uuid
         and u.email_confirmed_at is not null and lower(u.email)=user_email)
       or (identity->>'device')::uuid is null then
      return '{"error":"unauthorized"}';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(actor_id::text,79213016));
    if action='register' and exists(select from cw.platform_admin_invites where email=user_email and claimed_at is null) then
      return '{"error":"forbidden"}';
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
