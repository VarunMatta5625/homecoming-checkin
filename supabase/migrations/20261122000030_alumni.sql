-- Migration 30: the campus alumni directory.
--
-- The whole read-only list, the same on every campus project, loaded by hand (Table editor, Import data from CSV; see
-- supabase/README.md). It is used to check whether a walk-in is an alumnus and to fill in the on-spot form.
--   - Nobody can read or write the table directly. Every listed, active person (volunteer, staff, admin, dev) downloads it through
--     get_alumni, which gives only the last 4 digits of a mobile number and no email. A phone gets this campus's
--     people and those with no campus.
--   - search_alumni searches everyone, on every campus, online: for a walk-in who is not in the phone's list.
--   - get_alumni_contact gives an admin the full mobile and email, and records that in the audit log.
-- Replaces audit_feed (to word that new line). Safe to apply at any time: the earlier app calls none of it.

create table alumni (
  id         int generated always as identity primary key,
  regd       text not null unique,
  name       text not null,
  campus     text default '',  -- VSKP, BLR, HYD, or blank when the university did not say
  batch_year int,
  school     text,
  course     text,
  department text,
  mobile     text,  -- digits only
  email      text
);
alter table alumni enable row level security;
revoke all on alumni from anon, authenticated;
create index alumni_campus_idx on alumni (campus, id);
create index alumni_mobile_idx on alumni (right(mobile, 10));
create index alumni_email_idx on alumni (lower(email));

-- One page of this campus's list, in id order: { rows: [[id, regd, name, year, school, course, department, last4]], next }.
-- next is null on the last page. A single jsonb value, so the API's row limit does not cut it.
create function get_alumni(p_after int default 0, p_limit int default 5000) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare lim int := least(greatest(coalesce(p_limit, 5000), 1), 5000); out jsonb; last_id int; n int;
begin
  perform _require_staff();
  select coalesce(jsonb_agg(jsonb_build_array(a.id, a.regd, a.name, a.batch_year, coalesce(a.school, ''), coalesce(a.course, ''),
                                              coalesce(a.department, ''), right(coalesce(a.mobile, ''), 4)) order by a.id), '[]'::jsonb),
         max(a.id), count(*)
    into out, last_id, n
  from (select * from alumni
        where id > coalesce(p_after, 0) and coalesce(campus, '') in ('', (select campus_code from event_settings))
        order by id limit lim) a;
  return jsonb_build_object('rows', out, 'next', case when n = lim then last_id end);
end $$;

