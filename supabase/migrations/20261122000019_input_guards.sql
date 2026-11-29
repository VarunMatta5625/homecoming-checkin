-- Migration 19: input guards found in the QA pass. Safe to apply at any time.
--  1. admin_import_guests: a NULL list slipped past the "no guests" check (NULL <> 'array' is NULL, not true), so
--     admin_import_guests(name, null, true) retired every current guest. It is now refused.
--  2. device_heartbeat: a phone whose clock was years off made the clock offset overflow an int, so its status was never recorded.
--     Text is cut to 60 letters, a negative count becomes 0, and each person keeps at most their 20 newest device rows.
--  3. _push_party (guests registered on the spot): name 2 to 200 letters, school, department and course up to 200, the email must look like one.
--     A very long name used to hit an index-size error after the phone had already shown the guest their pass.
--  4. update_party: a blank or very long guest name is refused (a 1 MB name hit an index-size error).

create or replace function admin_import_guests(p_filename text, p_rows jsonb, p_replace boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me staff_users := _require_role('admin');
  batch uuid := gen_random_uuid();
  r jsonb; n int := 0; flagged int; retired int := 0; codes text[];
  nm text; v text;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The file has no guests'; end if;
  if jsonb_array_length(p_rows) > 10000 then raise exception 'Too many guests in one file (limit 10000). Split it and use Add.'; end if;
  -- Same lock push_batch takes: change numbers then follow commit order, so no phone can miss a row.
  perform pg_advisory_xact_lock(1);

  -- Check every row first, so a bad file changes nothing and the message names the guest.
  for r in select value from jsonb_array_elements(p_rows) loop
    n := n + 1;
    nm := btrim(coalesce(r->>'name', ''));
    if length(nm) < 2 then raise exception 'Guest %: the name is missing', n; end if;
    if coalesce(r->>'batchYear', '') !~ '^\d{4}$' then raise exception 'Guest % (%): the batch year must be a 4-digit year', n, nm; end if;
    if length(right(regexp_replace(coalesce(r->>'mobile', ''), '\D', '', 'g'), 10)) <> 10 then raise exception 'Guest % (%): the mobile needs 10 digits', n, nm; end if;
    if coalesce(nullif(r->>'spouse', ''), 'no') not in ('no', 'yes', 'maybe') then raise exception 'Guest % (%): spouse must be no, yes or maybe', n, nm; end if;
    if coalesce(nullif(r->>'parking', ''), 'none') not in ('none', 'two_wheeler', 'four_wheeler') then raise exception 'Guest % (%): parking must be none, two_wheeler or four_wheeler', n, nm; end if;
    v := nullif(r->>'accommodation', '');
    if v is not null and v not in ('no', 'yes', 'maybe') then raise exception 'Guest % (%): accommodation must be no, yes or maybe', n, nm; end if;
    v := coalesce(nullif(r->>'children', ''), '0');
    if v !~ '^\d{1,2}$' or v::int > 10 then raise exception 'Guest % (%): children must be a number from 0 to 10', n, nm; end if;
    v := nullif(r->>'dinnerOverride', '');
    if v is not null and v !~ '^\d{1,3}$' then raise exception 'Guest % (%): dinner override must be a whole number', n, nm; end if;
    v := nullif(btrim(coalesce(r->>'email', '')), '');
    if v is not null and v !~ '^[^@\s]+@[^@\s]+$' then raise exception 'Guest % (%): the email does not look right', n, nm; end if;
  end loop;

  perform set_config('app.reason', 'Guest list import' || coalesce(': ' || nullif(btrim(p_filename), ''), ''), true);
  if p_replace then
    if (select is_live from event_settings) then raise exception 'The event is live: the guest list can no longer be replaced. Use Add.'; end if;
    if exists (select 1 from scan_events) then
      raise exception 'Scans already exist, so the list cannot be replaced. Clear the test activity first (see supabase/README.md), then import again.';
    end if;
    update parties set deleted_at = now(), updated_by = me.id where deleted_at is null;
    get diagnostics retired = row_count;
  end if;

  insert into import_batches (id, filename, row_count) values (batch, nullif(btrim(p_filename), ''), n);
  codes := _new_pass_codes(n);

  -- One statement for everyone. A guest whose mobile is already on a current guest, or on an earlier row of this file,
  -- is still created but flagged (possible_duplicate_of). Never merged. Retired guests do not count.
  with rw as materialized (
    select t.n::int as n, gen_random_uuid() as pid, btrim(t.r->>'name') as nm, (t.r->>'batchYear')::int as yr,
           nullif(btrim(t.r->>'school'), '') as school, nullif(btrim(t.r->>'department'), '') as department,
           nullif(btrim(t.r->>'course'), '') as course, d.digits, '+91' || d.digits as mob,
           nullif(btrim(coalesce(t.r->>'email', '')), '') as email,
           coalesce(nullif(t.r->>'spouse', ''), 'no') as spouse, coalesce(nullif(t.r->>'children', ''), '0')::int as children,
           coalesce(nullif(t.r->>'parking', ''), 'none') as parking, nullif(t.r->>'accommodation', '') as acc,
           nullif(t.r->>'dinnerOverride', '')::int as ovr
    from jsonb_array_elements(p_rows) with ordinality as t(r, n),
         lateral (select right(regexp_replace(coalesce(t.r->>'mobile', ''), '\D', '', 'g'), 10) as digits) d
  ), existing as materialized (
    select distinct on (c.mobile) c.mobile, c.party_id
    from party_contacts c join parties p on p.id = c.party_id
    where p.deleted_at is null and p.id <> all (select pid from rw)
    order by c.mobile, p.created_at, p.id
  ), flagged_rows as materialized (
    select rw.n, rw.pid,
           coalesce(ex.party_id, case when first_value(rw.n) over w < rw.n then first_value(rw.pid) over w end) as dup
    from rw left join existing ex on ex.mobile = rw.mob
    window w as (partition by rw.mob order by rw.n)
  ), made as (
    insert into parties (id, pass_code, qr_token, source, lead_name, batch_year, school, department, course, mobile_last4,
                         spouse, children, entitled_override, parking, accommodation, possible_duplicate_of, import_batch_id,
                         created_by, updated_by)
    select rw.pid, u.code, translate(encode(decode(replace(gen_random_uuid()::text, '-', ''), 'hex'), 'base64'), '+/=', '-_'),
           'booked', rw.nm, rw.yr, rw.school, rw.department, rw.course, right(rw.digits, 4), rw.spouse::ynm, rw.children, rw.ovr,
           rw.parking::parking_type, rw.acc::ynm, f.dup, batch, me.id, me.id
    from rw join flagged_rows f on f.n = rw.n join unnest(codes) with ordinality as u(code, n) on u.n = rw.n
    returning id
  )
  insert into party_contacts (party_id, mobile, email) select rw.pid, rw.mob, rw.email from rw;

  select count(*) into flagged from parties where import_batch_id = batch and possible_duplicate_of is not null;
  return jsonb_build_object('batch', batch, 'imported', n, 'flagged', flagged, 'retired', retired);
end $$;

create or replace function update_party(p_id uuid, p_patch jsonb, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('staff');
begin
  if coalesce(btrim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  if p_patch ?| array['spouse', 'children', 'entitled_override', 'extra_spouse', 'extra_kids'] then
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

create or replace function device_heartbeat(p_device_id uuid, p_counter text, p_pending_count int, p_app_version text, p_client_now timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_staff(); off numeric := extract(epoch from (now() - p_client_now)) * 1000;
begin
  insert into device_status (device_id, user_id, counter, pending_count, app_version, last_sync_at, clock_offset_ms)
  values (p_device_id, me.id, left(p_counter, 60), greatest(coalesce(p_pending_count, 0), 0), left(p_app_version, 60), now(),
          greatest(least(off, 2000000000), -2000000000)::int)
  on conflict (device_id, user_id) do update set counter = excluded.counter,
    pending_count = excluded.pending_count, app_version = excluded.app_version,
    last_sync_at = excluded.last_sync_at, clock_offset_ms = excluded.clock_offset_ms;
  -- Anyone signed in can call this with any device id: keep only their 20 newest rows.
  delete from device_status d where d.user_id = me.id and d.device_id in
    (select x.device_id from device_status x where x.user_id = me.id order by x.last_sync_at desc, x.device_id offset 20);
end $$;

create or replace function _push_party(me staff_users, p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare pt jsonb := p->'party'; ct jsonb := p->'contact'; pid uuid := (pt->>'id')::uuid; digits text; mob text; dup uuid; nm text := btrim(pt->>'leadName');
        em text := nullif(btrim(ct->>'email'), '');
begin
  if exists (select 1 from parties where id = pid) then return '{"status":"duplicate"}'::jsonb; end if;
  if length(coalesce(nm, '')) < 2 or length(nm) > 200 then raise exception 'The name must be 2 to 200 letters'; end if;
  if length(coalesce(pt->>'school', '')) > 200 or length(coalesce(pt->>'department', '')) > 200 or length(coalesce(pt->>'course', '')) > 200 then
    raise exception 'School, department and course can be 200 letters at most';
  end if;
  if em is not null and (length(em) > 200 or em !~ '^[^@\s]+@[^@\s]+$') then raise exception 'The email does not look right'; end if;
  digits := right(regexp_replace(coalesce(ct->>'mobile', ''), '\D', '', 'g'), 10);
  if length(digits) <> 10 then raise exception 'Mobile needs 10 digits'; end if;
  mob := '+91' || digits;
  -- Same mobile as an existing party: still create it, but flag it. Never auto-merge.
  select party_id into dup from party_contacts where mobile = mob limit 1;
  insert into parties (id, pass_code, qr_token, source, lead_name, batch_year, school, department, course, mobile_last4,
                       spouse, children, parking, possible_duplicate_of, created_by, updated_by)
  values (pid, pt->>'passCode', pt->>'qrToken', 'onspot', nm, (pt->>'batchYear')::int,
          pt->>'school', pt->>'department', pt->>'course', right(digits, 4),
          (pt->>'spouse')::ynm, (pt->>'children')::int, coalesce(pt->>'parking', 'none')::parking_type, dup, me.id, me.id);
  insert into party_contacts (party_id, mobile, email) values (pid, mob, em);
  return '{"status":"accepted"}'::jsonb;
end $$;
