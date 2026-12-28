begin;
-- Preserve the platform owner's existing access; newly added admins are least-privilege by default.
alter table cw.platform_admins add column role text not null default 'super_admin'
  check(role in ('super_admin','admin','viewer'));
alter table cw.platform_admins alter column role set default 'admin';
alter table cw.platform_admin_invites add column role text not null default 'admin'
  check(role in ('super_admin','admin','viewer'));
create table cw.admin_audit (
  actor uuid not null,
  email text not null,
  event text not null,
  details jsonb not null,
  created_at timestamptz not null default now()
);
alter table cw.admin_audit enable row level security;
revoke all on cw.admin_audit from public,anon,authenticated;

-- Keep the previously verified implementation in the private schema. Only this
-- gated entry point is callable by the scoped Worker. No alternate public RPC
-- can bypass a role change or a removal.
alter function public.cw_worker(text,jsonb,jsonb) set schema cw;
alter function cw.cw_worker(text,jsonb,jsonb) rename to worker_before_admin_roles;
revoke all on function cw.worker_before_admin_roles(text,jsonb,jsonb) from public,anon,authenticated,service_role;

create function public.cw_worker(action text,payload jsonb,identity jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  credential text := nullif(current_setting('request.headers',true),'')::jsonb->>'x-cw-worker';
  actor_id uuid;
  actor_email text;
  actor_role text;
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
    if exists(select from cw.companies where uid=actor_id) then return '{"error":"forbidden"}'; end if;
    select role into actor_role from cw.platform_admins where uid=actor_id;
    if action='admin_check' then
      if actor_role is null then
        perform pg_advisory_xact_lock(hashtextextended(actor_email,79213017));
        perform pg_advisory_xact_lock(hashtextextended(actor_id::text,79213016));
        if exists(select from cw.companies where uid=actor_id or email=actor_email) then return '{"error":"forbidden"}'; end if;
        update cw.platform_admin_invites set claimed_at=now()
          where email=actor_email and claimed_at is null returning role into actor_role;
        if not found then return '{"error":"forbidden"}'; end if;
        insert into cw.platform_admins(uid,role) values(actor_id,actor_role);
        insert into cw.admin_audit(actor,email,event,details)
          values(actor_id,actor_email,'activated',jsonb_build_object('role',actor_role));
      end if;
      return '{"result":{"allowed":true}}';
    end if;
    if actor_role is null then return '{"error":"forbidden"}'; end if;
    if (identity->>'mfa')::boolean is not true then return '{"error":"mfa_required"}'; end if;
    if action='admin_permissions' then
      return jsonb_build_object('result',jsonb_build_object('role',actor_role,'email',actor_email));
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
          or exists(select from cw.companies where email=target_email)
          or exists(select from cw.merchant_invites where email=target_email and cancelled_at is null)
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
revoke all on function public.cw_worker(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.cw_worker(text,jsonb,jsonb) to anon;
notify pgrst, 'reload schema';
commit;
