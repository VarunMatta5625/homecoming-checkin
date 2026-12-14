-- Migration 31: admin_clear_audit_log named no row in its UPDATE.
--
-- Migration 13's function ran "update event_settings set ..." with no WHERE clause. Plain Postgres (CI, the local harness) accepts that,
-- but hosted Supabase refuses an UPDATE without a WHERE when it comes through the API ("UPDATE requires a WHERE clause"), so
-- Admin, Audit log, Clear failed on the live projects. event_settings has one row, so "where id" (the always-true key) matches it.
--
-- This was applied by hand on the live projects on 4 Dec 2026 before this file existed; it is written here so a fresh setup does
-- not bring the bug back. Safe to run again: create or replace keeps the grants.
-- (A text scan of the other functions found no unqualified UPDATE or DELETE.)

create or replace function admin_clear_audit_log(p_reason text) returns jsonb language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('admin'); why text := btrim(coalesce(p_reason, ''));
begin
  if length(why) < 3 then raise exception 'A reason is required'; end if;
  if (select is_live from event_settings) then raise exception 'The event is live: the audit log can no longer be cleared'; end if;
  update event_settings set audit_since = now(), updated_at = now() where id;
  -- Same timestamp as audit_since (both are the transaction time), so this line is the first one the cleared feed shows.
  insert into audit_log (actor_id, table_name, row_id, action, reason) values (me.id, 'event_settings', 'audit', 'clear', why);
  return jsonb_build_object('since', (extract(epoch from now()) * 1000)::bigint);
end $$;
