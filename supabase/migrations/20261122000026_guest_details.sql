-- Migration 26: notes about a guest, collected at Event check-in.
--
-- After a check-in, the volunteer can note the guest's location, organisation and designation, and a free-text note. Every field is optional.
--   - party_details holds one row per guest. Nobody can read or write it directly: phones send details through push_batch (a new item type,
--     'details', so it works offline like a scan), and only an admin reads them back, through get_party_details and the pass list export.
--   - A save only overwrites the fields it fills in, so a later save with a blank field never erases what an earlier one wrote.
--   - Staff accounts cannot save (push_batch already refuses them). The row keeps who saved it last and when.
-- Replaces push_batch and admin_export_passes. Safe at any time; apply it before the app that shows the details step.

create table party_details (
  party_id     uuid primary key references parties(id) on delete cascade,
  location     text not null default '' check (length(location) <= 100),
  organisation text not null default '' check (length(organisation) <= 150),
  designation  text not null default '' check (length(designation) <= 100),
  note         text not null default '' check (length(note) <= 500),
  updated_by   uuid references staff_users(id) on delete set null,
  updated_at   timestamptz not null default now()
);
alter table party_details enable row level security;
revoke all on party_details from anon, authenticated;

create function _push_details(me staff_users, p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  pid uuid := (p->>'partyId')::uuid;
  loc text := btrim(coalesce(p->>'location', ''));
  org text := btrim(coalesce(p->>'organisation', ''));
  des text := btrim(coalesce(p->>'designation', ''));
  nt  text := btrim(coalesce(p->>'note', ''));
begin
  if not exists (select 1 from parties where id = pid and deleted_at is null) then raise exception 'Unknown guest'; end if;
  if length(loc) > 100 or length(org) > 150 or length(des) > 100 or length(nt) > 500 then raise exception 'A note is too long'; end if;
  if loc = '' and org = '' and des = '' and nt = '' then raise exception 'Nothing to save'; end if;
  insert into party_details (party_id, location, organisation, designation, note, updated_by)
  values (pid, loc, org, des, nt, me.id)
  on conflict (party_id) do update set
    location     = coalesce(nullif(excluded.location, ''), party_details.location),
    organisation = coalesce(nullif(excluded.organisation, ''), party_details.organisation),
    designation  = coalesce(nullif(excluded.designation, ''), party_details.designation),
    note         = coalesce(nullif(excluded.note, ''), party_details.note),
    updated_by   = me.id,
    updated_at   = now();
  return '{"status":"accepted"}'::jsonb;
end $$;
revoke execute on function _push_details(staff_users, jsonb) from public, anon, authenticated;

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
             else jsonb_build_object('status', 'rejected', 'reason', 'Unknown item type') end;
    exception when others then
      r := jsonb_build_object('status', 'rejected', 'reason', sqlerrm);
    end;
    res := res || jsonb_build_array(jsonb_build_object('id', it->>'id') || r);
  end loop;
  return res;
end $$;

-- What an admin sees for one guest: the saved fields, who saved them last and when. Null when nothing was saved.
create function get_party_details(p_party_id uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d party_details; who text;
begin
  perform _require_role('admin');
  select * into d from party_details where party_id = p_party_id;
  if not found then return null; end if;
  select coalesce(display_name, split_part(email::text, '@', 1)) into who from staff_users where id = d.updated_by;
  return jsonb_build_object('location', d.location, 'organisation', d.organisation, 'designation', d.designation, 'note', d.note,
                            'by', who, 'at', (extract(epoch from d.updated_at) * 1000)::bigint);
end $$;
revoke execute on function get_party_details(uuid) from public, anon;
grant execute on function get_party_details(uuid) to authenticated;

create or replace function admin_export_passes() returns jsonb language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('admin'); out jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'pass_code', p.pass_code, 'qr_token', p.qr_token, 'lead_name', p.lead_name, 'batch_year', p.batch_year,
           'school', p.school, 'department', p.department, 'course', p.course, 'mobile_last4', p.mobile_last4,
           'spouse', p.spouse, 'children', p.children, 'parents', p.parents, 'party_size', p.party_size, 'parking', p.parking,
           'mobile', c.mobile, 'email', c.email,
           'location', coalesce(d.location, ''), 'organisation', coalesce(d.organisation, ''),
           'designation', coalesce(d.designation, ''), 'note', coalesce(d.note, '')) order by p.pass_code), '[]'::jsonb)
    into out
  from parties p left join party_contacts c on c.party_id = p.id left join party_details d on d.party_id = p.id
  where p.deleted_at is null;
  insert into audit_log (actor_id, table_name, row_id, action, after, reason)
  values (me.id, 'party_contacts', 'all', 'read', jsonb_build_object('guests', jsonb_array_length(out)), 'Pass list export');
  return out;
end $$;
revoke execute on function admin_export_passes() from public, anon;
grant execute on function admin_export_passes() to authenticated;
