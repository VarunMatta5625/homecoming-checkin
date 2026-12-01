-- Migration 22: parents can be registered, and the audit log says who came.
--
-- 1. Parents on the guest list. parties.parents (0 to 2, default 0) is part of the registered party and of party_size,
--    so a registered parent is checked in like a registered kid: no reason, and a volunteer can add one more above the list
--    only with a reason (up to 2 in all). The guest list file takes a Parents column; the on-spot form a Parents stepper.
--    An on-spot guest is held to 3 kids and 2 parents on the server too (the form already stops there).
--    Passes already issued are unchanged: parents is 0 for every existing guest.
-- 2. The check-in rule counts what the list registered: a volunteer's parents above the list, not just any parent, need a reason.
-- 3. audit_feed gives each check-in's kinds (alumnus, spouse, kids, parents); the app now words the line with them and the reason.
-- Apply after migration 21 and before the app that sends parents on a registration. Safe on a live project.

alter table parties add column parents int not null default 0 check (parents between 0 and 2);

-- party_size is a generated column that includes parents: it has to be re-created, and party_state reads it.
drop view party_state;
alter table parties drop column party_size;
alter table parties add column party_size int generated always as
  (1 + (case when spouse <> 'no' then 1 else 0 end) + children + parents + extra_spouse + extra_kids) stored;
grant select (party_size, parents) on parties to authenticated;

create view party_state with (security_invoker = true) as
with live as (
  select e.* from scan_events e
  where e.action = 'pass'
    and not exists (select 1 from scan_events v where v.action = 'void' and v.voids_event_id = e.id)
),
st as (
  select party_id, checkpoint, sum(n_alumnus)::int a, sum(n_spouse)::int s, sum(n_kids)::int k, sum(n_parents)::int pa, min(client_at) first_at
  from live group by 1, 2
)
select p.id as party_id,
  p.party_size                                              as entitled,
  (coalesce(en.a + en.s + en.k + en.pa, 0) > 0)             as entered,
  en.first_at                                               as entered_at,
  en.a + en.s + en.k + en.pa                                as headcount,
  (p.possible_duplicate_of is not null)                     as possible_duplicate,
  coalesce(sc.a, 0) as security_alumnus, coalesce(sc.s, 0) as security_spouse, coalesce(sc.k, 0) as security_kids, coalesce(sc.pa, 0) as security_parents,
  coalesce(en.a, 0) as entry_alumnus,    coalesce(en.s, 0) as entry_spouse,    coalesce(en.k, 0) as entry_kids,    coalesce(en.pa, 0) as entry_parents,
  coalesce(dn.a, 0) as dinner_alumnus,   coalesce(dn.s, 0) as dinner_spouse,   coalesce(dn.k, 0) as dinner_kids,   coalesce(dn.pa, 0) as dinner_parents
from parties p
left join st sc on sc.party_id = p.id and sc.checkpoint = 'security'
left join st en on en.party_id = p.id and en.checkpoint = 'entry'
left join st dn on dn.party_id = p.id and dn.checkpoint = 'dinner'
where p.deleted_at is null;
revoke all on party_state from public, anon, authenticated;
grant select on party_state to authenticated;

create or replace function get_snapshot(p_party_after bigint default 0, p_event_after bigint default 0, p_limit int default 1000)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare ps jsonb; es jsonb; pc bigint; ec bigint; pn int; en int;
begin
  perform _require_staff();
  select coalesce(jsonb_agg(to_jsonb(x) order by x.change_seq), '[]'::jsonb), coalesce(max(x.change_seq), p_party_after), count(*)
    into ps, pc, pn
  from (select id, pass_code, qr_token, source, lead_name, batch_year, school, department, course, mobile_last4,
               spouse, children, parents, extra_spouse, extra_kids, party_size, parking, possible_duplicate_of, deleted_at, change_seq
        from parties where change_seq > p_party_after order by change_seq limit p_limit) x;
  select coalesce(jsonb_agg(to_jsonb(y) order by y.seq), '[]'::jsonb), coalesce(max(y.seq), p_event_after), count(*)
    into es, ec, en
  from (select e.id, e.seq, e.party_id, e.checkpoint, e.action, e.qty, e.n_alumnus as alumnus, e.n_spouse as spouse,
               e.n_kids as kids, e.n_parents as parents, e.voids_event_id, e.reason, e.override_reason,
               e.method, e.actor_id, coalesce(s.display_name, split_part(s.email::text, '@', 1)) as actor_name, e.counter,
               e.device_id, (extract(epoch from e.client_at) * 1000)::bigint as client_at,
               (extract(epoch from e.received_at) * 1000)::bigint as received_at
        from scan_events e left join staff_users s on s.id = e.actor_id
        where e.seq > p_event_after order by e.seq limit p_limit) y;
  return jsonb_build_object('parties', ps, 'events', es, 'party_cursor', pc, 'event_cursor', ec,
                            'more', (pn = p_limit or en = p_limit));
