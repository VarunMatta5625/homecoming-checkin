-- Migration 17: three hardening fixes found in the security pass. Safe to apply at any time.
--
-- 1. party_state is a read-only view. Supabase's default privileges gave signed-in users (and anon) every privilege on it.
--    It was harmless (security_invoker, no table grants), but only SELECT for signed-in users is what the app needs.
-- 2. push_batch takes at most 200 items per call. It holds the global lock for the whole batch, so one huge batch could
--    stall every phone. The app sends 50 at a time.
-- 3. admin_set_gate_count(int) is dropped. admin_set_counter_count('gate', n) replaced it and the app no longer calls it.

revoke all on party_state from public, anon, authenticated;
grant select on party_state to authenticated;

create or replace function push_batch(items jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_staff(); it jsonb; r jsonb; res jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(items) is distinct from 'array' then raise exception 'items must be a list'; end if;
  if jsonb_array_length(items) > 200 then raise exception 'Too many items in one batch (200 at most)'; end if;
  perform pg_advisory_xact_lock(1);   -- seq / change_seq order == commit order, so cursor pulls are safe
  for it in select value from jsonb_array_elements(items) loop
    begin
      r := case it->>'type'
             when 'party' then _push_party(me, it->'payload')
             when 'event' then _push_event(me, it->'payload')
             else jsonb_build_object('status', 'rejected', 'reason', 'Unknown item type') end;
    exception when others then
      r := jsonb_build_object('status', 'rejected', 'reason', sqlerrm);
    end;
    res := res || jsonb_build_array(jsonb_build_object('id', it->>'id') || r);
  end loop;
  return res;
end $$;

drop function if exists admin_set_gate_count(int);
