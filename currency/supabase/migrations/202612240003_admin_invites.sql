begin;
-- Each invitation is by exact email. A consumed invitation cannot be claimed
-- again even if the corresponding Auth user is deleted.
create table cw.platform_admin_invites (
  email text primary key check(email=lower(email) and length(email) between 3 and 254),
  created_at timestamptz not null default now(),
  claimed_at timestamptz
);
alter table cw.platform_admin_invites enable row level security;
revoke all on cw.platform_admin_invites from public,anon,authenticated;
create or replace function public.cw_worker(action text, payload jsonb, identity jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid;
  user_email text;
  credential text := nullif(current_setting('request.headers',true),'')::jsonb->>'x-cw-worker';
begin
  if credential is null or credential !~ '^[a-f0-9]{64}$' or not exists (
    select from cw.worker_keys where digest=sha256(convert_to(credential,'UTF8'))
  ) then
    return '{"error":"unauthorized"}';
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
  return public.cw_dispatch(action,payload,identity);
end;
$$;
revoke all on function public.cw_worker(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.cw_worker(text,jsonb,jsonb) to anon;
notify pgrst, 'reload schema';
commit;
