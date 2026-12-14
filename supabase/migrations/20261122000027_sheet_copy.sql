-- Migration 27: the Google Sheet copy of a campus (scripts/sheet_copy.gs).
--
-- A script in Google reads the whole guest list with check-in progress once a minute, so the organisers still have it if the
-- database becomes unavailable.
--   - It signs in to Postgres as sheet_reader, which can run sheet.copy() and read nothing else.
--   - The schema "sheet" is not exposed by the REST API, and neither signed-out nor signed-in app users can use it.
--   - The copy holds names, mobiles, emails and notes. It leaves out the QR token, which would let a reader forge a pass.
--   - Reads by this script are not written to the audit log (one a minute would bury it).
-- sheet_reader is created without a password. Give it one in a SEPARATE statement that is never committed:
--   alter role sheet_reader login password '<24 or more letters and numbers>';
-- Safe at any time: the app does not use any of this.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'sheet_reader') then create role sheet_reader nologin; end if;
end $$;

create schema sheet;
revoke all on schema sheet from public;
grant usage on schema sheet to sheet_reader;

-- One call returns everything as {campus, columns, rows}: the script then makes one round trip, not one per cell.
create function sheet.copy() returns text language sql stable security definer set search_path = public as $$
  with s as (select campus_code, timezone from event_settings),
  first_scan as (
    select e.party_id,
      min(e.client_at) filter (where e.checkpoint = 'security') as security_at,
      min(e.client_at) filter (where e.checkpoint = 'entry')    as entry_at,
      min(e.client_at) filter (where e.checkpoint = 'dinner')   as dinner_at
    from scan_events e
    where e.action = 'pass' and not exists (select 1 from scan_events v where v.action = 'void' and v.voids_event_id = e.id)
    group by e.party_id)
  select jsonb_build_object(
    'campus', (select campus_code from s),
    'columns', jsonb_build_array('Pass code', 'Name', 'Batch', 'School', 'Department', 'Course', 'Party size', 'Spouse', 'Kids', 'Parents',
      'Parking', 'On-spot', 'Mobile', 'Email', 'Security', 'Security time', 'Event check-in', 'Event check-in time', 'Dinner', 'Dinner time',
      'Location', 'Organisation', 'Designation', 'Note', 'Possible duplicate'),
    'rows', coalesce(jsonb_agg(jsonb_build_array(
      p.pass_code, p.lead_name, p.batch_year, p.school, p.department, p.course, p.party_size,
      case when p.spouse = 'maybe' then 'maybe' when p.spouse = 'yes' or p.extra_spouse > 0 then 'yes' else 'no' end,
      p.children + p.extra_kids, p.parents,
      case p.parking when 'two_wheeler' then 'Two-wheeler' when 'four_wheeler' then 'Four-wheeler' else 'None' end,
      case when p.source = 'onspot' then 'yes' else 'no' end,
      coalesce(c.mobile, '••••' || p.mobile_last4), c.email,
      ps.security_alumnus + ps.security_spouse + ps.security_kids + ps.security_parents,
      to_char(f.security_at at time zone (select timezone from s), 'DD Mon HH24:MI'),
      ps.entry_alumnus + ps.entry_spouse + ps.entry_kids + ps.entry_parents,
      to_char(f.entry_at at time zone (select timezone from s), 'DD Mon HH24:MI'),
      ps.dinner_alumnus + ps.dinner_spouse + ps.dinner_kids + ps.dinner_parents,
      to_char(f.dinner_at at time zone (select timezone from s), 'DD Mon HH24:MI'),
      d.location, d.organisation, d.designation, d.note,
      case when p.possible_duplicate_of is not null then 'yes' else '' end
    ) order by lower(p.lead_name), p.pass_code), '[]'::jsonb))::text
  from parties p
  join party_state ps on ps.party_id = p.id
  left join party_contacts c on c.party_id = p.id
  left join party_details d on d.party_id = p.id
  left join first_scan f on f.party_id = p.id
  where p.deleted_at is null
$$;
revoke execute on function sheet.copy() from public;
grant execute on function sheet.copy() to sheet_reader;
