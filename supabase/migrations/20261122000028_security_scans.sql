-- Migration 28: three camera scans at Security, from any phones, check a guest in.
--
--   - A phone at Security sends each camera scan of a pass with nobody in as a push_batch item of type 'seen'.
--   - The third such scan saves one Security check-in for everyone registered on the pass. It carries that item's id, and the
--     third scanner's account, phone, counter and time, so that person can undo it like their own check-in.
--   - A scan counts until the guest next has a Security check-in or undo, so an undo (or a flush) starts the count again.
--   - security_scans cannot be read or written directly.
-- Replaces push_batch. Only Bengaluru sends these scans. Safe at any time. Does not depend on migration 27.
-- Apply it before the app that sends scans: until then the server refuses them and nothing is counted.

create table security_scans (
  id          uuid primary key,
  party_id    uuid not null references parties(id) on delete cascade,
  after_seq   bigint not null,   -- the guest's latest Security event when this scan arrived (0: none)
  actor_id    uuid references staff_users(id) on delete set null,
  device_id   uuid not null,
  received_at timestamptz not null default now()
);
create index security_scans_party on security_scans (party_id, after_seq);
alter table security_scans enable row level security;
revoke all on security_scans from anon, authenticated;

create function _push_seen(me staff_users, sid uuid, p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare pid uuid := (p->>'partyId')::uuid; par parties; mark bigint; inside int;
begin
  if exists (select 1 from security_scans where id = sid) then return '{"status":"duplicate"}'::jsonb; end if;
  if not coalesce((select security_step from event_settings), false) then raise exception 'This campus has no security stage'; end if;
  select * into par from parties where id = pid and deleted_at is null;
  if not found then raise exception 'Unknown guest'; end if;
  select t.a + t.s + t.k + t.p into inside from _stage_totals(pid, 'security') t;
  if inside > 0 then return '{"status":"accepted"}'::jsonb; end if;
  select coalesce(max(seq), 0) into mark from scan_events where party_id = pid and checkpoint = 'security';
  insert into security_scans (id, party_id, after_seq, actor_id, device_id) values (sid, pid, mark, me.id, (p->>'deviceId')::uuid);
  if (select count(*) from security_scans where party_id = pid and after_seq = mark) >= 3 then
    return _push_event(me, jsonb_build_object(
      'id', sid, 'partyId', pid, 'checkpoint', 'security', 'action', 'pass', 'method', 'qr',
      'alumnus', 1, 'spouse', (case when par.spouse <> 'no' then 1 else 0 end) + par.extra_spouse,
      'kids', par.children + par.extra_kids, 'parents', par.parents,
      'counter', p->>'counter', 'deviceId', p->>'deviceId', 'clientAt', p->'clientAt', 'appVersion', p->>'appVersion'));
  end if;
  return '{"status":"accepted"}'::jsonb;
end $$;
revoke execute on function _push_seen(staff_users, uuid, jsonb) from public, anon, authenticated;

create or replace function push_batch(items jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_staff(); it jsonb; r jsonb; res jsonb := '[]'::jsonb;
begin
  if me.role = 'staff' then raise exception 'Staff can only view Stats'; end if;
  if jsonb_typeof(items) is distinct from 'array' then raise exception 'items must be a list'; end if;
  if jsonb_array_length(items) > 200 then raise exception 'Too many items in one batch (200 at most)'; end if;
  perform pg_advisory_xact_lock(1);   -- seq / change_seq order == commit order, so cursor pulls are safe
  for it in select value from jsonb_array_elements(items) loop
    begin
      r := case it->>'type'
             when 'party' then _push_party(me, it->'payload')
             when 'event' then _push_event(me, it->'payload')
             when 'details' then _push_details(me, it->'payload')
             when 'seen' then _push_seen(me, (it->>'id')::uuid, it->'payload')
             else jsonb_build_object('status', 'rejected', 'reason', 'Unknown item type') end;
    exception when others then
      r := jsonb_build_object('status', 'rejected', 'reason', sqlerrm);
    end;
    res := res || jsonb_build_array(jsonb_build_object('id', it->>'id') || r);
  end loop;
  return res;
end $$;
