-- Migration 23: a staff account only looks at Stats.
--
-- The app now shows a staff member one screen, Stats. This makes the server agree, so a staff login cannot do the rest by calling the
-- API directly:
--   - push_batch refuses a staff account (no scans, undos or on-spot registrations).
--   - get_party_contact, update_party and resolve_review now need an admin (they needed staff before).
-- Volunteers, admins and devs are unchanged. Staff can still read the guest list and scans (Stats is worked out from them), sync, and
-- report their device. Safe to apply at any time: a staff phone still on the old app will have its scans refused with
-- "Staff can only view Stats", and every other role carries on as before.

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
             else jsonb_build_object('status', 'rejected', 'reason', 'Unknown item type') end;
    exception when others then
      r := jsonb_build_object('status', 'rejected', 'reason', sqlerrm);
    end;
    res := res || jsonb_build_array(jsonb_build_object('id', it->>'id') || r);
  end loop;
  return res;
end $$;

create or replace function get_party_contact(p_party_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('admin'); c party_contacts;
begin
  select * into c from party_contacts where party_id = p_party_id;
  insert into audit_log (actor_id, table_name, row_id, action) values (me.id, 'party_contacts', p_party_id::text, 'read');
  return jsonb_build_object('mobile', c.mobile, 'email', c.email);
end $$;

create or replace function resolve_review(p_party_id uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('admin'); why text := btrim(coalesce(p_note, ''));
begin
  if length(why) < 3 then raise exception 'A reason is required'; end if;
  perform pg_advisory_xact_lock(1);
  perform set_config('app.reason', 'Not a duplicate: ' || why, true);
  update parties set possible_duplicate_of = null, updated_by = me.id
  where id = p_party_id and possible_duplicate_of is not null and deleted_at is null;
  if not found then raise exception 'That guest is not flagged for review'; end if;
  insert into review_resolutions (party_id, note, resolved_by) values (p_party_id, why, me.id);
end $$;

create or replace function update_party(p_id uuid, p_patch jsonb, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('admin');
begin
  if coalesce(btrim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  if p_patch ?| array['spouse', 'children', 'parents', 'entitled_override', 'extra_spouse', 'extra_kids'] then
    raise exception 'The registered party can only be raised by an admin';
  end if;
  if p_patch ? 'lead_name' and (length(btrim(p_patch->>'lead_name')) < 2 or length(p_patch->>'lead_name') > 200) then
    raise exception 'The name must be 2 to 200 letters';
  end if;
  perform pg_advisory_xact_lock(1);
  perform set_config('app.reason', p_reason, true);
  update parties set
    lead_name  = coalesce(btrim(p_patch->>'lead_name'), lead_name),
    batch_year = coalesce((p_patch->>'batch_year')::int, batch_year),
    school     = coalesce(p_patch->>'school', school),
    department = coalesce(p_patch->>'department', department),
    course     = coalesce(p_patch->>'course', course),
    parking    = coalesce((p_patch->>'parking')::parking_type, parking),
    notes      = coalesce(p_patch->>'notes', notes),
    updated_by = me.id
  where id = p_id;
  if not found then raise exception 'Unknown party'; end if;
end $$;

