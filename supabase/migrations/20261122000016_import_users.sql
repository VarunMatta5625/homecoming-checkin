-- Migration 16: add or update many people at once (a campus admin pastes or uploads a list).
--
-- All or nothing: one bad row changes nothing and the message names the row. People already on the list keep their other
-- details: a blank name leaves the name alone, and a switched-off person in the list is switched back on. Nobody is ever
-- switched off or removed by an import. Each change is recorded in the audit log by the staff_users trigger.

create or replace function admin_import_users(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me staff_users := _require_role('admin');
  r jsonb; n int := 0; em text; nm text; rl text; old staff_users;
  seen text[] := '{}'; added int := 0; changed int := 0; same int := 0;
begin
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The list has no people'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'Too many people in one list (limit 500). Split it.'; end if;

  -- Check every row first.
  for r in select value from jsonb_array_elements(p_rows) loop
    n := n + 1;
    em := lower(btrim(coalesce(r->>'email', '')));
    if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Row %: "%" is not a valid email', n, em; end if;
    if em = any(seen) then raise exception 'Row %: % is in the list twice', n, em; end if;
    seen := seen || em;
    rl := lower(btrim(coalesce(nullif(r->>'role', ''), 'volunteer')));
    if rl not in ('volunteer', 'staff', 'admin', 'dev') then raise exception 'Row % (%): the role must be volunteer, staff, admin or dev', n, em; end if;
    if me.role <> 'dev' and (rl = 'dev' or exists (select 1 from staff_users where email = em and role = 'dev')) then
      raise exception 'Row % (%): only a dev can add or change a dev', n, em;
    end if;
    if em = me.email and rl <> me.role::text then raise exception 'Row % (%): you can''t change your own role here', n, em; end if;
  end loop;

  perform set_config('app.reason', 'Users imported from a list', true);
  for r in select value from jsonb_array_elements(p_rows) loop
    em := lower(btrim(r->>'email'));
    nm := nullif(btrim(coalesce(r->>'name', '')), '');
    rl := lower(btrim(coalesce(nullif(r->>'role', ''), 'volunteer')));
    select * into old from staff_users where email = em;
    if not found then
      insert into staff_users (email, display_name, role, active, created_by) values (em, nm, rl::app_role, true, me.id);
      added := added + 1;
    elsif old.active and old.role = rl::app_role and (nm is null or nm is not distinct from old.display_name) then
      same := same + 1;
    else
      update staff_users set display_name = coalesce(nm, display_name), role = rl::app_role, active = true, updated_at = now() where id = old.id;
      changed := changed + 1;
    end if;
  end loop;
  return jsonb_build_object('added', added, 'updated', changed, 'unchanged', same);
end $$;

revoke execute on function admin_import_users(jsonb) from public, anon;
grant execute on function admin_import_users(jsonb) to authenticated;