end $$;

create or replace function _push_event(me staff_users, p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  eid uuid := (p->>'id')::uuid;
  act event_action := coalesce(p->>'action', 'pass')::event_action;
  vid uuid := nullif(p->>'voidsEventId', '')::uuid;
  cat timestamptz := to_timestamp((p->>'clientAt')::numeric / 1000.0);
  pid uuid := (p->>'partyId')::uuid;
  cp text := coalesce(p->>'checkpoint', '');
  tgt scan_events; par parties; sec boolean; prev text; nxt text; prev_label text;
  na int := 0; ns int := 0; nk int := 0; np int := 0; q int;
  ua int; us int; uk int; up int;      -- already counted at this stage
  ma int; ms int; mk int; mp int;      -- the most this stage may reach
  xa int; xs int; xk int; xp int;      -- the next stage's total
  ra int; rs int; rk int; rp int;      -- remaining at this stage after an undo (on a pass: what the list registered)
  is_admin boolean := me.role >= 'admin';
  limit_k int := case when me.role >= 'admin' then 50 else 3 end;
  limit_p int := case when me.role >= 'admin' then 50 else 2 end;
  legacy boolean := false;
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
      select t.a, t.s, t.k, t.p into ra, rs, rk, rp from _stage_totals(pid, cp, vid) t;
      select t.a, t.s, t.k, t.p into xa, xs, xk, xp from _stage_totals(pid, nxt) t;
      if xa > ra or xs > rs or xk > rk or xp > rp then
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
    rp := par.parents;
    if p ? 'alumnus' or p ? 'spouse' or p ? 'kids' or p ? 'parents' then
      na := coalesce((p->>'alumnus')::int, 0); ns := coalesce((p->>'spouse')::int, 0);
      nk := coalesce((p->>'kids')::int, 0); np := coalesce((p->>'parents')::int, 0);
    else
      -- A phone on an older version sends heads only: alumnus first, then spouse, then kids. It cannot add kids or parents.
      legacy := true;
      q := coalesce((p->>'qty')::int, 1);
      na := least(1, q); ns := least(rs, q - na); nk := q - na - ns;
    end if;
    if na < 0 or ns < 0 or nk < 0 or np < 0 or na > 1 then raise exception 'Invalid head count'; end if;
    q := na + ns + nk + np;
    if q = 0 then raise exception 'Nobody to check in'; end if;

    prev := case cp when 'dinner' then 'entry' when 'entry' then case when coalesce(sec, false) then 'security' end end;
    select t.a, t.s, t.k, t.p into ua, us, uk, up from _stage_totals(pid, cp) t;
    if prev is null then
      -- First stage: the list caps the alumnus and spouse; kids and parents may go above it, up to this person's limit.
      ma := 1; ms := rs;
      mk := case when legacy then rk else greatest(rk, limit_k) end;
      mp := case when legacy then rp else greatest(rp, limit_p) end;
    else
      select t.a, t.s, t.k, t.p into ma, ms, mk, mp from _stage_totals(pid, prev) t;
      select label into prev_label from checkpoints where code = prev;
    end if;
    -- Only a kind this scan adds is checked: an admin's larger total of one kind must not block a volunteer adding another.
    if na > 0 and ua + na > ma then
      raise exception '%', case when prev is null then 'The alumnus is already counted' else 'The alumnus has not been through ' || prev_label end;
    end if;
    if ns > 0 and us + ns > ms then
      raise exception '%', case when prev is null then format('Only %s spouse on this pass (an admin can add more)', ms)
                                else format('Only %s spouse through %s so far', ms, prev_label) end;
    end if;
    if nk > 0 and uk + nk > mk then
      raise exception '%', case when prev is null then format('Only %s kids on this pass (%s)', mk, case when is_admin then 'that is the most' else 'an admin can add more' end)
                                else format('Only %s kids through %s so far', mk, prev_label) end;
    end if;
    if np > 0 and up + np > mp then
      raise exception '%', case when prev is null then format('Only %s parents on this pass (%s)', mp, case when is_admin then 'that is the most' else 'an admin can add more' end)
                                else format('Only %s parents through %s so far', mp, prev_label) end;
    end if;
    -- Above the list (more kids or parents than registered): everyone but an admin gives a reason, kept on the scan.
    if prev is null and not is_admin and ((nk > 0 and uk + nk > rk) or (np > 0 and up + np > rp))
       and length(btrim(coalesce(p->>'reason', ''))) < 3 then
      raise exception 'A reason is required to add kids or parents above the guest list';
    end if;
  end if;

  insert into scan_events (id, party_id, checkpoint, action, qty, n_alumnus, n_spouse, n_kids, n_parents, voids_event_id, reason,
                           override_reason, method, actor_id, counter, device_id, client_at, app_version)
  values (eid, pid, cp, act, q, na, ns, nk, np, vid, nullif(p->>'reason', ''), nullif(p->>'overrideReason', ''), p->>'method',
          me.id, nullif(p->>'counter', ''), (p->>'deviceId')::uuid, cat, p->>'appVersion');
  return '{"status":"accepted"}'::jsonb;
end $$;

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
    v := coalesce(nullif(r->>'parents', ''), '0');
    if v !~ '^\d$' or v::int > 2 then raise exception 'Guest % (%): parents must be a number from 0 to 2', n, nm; end if;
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
           coalesce(nullif(t.r->>'parents', ''), '0')::int as parents,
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
                         spouse, children, parents, entitled_override, parking, accommodation, possible_duplicate_of, import_batch_id,
                         created_by, updated_by)
    select rw.pid, u.code, translate(encode(decode(replace(gen_random_uuid()::text, '-', ''), 'hex'), 'base64'), '+/=', '-_'),
           'booked', rw.nm, rw.yr, rw.school, rw.department, rw.course, right(rw.digits, 4), rw.spouse::ynm, rw.children, rw.parents, rw.ovr,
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

