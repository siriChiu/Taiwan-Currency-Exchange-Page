begin;
-- Store the digest of a per-deployment random 32-byte hex key, never the key.
-- Provision it separately. Staged rotation permits both versions temporarily.
create table cw.worker_keys (
  digest bytea primary key check (octet_length(digest)=32),
  created_at timestamptz not null default now()
);
alter table cw.worker_keys enable row level security;
revoke all on cw.worker_keys from public, anon, authenticated;

-- Supabase Data API invokes this endpoint as anon with the project's public
-- key. The independent Worker secret is required for EVERY action. Do not
-- include this header in the client, application logs, or API responses.
create function public.cw_worker(action text, payload jsonb, identity jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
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
  return public.cw_dispatch(action,payload,identity);
end;
$$;
revoke all on function public.cw_worker(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.cw_worker(text,jsonb,jsonb) to anon;
notify pgrst, 'reload schema';
commit;
