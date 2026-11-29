-- Stages, who came, caps, and the admin raise. Supersedes migration 9 (check-in only): it does not matter whether 9
-- was applied. Safe on a database that has it and on one that does not.
--
-- 1. Stages. 'security' (BLR only, switched on by event_settings.security_step), 'entry' (shown as "Event check-in")
--    and 'dinner' (a check-in into the dinner arena; nothing is served). Internal codes stay; only labels change.
-- 2. Every scan records who came: n_alumnus (0 or 1), n_spouse, n_kids. qty stays and equals their sum. Old rows are
--    filled in the way the stats screen already estimated it: alumnus first, then spouse, then kids. This is the only
--    time the append-only log is touched, and only to fill the new columns.
-- 3. _push_event enforces the caps by kind, under the same lock as push_batch: a stage's live total cannot exceed the
--    stage before it (dinner <= event check-in <= security); the first stage of a campus is capped by the registered
--    party. An undo is refused while the next stage holds more than what would remain.
-- 4. The registered party can only grow through admin_raise_party (admin, with a reason, audited). update_party no
--    longer touches spouse, children or entitled_override.
-- 5. party_state carries per-stage totals by kind. entered / headcount / entered_at keep meaning "Event check-in".
-- 6. event_settings holds the campus; get_settings() gives it to the app.

-- 0. The dev role: above admin. A dev is the only one who can add or change a dev (an admin cannot). Which campuses a dev
--    can work in is decided by the dev having a row in each campus project's staff_users. The new value must not be used
--    in this same transaction, so nothing below mentions it except inside function bodies.
alter type app_role add value if not exists 'dev';

create or replace function guard_last_admin() returns trigger language plpgsql as $$
begin
  if old.role >= 'admin' and old.active
     and (tg_op = 'DELETE' or new.role < 'admin' or not new.active) then
    if not exists (select 1 from staff_users where role >= 'admin' and active and id <> old.id) then
      raise exception 'Cannot remove, demote or deactivate the last active admin';
    end if;
  end if;
  return coalesce(new, old);
end $$;