create or replace function _push_party(me staff_users, p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare pt jsonb := p->'party'; ct jsonb := p->'contact'; pid uuid := (pt->>'id')::uuid; digits text; mob text; dup uuid; nm text := btrim(pt->>'leadName');
        em text := nullif(btrim(ct->>'email'), '');
begin
  if exists (select 1 from parties where id = pid) then return '{"status":"duplicate"}'::jsonb; end if;
  if length(coalesce(nm, '')) < 2 or length(nm) > 200 then raise exception 'The name must be 2 to 200 letters'; end if;
  if length(coalesce(pt->>'school', '')) > 200 or length(coalesce(pt->>'department', '')) > 200 or length(coalesce(pt->>'course', '')) > 200 then
    raise exception 'School, department and course can be 200 letters at most';
  end if;
  if coalesce((pt->>'children')::int, 0) not between 0 and 3 then raise exception 'Kids: 0 to 3 for a guest registered on the spot'; end if;
  if coalesce((pt->>'parents')::int, 0) not between 0 and 2 then raise exception 'Parents: 0 to 2 for a guest registered on the spot'; end if;
  if em is not null and (length(em) > 200 or em !~ '^[^@\s]+@[^@\s]+$') then raise exception 'The email does not look right'; end if;
  digits := right(regexp_replace(coalesce(ct->>'mobile', ''), '\D', '', 'g'), 10);
  if length(digits) <> 10 then raise exception 'Mobile needs 10 digits'; end if;
  mob := '+91' || digits;
  -- Same mobile as an existing party: still create it, but flag it. Never auto-merge.
  select party_id into dup from party_contacts where mobile = mob limit 1;
  insert into parties (id, pass_code, qr_token, source, lead_name, batch_year, school, department, course, mobile_last4,
                       spouse, children, parents, parking, possible_duplicate_of, created_by, updated_by)
  values (pid, pt->>'passCode', pt->>'qrToken', 'onspot', nm, (pt->>'batchYear')::int,
          pt->>'school', pt->>'department', pt->>'course', right(digits, 4),
          (pt->>'spouse')::ynm, (pt->>'children')::int, coalesce((pt->>'parents')::int, 0), coalesce(pt->>'parking', 'none')::parking_type, dup, me.id, me.id);
  insert into party_contacts (party_id, mobile, email) values (pid, mob, em);
  return '{"status":"accepted"}'::jsonb;
end $$;

create or replace function admin_export_passes() returns jsonb language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('admin'); out jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'pass_code', p.pass_code, 'qr_token', p.qr_token, 'lead_name', p.lead_name, 'batch_year', p.batch_year,
           'school', p.school, 'department', p.department, 'course', p.course, 'mobile_last4', p.mobile_last4,
           'spouse', p.spouse, 'children', p.children, 'parents', p.parents, 'party_size', p.party_size, 'parking', p.parking,
           'mobile', c.mobile, 'email', c.email) order by p.pass_code), '[]'::jsonb)
    into out
  from parties p left join party_contacts c on c.party_id = p.id
  where p.deleted_at is null;
  insert into audit_log (actor_id, table_name, row_id, action, after, reason)
  values (me.id, 'party_contacts', 'all', 'read', jsonb_build_object('guests', jsonb_array_length(out)), 'Pass list export');
  return out;
end $$;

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

revoke execute on function admin_import_guests(text, jsonb, boolean), admin_export_passes(), audit_feed(int, bigint, text) from public, anon;
grant execute on function admin_import_guests(text, jsonb, boolean), admin_export_passes(), audit_feed(int, bigint, text) to authenticated;
