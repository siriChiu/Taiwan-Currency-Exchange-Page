begin;
-- One shared retry window for all edge locations. Prices are still admitted
-- only by the existing feed action, once per database hour.
create table cw.feed_recovery (
  singleton boolean primary key default true check (singleton),
  slot bigint not null,
  attempted_at timestamptz not null,
  trigger_action text not null check (trigger_action in ('feed_tick','me','pair_view'))
);
alter table cw.feed_recovery enable row level security;
revoke all on cw.feed_recovery from public, anon, authenticated, service_role;

alter function public.cw_worker(text,jsonb,jsonb) set schema cw;
alter function cw.cw_worker(text,jsonb,jsonb) rename to worker_before_feed_recovery;
revoke all on function cw.worker_before_feed_recovery(text,jsonb,jsonb) from public, anon, authenticated, service_role;

create function public.cw_worker(action text, payload jsonb, identity jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  response jsonb;
  target_slot bigint;
begin
  -- Keep all credential, session and permission checks in one place.
  if action='feed_tick' then
    response := cw.worker_before_feed_recovery('ready','{}','{}');
    if not (response ? 'result') then return response; end if;
    response := '{"result":{}}';
  else
    response := cw.worker_before_feed_recovery(action,payload,identity);
    if not coalesce(payload->'tryFeed'='true'::jsonb and (
         (action='me' and response#>'{result,approved}'='true'::jsonb) or
         (action='pair_view' and response#>>'{result,status}' in ('ready','stopped'))
       ),false) then return response; end if;
  end if;

  target_slot := floor(extract(epoch from now())/3600);
  if exists(select from cw.batches where slot>=target_slot)
     or exists(select from cw.feed_recovery where slot=target_slot and attempted_at>now()-interval '5 minutes')
     then return response; end if;
  insert into cw.feed_recovery as r (slot,attempted_at,trigger_action) values(target_slot,now(),action)
    on conflict (singleton) do update set slot=excluded.slot, attempted_at=excluded.attempted_at,
      trigger_action=excluded.trigger_action
    where r.slot<excluded.slot or (r.slot=excluded.slot and r.attempted_at<=now()-interval '5 minutes');
  -- Only the Worker sees this top-level field. The caller receives response.result.
  if found then return response||jsonb_build_object('syncSlot',target_slot); end if;
  return response;
end;
$$;
revoke all on function public.cw_worker(text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.cw_worker(text,jsonb,jsonb) to anon, service_role;
notify pgrst, 'reload schema';
commit;
