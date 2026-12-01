-- Migration 25: "Add to party" can add parents too.
--
-- An admin could raise the registered party by spouses and kids. Now parents as well: admin_raise_party takes spouses, parents and kids
-- (it replaces the version that took spouses and kids). Parents are added to parties.parents, which the guest list and the on-spot form
-- still hold to 0 to 2 (the import and registration functions check that themselves); the column's own limit goes up to 10 so an admin
-- can raise it. Spouses and kids are added as before (extra_spouse up to 5, extra_kids up to 10).
-- Apply it just before the app update: until the app is updated, the old "Add to party" sheet gets an error from the server.

alter table parties drop constraint parties_parents_check;
alter table parties add constraint parties_parents_check check (parents between 0 and 10);

drop function admin_raise_party(uuid, int, int, text);
create function admin_raise_party(p_party_id uuid, p_add_spouse int, p_add_parents int, p_add_kids int, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('admin'); why text := btrim(coalesce(p_reason, ''));
  s int := coalesce(p_add_spouse, 0); pa int := coalesce(p_add_parents, 0); k int := coalesce(p_add_kids, 0);
begin
  if length(why) < 3 then raise exception 'A reason is required'; end if;
  if s < 0 or pa < 0 or k < 0 or s + pa + k = 0 then raise exception 'Add at least one spouse, parent or child'; end if;
  perform pg_advisory_xact_lock(1);
  if exists (select 1 from parties where id = p_party_id and parents + pa > 10) then raise exception 'A party can have 10 parents at most'; end if;
  perform set_config('app.reason', why, true);
  update parties set extra_spouse = extra_spouse + s, parents = parents + pa, extra_kids = extra_kids + k, updated_by = me.id
  where id = p_party_id and deleted_at is null;
  if not found then raise exception 'Unknown party'; end if;
end $$;
revoke execute on function admin_raise_party(uuid, int, int, int, text) from public, anon;
grant execute on function admin_raise_party(uuid, int, int, int, text) to authenticated;