create or replace function admin_set_user(p_email text, p_name text, p_role app_role, p_active boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('admin'); s staff_users;
begin
  if coalesce(btrim(p_email), '') !~ '^[^@\s]+@[^@\s]+$' then raise exception 'Enter a valid email'; end if;
  if me.role <> 'dev' and (p_role = 'dev' or exists (select 1 from staff_users where email = lower(btrim(p_email)) and role = 'dev')) then
    raise exception 'Only a dev can add or change a dev';
  end if;
  insert into staff_users (email, display_name, role, active, created_by)
  values (lower(btrim(p_email)), nullif(btrim(p_name), ''), p_role, p_active, me.id)
  on conflict (email) do update set display_name = excluded.display_name, role = excluded.role,
    active = excluded.active, updated_at = now()
  returning * into s;
  return jsonb_build_object('email', s.email, 'name', coalesce(s.display_name, ''), 'role', s.role, 'active', s.active);
end $$;

create or replace function admin_delete_user(p_email text) returns jsonb language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('admin'); tgt staff_users;
begin
  select * into tgt from staff_users where email = lower(btrim(p_email));
  if not found then raise exception 'No such person'; end if;
  if tgt.role = 'dev' and me.role <> 'dev' then raise exception 'Only a dev can delete a dev'; end if;
  if tgt.id = me.id then raise exception 'You can''t delete yourself'; end if;
  if tgt.active then raise exception 'Switch them off first'; end if;
  if _user_has_history(tgt.id) then raise exception 'They have scans or edits on record, so they can only be switched off'; end if;
  perform set_config('app.reason', 'User deleted', true);
  update audit_log set actor_id = null where actor_id = tgt.id;
  delete from device_status where user_id = tgt.id;
  delete from staff_users where id = tgt.id;     -- the audit trigger records the deletion, with who did it
  return jsonb_build_object('email', tgt.email);
end $$;

-- 1. Stages -----------------------------------------------------------------------------------------------------
insert into checkpoints (code, label, requires, counted, sort) values ('security', 'Security', null, false, 0)
  on conflict (code) do nothing;
update checkpoints set label = 'Event check-in' where code = 'entry';
update checkpoints set label = 'Dinner', counted = false where code = 'dinner';

alter table counters drop constraint counters_kind_check;
alter table counters add constraint counters_kind_check check (kind in ('security', 'gate', 'dinner', 'desk'));
update counters set label = 'Event check-in ' || substr(code, 6) where kind = 'gate' and code like 'GATE-%';
update counters set label = 'Dinner ' || substr(code, 8) where kind = 'dinner' and code like 'DINNER-%';
update counters set active = true where kind = 'dinner';
insert into counters (code, label, kind, active)
  select 'SEC-' || i, 'Security ' || i, 'security', false from generate_series(1, 2) i
  on conflict (code) do nothing;

-- 6. Campus settings (read here so the rest can use security_step) ------------------------------------------------
alter table event_settings
  add column campus_code text not null default 'VSKP' check (campus_code in ('VSKP', 'BLR', 'HYD')),
  add column campus_name text not null default 'Visakhapatnam',
  add column venue text,
  add column security_step boolean not null default false,
  add column min_batch_year int not null default 1984,
  add column max_batch_year int not null default 2026,
  add column schools jsonb not null default
    '["School of Technology","School of Science","School of Business","School of Pharmacy","School of Law","School of Architecture","GITAM Dental College"]'::jsonb;

create function get_settings() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare e event_settings;
begin
  perform _require_staff();
  select * into e from event_settings;
  return jsonb_build_object('campusCode', e.campus_code, 'campusName', e.campus_name, 'eventName', e.event_name,
    'eventDate', e.event_date, 'venue', e.venue, 'securityStep', e.security_step, 'minBatchYear', e.min_batch_year,
    'maxBatchYear', e.max_batch_year, 'schools', e.schools, 'isLive', e.is_live);
end $$;

-- 2. Who came ----------------------------------------------------------------------------------------------------
alter table scan_events
  add column n_alumnus int not null default 0,
  add column n_spouse  int not null default 0,
  add column n_kids    int not null default 0;

alter table scan_events disable trigger scan_events_no_update;
update scan_events set n_alumnus = least(1, qty);
update scan_events e set n_spouse = least(case when p.spouse <> 'no' then 1 else 0 end, e.qty - e.n_alumnus)
  from parties p where p.id = e.party_id;
update scan_events set n_kids = qty - n_alumnus - n_spouse;
alter table scan_events enable trigger scan_events_no_update;

alter table scan_events add constraint scan_events_composition
  check (n_alumnus between 0 and 1 and n_spouse >= 0 and n_kids >= 0 and qty = n_alumnus + n_spouse + n_kids);

-- 4. The registered party grows only through admin_raise_party ------------------------------------------------------
drop view party_state;
alter table parties drop column party_size;
alter table parties
  add column extra_spouse int not null default 0 check (extra_spouse between 0 and 5),
  add column extra_kids   int not null default 0 check (extra_kids between 0 and 10),
  add column party_size int generated always as
    (1 + (case when spouse <> 'no' then 1 else 0 end) + children + extra_spouse + extra_kids) stored;
grant select (party_size, extra_spouse, extra_kids) on parties to authenticated;

create or replace function update_party(p_id uuid, p_patch jsonb, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('staff');
begin
  if coalesce(btrim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  if p_patch ?| array['spouse', 'children', 'entitled_override', 'extra_spouse', 'extra_kids'] then
    raise exception 'The registered party can only be raised by an admin';
  end if;
  perform pg_advisory_xact_lock(1);
  perform set_config('app.reason', p_reason, true);
  update parties set
    lead_name  = coalesce(p_patch->>'lead_name', lead_name),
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

-- Raises the registered party (more spouses or kids than the guest list says). Admin only, with a reason; the parties
-- audit trigger records the before and after. Same lock as push_batch, so a scan never sees half of it.
create function admin_raise_party(p_party_id uuid, p_add_spouse int, p_add_kids int, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('admin'); why text := btrim(coalesce(p_reason, ''));
begin
  if length(why) < 3 then raise exception 'A reason is required'; end if;
  if coalesce(p_add_spouse, 0) < 0 or coalesce(p_add_kids, 0) < 0 or coalesce(p_add_spouse, 0) + coalesce(p_add_kids, 0) = 0 then
    raise exception 'Add at least one spouse or child';
  end if;
  perform pg_advisory_xact_lock(1);
  perform set_config('app.reason', why, true);
  update parties set extra_spouse = extra_spouse + coalesce(p_add_spouse, 0), extra_kids = extra_kids + coalesce(p_add_kids, 0),
                     updated_by = me.id
  where id = p_party_id and deleted_at is null;
  if not found then raise exception 'Unknown party'; end if;
end $$;
revoke execute on function admin_raise_party(uuid, int, int, text), get_settings() from public, anon;
grant execute on function admin_raise_party(uuid, int, int, text), get_settings() to authenticated;

-- 3. Caps ----------------------------------------------------------------------------------------------------------
-- Live (not undone) totals of one party at one stage, by kind. p_without leaves one event out (to test an undo).
create function _stage_totals(p_party uuid, p_cp text, p_without uuid default null)
returns table(a int, s int, k int) language sql stable set search_path = public as $$
  select coalesce(sum(e.n_alumnus), 0)::int, coalesce(sum(e.n_spouse), 0)::int, coalesce(sum(e.n_kids), 0)::int
  from scan_events e
  where e.party_id = p_party and e.checkpoint = p_cp and e.action = 'pass' and e.id is distinct from p_without
    and not exists (select 1 from scan_events v where v.action = 'void' and v.voids_event_id = e.id)
$$;

revoke execute on function _stage_totals(uuid, text, uuid) from public, anon, authenticated;

create or replace function _push_event(me staff_users, p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  eid uuid := (p->>'id')::uuid;
  act event_action := coalesce(p->>'action', 'pass')::event_action;
  vid uuid := nullif(p->>'voidsEventId', '')::uuid;
  cat timestamptz := to_timestamp((p->>'clientAt')::numeric / 1000.0);
  pid uuid := (p->>'partyId')::uuid;
  cp text := coalesce(p->>'checkpoint', '');
  tgt scan_events; par parties; sec boolean; prev text; nxt text; prev_label text;
  na int := 0; ns int := 0; nk int := 0; q int;
  ua int; us int; uk int;      -- already counted at this stage
  ma int; ms int; mk int;      -- the most this stage may reach
  xa int; xs int; xk int;      -- the next stage's total
  ra int; rs int; rk int;      -- remaining at this stage after an undo
begin
  if exists (select 1 from scan_events where id = eid) then return '{"status":"duplicate"}'::jsonb; end if;
  perform pg_advisory_xact_lock(1);   -- push_batch already holds it; this makes the cap checks safe on their own too
  select security_step into sec from event_settings;
  if me.role = 'volunteer' and (p->>'method' = 'staff' or nullif(p->>'overrideReason', '') is not null) then
    raise exception 'Staff only';
  end if;

  if act = 'void' then
    select * into tgt from scan_events where id = vid;
    if not found or tgt.action <> 'pass' then raise exception 'Nothing to undo'; end if;
    if tgt.party_id <> pid then raise exception 'That scan belongs to another guest'; end if;
    if exists (select 1 from scan_events where voids_event_id = vid) then raise exception 'Already undone'; end if;
    if me.role = 'volunteer' then
      if tgt.actor_id <> me.id then raise exception 'You can only undo your own scans'; end if;
      if tgt.device_id = (p->>'deviceId')::uuid then
        -- Same phone, one clock.
        if cat < tgt.client_at then raise exception 'That undo is dated before the scan'; end if;
        if cat - tgt.client_at > interval '120 seconds' then raise exception 'Undo window has passed'; end if;
      else
        -- Another phone: its clock can't be compared with the scan's, so use ours.
        if now() - tgt.received_at > interval '120 seconds' then raise exception 'Undo window has passed'; end if;
      end if;
    end if;
    -- The next stage must still be covered by what would remain here.
    cp := tgt.checkpoint;
    nxt := case cp when 'security' then 'entry' when 'entry' then 'dinner' end;
    if nxt is not null then
      select t.a, t.s, t.k into ra, rs, rk from _stage_totals(pid, cp, vid) t;
      select t.a, t.s, t.k into xa, xs, xk from _stage_totals(pid, nxt) t;
      if xa > ra or xs > rs or xk > rk then
        select label into prev_label from checkpoints where code = nxt;
        raise exception 'Undo % first: it has counted more people than would remain here', prev_label;
      end if;
    end if;
    q := 0;
  else
    if cp not in ('security', 'entry', 'dinner') then raise exception 'Unknown stage'; end if;
    if cp = 'security' and not coalesce(sec, false) then raise exception 'This campus has no security stage'; end if;
    select * into par from parties where id = pid;
    if not found then raise exception 'Unknown party'; end if;
    rs := (case when par.spouse <> 'no' then 1 else 0 end) + par.extra_spouse;
    rk := par.children + par.extra_kids;
    if p ? 'alumnus' or p ? 'spouse' or p ? 'kids' then
      na := coalesce((p->>'alumnus')::int, 0); ns := coalesce((p->>'spouse')::int, 0); nk := coalesce((p->>'kids')::int, 0);
    else
      -- A phone on an older version sends heads only: alumnus first, then spouse, then kids.
      q := coalesce((p->>'qty')::int, 1);
      na := least(1, q); ns := least(rs, q - na); nk := q - na - ns;
    end if;
    if na < 0 or ns < 0 or nk < 0 or na > 1 then raise exception 'Invalid head count'; end if;
    q := na + ns + nk;
    if q = 0 then raise exception 'Nobody to check in'; end if;

    prev := case cp when 'dinner' then 'entry' when 'entry' then case when coalesce(sec, false) then 'security' end end;
    select t.a, t.s, t.k into ua, us, uk from _stage_totals(pid, cp) t;
    if prev is null then
      ma := 1; ms := rs; mk := rk;
    else
      select t.a, t.s, t.k into ma, ms, mk from _stage_totals(pid, prev) t;
      select label into prev_label from checkpoints where code = prev;
    end if;
    if ua + na > ma then
      raise exception '%', case when prev is null then 'The alumnus is already counted' else 'The alumnus has not been through ' || prev_label end;
    end if;
    if us + ns > ms then
      raise exception '%', case when prev is null then format('Only %s spouse on this pass (an admin can add more)', ms)
                                else format('Only %s spouse through %s so far', ms, prev_label) end;
    end if;
    if uk + nk > mk then
      raise exception '%', case when prev is null then format('Only %s kids on this pass (an admin can add more)', mk)
                                else format('Only %s kids through %s so far', mk, prev_label) end;
    end if;
  end if;

  insert into scan_events (id, party_id, checkpoint, action, qty, n_alumnus, n_spouse, n_kids, voids_event_id, reason,
                           override_reason, method, actor_id, counter, device_id, client_at, app_version)
  values (eid, pid, cp, act, q, na, ns, nk, vid, nullif(p->>'reason', ''), nullif(p->>'overrideReason', ''), p->>'method',
          me.id, nullif(p->>'counter', ''), (p->>'deviceId')::uuid, cat, p->>'appVersion');
  return '{"status":"accepted"}'::jsonb;
end $$;

-- 5. party_state ---------------------------------------------------------------------------------------------------
create view party_state with (security_invoker = true) as
with live as (
  select e.* from scan_events e
  where e.action = 'pass'
    and not exists (select 1 from scan_events v where v.action = 'void' and v.voids_event_id = e.id)
),
st as (
  select party_id, checkpoint, sum(n_alumnus)::int a, sum(n_spouse)::int s, sum(n_kids)::int k, min(client_at) first_at
  from live group by 1, 2
)
select p.id as party_id,
  p.party_size                                              as entitled,
  (coalesce(en.a + en.s + en.k, 0) > 0)                     as entered,
  en.first_at                                               as entered_at,
  en.a + en.s + en.k                                        as headcount,
  (p.possible_duplicate_of is not null)                     as possible_duplicate,
  coalesce(sc.a, 0) as security_alumnus, coalesce(sc.s, 0) as security_spouse, coalesce(sc.k, 0) as security_kids,
  coalesce(en.a, 0) as entry_alumnus,    coalesce(en.s, 0) as entry_spouse,    coalesce(en.k, 0) as entry_kids,
  coalesce(dn.a, 0) as dinner_alumnus,   coalesce(dn.s, 0) as dinner_spouse,   coalesce(dn.k, 0) as dinner_kids
from parties p
left join st sc on sc.party_id = p.id and sc.checkpoint = 'security'
left join st en on en.party_id = p.id and en.checkpoint = 'entry'
left join st dn on dn.party_id = p.id and dn.checkpoint = 'dinner'
where p.deleted_at is null;
grant select on party_state to authenticated;

create or replace function get_snapshot(p_party_after bigint default 0, p_event_after bigint default 0, p_limit int default 1000)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare ps jsonb; es jsonb; pc bigint; ec bigint; pn int; en int;
begin
  perform _require_staff();
  select coalesce(jsonb_agg(to_jsonb(x) order by x.change_seq), '[]'::jsonb), coalesce(max(x.change_seq), p_party_after), count(*)
    into ps, pc, pn
  from (select id, pass_code, qr_token, source, lead_name, batch_year, school, department, course, mobile_last4,
               spouse, children, extra_spouse, extra_kids, party_size, parking, possible_duplicate_of, deleted_at, change_seq
        from parties where change_seq > p_party_after order by change_seq limit p_limit) x;
  select coalesce(jsonb_agg(to_jsonb(y) order by y.seq), '[]'::jsonb), coalesce(max(y.seq), p_event_after), count(*)
    into es, ec, en
  from (select e.id, e.seq, e.party_id, e.checkpoint, e.action, e.qty, e.n_alumnus as alumnus, e.n_spouse as spouse,
               e.n_kids as kids, e.voids_event_id, e.reason, e.override_reason,
               e.method, e.actor_id, coalesce(s.display_name, split_part(s.email::text, '@', 1)) as actor_name, e.counter,
               e.device_id, (extract(epoch from e.client_at) * 1000)::bigint as client_at,
               (extract(epoch from e.received_at) * 1000)::bigint as received_at
        from scan_events e left join staff_users s on s.id = e.actor_id
        where e.seq > p_event_after order by e.seq limit p_limit) y;
  return jsonb_build_object('parties', ps, 'events', es, 'party_cursor', pc, 'event_cursor', ec,
                            'more', (pn = p_limit or en = p_limit));
end $$;

-- Flush voids every live scan at every stage (it used to void only 'entry').
create or replace function admin_flush_preview() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me staff_users := _require_role('admin'); parties_in int; people int; scans int; onspot int; phones jsonb;
begin
  select count(distinct e.party_id), coalesce(sum(e.qty) filter (where e.checkpoint = 'entry'), 0), count(*)
    into parties_in, people, scans
  from scan_events e
  where e.action = 'pass'
    and not exists (select 1 from scan_events v where v.action = 'void' and v.voids_event_id = e.id);
  select count(*) into onspot from parties where source = 'onspot' and deleted_at is null;
  select coalesce(jsonb_agg(jsonb_build_object('counter', d.counter, 'pending', d.pending_count,
                                               'lastSyncAt', (extract(epoch from d.last_sync_at) * 1000)::bigint)
                            order by d.last_sync_at desc), '[]'::jsonb)
    into phones
  from device_status d
  where d.pending_count > 0 and d.last_sync_at > now() - interval '6 hours';
  return jsonb_build_object('checkedIn', parties_in, 'people', people, 'scans', scans, 'onSpot', onspot, 'phones', phones);
end $$;

create or replace function admin_flush_checkins(p_reason text, p_remove_onspot boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('admin'); why text := btrim(coalesce(p_reason, '')); voided int; removed int := 0;
begin
  if length(why) < 3 then raise exception 'A reason is required'; end if;
  perform pg_advisory_xact_lock(1);
  perform set_config('app.reason', 'Flush: ' || why, true);

  insert into scan_events (id, party_id, checkpoint, action, qty, voids_event_id, reason, method, actor_id, device_id, client_at, app_version)
  select gen_random_uuid(), e.party_id, e.checkpoint, 'void', 0, e.id, 'Flush: ' || why, 'staff', me.id, gen_random_uuid(), now(), 'server'
  from scan_events e
  where e.action = 'pass'
    and not exists (select 1 from scan_events v where v.action = 'void' and v.voids_event_id = e.id);
  get diagnostics voided = row_count;

  if p_remove_onspot then
    select count(*) into removed from parties where source = 'onspot' and deleted_at is null;
    update parties set deleted_at = now(), updated_by = me.id where source = 'onspot' and deleted_at is null;
    delete from party_contacts where party_id in (select id from parties where source = 'onspot' and deleted_at is not null);
  end if;

  insert into audit_log (actor_id, table_name, row_id, action, after, reason)
  values (me.id, 'scan_events', 'all', 'flush', jsonb_build_object('voided', voided, 'removedOnSpot', removed), why);
  return jsonb_build_object('voided', voided, 'removedOnSpot', removed);
end $$;

-- Counters per stage: the number differs per campus. admin_set_gate_count stays (the app calls it) and now delegates.
create function admin_set_counter_count(p_kind text, p_count int) returns jsonb language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('admin'); before int; pre text; lbl text; k text := case p_kind when 'gate' then 'gates' else p_kind end;
begin
  if p_kind not in ('security', 'gate', 'dinner') then raise exception 'Unknown counter kind'; end if;
  if p_count is null or p_count < 1 or p_count > 20 then raise exception 'Choose from 1 to 20 counters'; end if;
  pre := case p_kind when 'security' then 'SEC-' when 'gate' then 'GATE-' else 'DINNER-' end;
  lbl := case p_kind when 'security' then 'Security ' when 'gate' then 'Event check-in ' else 'Dinner ' end;
  select count(*) into before from counters where kind = p_kind and active;
  insert into counters (code, label, kind, active)
    select pre || i, lbl || i, p_kind, true from generate_series(1, p_count) i
  on conflict (code) do nothing;
  update counters set active = (substring(code from length(pre) + 1)::int <= p_count)
    where kind = p_kind and code ~ ('^' || pre || '[0-9]+$');
  insert into audit_log (actor_id, table_name, row_id, action, before, after)
  values (me.id, 'counters', k, 'set', jsonb_build_object(k, before), jsonb_build_object(k, p_count));
  return (select coalesce(jsonb_agg(jsonb_build_object('code', code, 'label', label, 'kind', kind, 'active', active) order by code), '[]'::jsonb)
          from counters where kind = p_kind);
end $$;
revoke execute on function admin_set_counter_count(text, int) from public, anon;
grant execute on function admin_set_counter_count(text, int) to authenticated;

create or replace function admin_set_gate_count(p_count int) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return admin_set_counter_count('gate', p_count);
end $$;