-- Search everyone. A whole email or mobile number must match exactly; 4 digits match the end of a mobile; anything else
-- matches every word in the name, or part of a registration number. Batch year and school narrow it. Other campuses come
-- first (the phone already has its own). { rows: [the eight get_alumni columns, then campus], more }.
create function search_alumni(p_q text, p_year int default null, p_school text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  lim constant int := 30;
  q text := lower(btrim(regexp_replace(coalesce(p_q, ''), '\s+', ' ', 'g')));
  squeezed text := replace(q, ' ', '');
  digits text := case when q ~ '^\+?[0-9 -]+$' then regexp_replace(q, '\D', '', 'g') end;
  mine text := (select campus_code from event_settings);
  out jsonb;
begin
  perform _require_staff();
  with hits as (
    select a.* from alumni a
    where (p_year is null or a.batch_year = p_year)
      and (p_school is null or a.school = p_school)
      and case
            when position('@' in q) > 0 then lower(a.email) = q
            when length(digits) >= 10 then right(a.mobile, 10) = right(digits, 10) or lower(a.regd) = digits
            when digits is not null then length(digits) >= 4
              and (position(digits in lower(a.regd)) > 0 or (length(digits) = 4 and right(a.mobile, 4) = digits))
            else length(squeezed) >= 3
              and ((select bool_and(position(w in lower(a.name)) > 0) from unnest(string_to_array(q, ' ')) w)
                   or (squeezed ~ '[0-9]' and position(squeezed in lower(a.regd)) > 0))
          end
    order by coalesce(a.campus, '') in ('', mine), lower(a.name), a.id
    limit lim + 1
  ), numbered as (
    select h.*, row_number() over (order by coalesce(h.campus, '') in ('', mine), lower(h.name), h.id) as n from hits h
  )
  select jsonb_build_object(
           'rows', coalesce(jsonb_agg(jsonb_build_array(id, regd, name, batch_year, coalesce(school, ''), coalesce(course, ''),
                                                        coalesce(department, ''), right(coalesce(mobile, ''), 4), coalesce(campus, ''))
                                      order by n) filter (where n <= lim), '[]'::jsonb),
           'more', count(*) > lim)
    into out from numbered;
  return out;
end $$;

create function get_alumni_contact(p_id int) returns jsonb language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('admin'); a alumni;
begin
  select * into a from alumni where id = p_id;
  if not found then raise exception 'Unknown alumnus'; end if;
  insert into audit_log (actor_id, table_name, row_id, action, after) values (me.id, 'alumni', p_id::text, 'read', jsonb_build_object('name', a.name));
  return jsonb_build_object('mobile', a.mobile, 'email', a.email);
end $$;

revoke execute on function get_alumni(int, int), search_alumni(text, int, text), get_alumni_contact(int) from public, anon;
grant execute on function get_alumni(int, int), search_alumni(text, int, text), get_alumni_contact(int) to authenticated;

create or replace function audit_feed(p_limit int default 100, p_before_us bigint default null, p_before_key text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare since timestamptz; lim int := least(greatest(coalesce(p_limit, 100), 1), 200);
begin
  perform _require_role('admin');
  select audit_since into since from event_settings;
  return jsonb_build_object(
    'since', case when since is null then null else (extract(epoch from since) * 1000)::bigint end,
    'entries', coalesce((
      with logrows as (
        select a.*,
               case when a.table_name = 'parties' and a.reason is not null
                    then coalesce(a.actor_id::text, '') || '|' || a.action || '|' || a.reason || '|' || a.at::text
                    else a.id::text end as grp
        from audit_log a
        where (since is null or a.at >= since)
          and not (a.table_name = 'party_contacts' and a.action <> 'read')
          and not (a.table_name = 'event_settings' and a.action = 'update'
                   and (a.before - 'audit_since' - 'updated_at') = (a.after - 'audit_since' - 'updated_at'))
      ), logs as (
        select distinct on (grp) l.*, count(*) over (partition by grp)::int as n
        from logrows l order by grp, id desc
      ), entries as (
        select 'a' || lpad(l.id::text, 20, '0') as key,
               (extract(epoch from l.at) * 1000000)::bigint as at_us,
               coalesce(s.display_name, split_part(s.email::text, '@', 1), 'System') as actor,
               case
                 when l.table_name = 'parties' and l.action = 'insert' and l.reason like 'Guest list import%' then 'guests_imported'
                 when l.table_name = 'parties' and l.action = 'insert' then 'guest_added'
                 when l.table_name = 'parties' and l.action = 'update' and l.before->>'deleted_at' is null and l.after->>'deleted_at' is not null then 'guest_removed'
                 when l.table_name = 'parties' and l.action = 'update' and l.before->>'possible_duplicate_of' is not null and l.after->>'possible_duplicate_of' is null then 'review_cleared'
                 when l.table_name = 'parties' and l.action = 'update' then 'guest_edited'
                 when l.table_name = 'party_contacts' and l.row_id = 'all' then 'passes_exported'
                 when l.table_name = 'party_contacts' then 'contact_read'
                 when l.table_name = 'alumni' then 'contact_read'
                 when l.table_name = 'staff_users' and l.action = 'insert' then 'user_added'
                 when l.table_name = 'staff_users' and l.action = 'delete' then 'user_deleted'
                 when l.table_name = 'staff_users' and l.before->>'auth_user_id' is null and l.after->>'auth_user_id' is not null then 'user_linked'
                 when l.table_name = 'staff_users' then 'user_changed'
                 when l.table_name = 'event_settings' and l.action = 'clear' then 'audit_cleared'
                 when l.table_name = 'event_settings' then 'settings_changed'
                 when l.table_name = 'scan_events' and l.action = 'flush' then 'flush'
                 when l.table_name = 'counters' then 'gates_set'
                 else 'other'
               end as kind,
               case
                 when l.table_name = 'parties' then coalesce(l.after, l.before)->>'lead_name'
                 when l.table_name = 'staff_users' then coalesce(l.after, l.before)->>'email'
                 when l.table_name = 'alumni' then l.after->>'name'
                 when l.table_name = 'party_contacts' and l.row_id ~ '^[0-9a-f-]{36}$' then (select p.lead_name from parties p where p.id = l.row_id::uuid)
               end as subject,
               case
                 when l.table_name = 'parties' then l.row_id::uuid
                 when l.table_name = 'party_contacts' and l.row_id ~ '^[0-9a-f-]{36}$' then l.row_id::uuid
               end as party_id,
               l.reason, l.n,
               case
                 when l.table_name = 'parties' and l.action = 'update' then jsonb_build_object('changed', coalesce(
                   (select jsonb_agg(k order by k) from jsonb_object_keys(l.after) k
                    where l.after->k is distinct from l.before->k and k not in ('updated_at', 'change_seq', 'updated_by')), '[]'::jsonb))
                 when l.table_name = 'parties' then jsonb_build_object('source', l.after->>'source')
                 when l.table_name = 'staff_users' then jsonb_build_object(
                   'role', coalesce(l.after, l.before)->>'role', 'wasRole', l.before->>'role',
                   'active', (coalesce(l.after, l.before)->>'active')::boolean, 'wasActive', (l.before->>'active')::boolean)
                 when l.table_name in ('scan_events', 'counters') then coalesce(l.after, '{}'::jsonb)
                 else '{}'::jsonb
               end as extra
        from logs l left join staff_users s on s.id = l.actor_id
        union all
        select 's' || lpad(e.seq::text, 20, '0'),
               (extract(epoch from e.received_at) * 1000000)::bigint,
               coalesce(s.display_name, split_part(s.email::text, '@', 1), 'System'),
               case when e.action = 'pass' then 'checkin' when e.method = 'staff' then 'reset' else 'undo' end,
               p.lead_name, e.party_id, e.reason, 1,
               jsonb_build_object('qty', e.qty, 'counter', e.counter, 'alumnus', e.n_alumnus, 'spouse', e.n_spouse, 'kids', e.n_kids, 'parents', e.n_parents)
        from scan_events e left join staff_users s on s.id = e.actor_id left join parties p on p.id = e.party_id
        where (since is null or e.received_at >= since)
          and not (e.action = 'void' and e.reason like 'Flush: %')
      ), page as (
        select * from entries
        where p_before_us is null or (at_us, key) < (p_before_us, p_before_key)
        order by at_us desc, key desc limit lim
      )
      select jsonb_agg(jsonb_build_object('key', key, 'atUs', at_us, 'actor', actor, 'kind', kind, 'subject', subject,
                                          'partyId', party_id, 'reason', reason, 'n', n, 'extra', extra) order by at_us desc, key desc)
      from page
    ), '[]'::jsonb));
end $$;
