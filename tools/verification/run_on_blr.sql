-- BLR only. Adds the Verification stage. Safe: all or nothing.
begin;
-- Migration 29: a Verification stage before Security (BLR only).
--
-- 1. Stages become Verification -> Security -> Event check-in -> Dinner where event_settings.verification_step is on.
--    Verification is then the first stage: it is capped by the registered party and takes the spouse, kids and parents added
--    at the door. Security can count at most what Verification counted, and is refused for a guest not yet verified.
--    An undo at Verification is refused while Security still counts those people.
-- 2. Two Verification counters (an admin can change the number), party_state columns for the new stage, and
--    get_settings() tells the app whether the stage is on.
-- 3. It is switched on here for Bengaluru only. VSKP and HYD behave as before.
-- A phone on an older app does not know the stage, so its Security scans of unverified guests are refused: update every
-- phone. To switch the stage off again:
--   update event_settings set verification_step = false;
--   update counters set active = false where kind = 'verification';
-- (Number 28 was never released.)

alter table event_settings add column verification_step boolean not null default false;
alter table event_settings add constraint verification_needs_security check (security_step or not verification_step);

insert into checkpoints (code, label, requires, counted, sort) values ('verification', 'Verification', null, false, -1)
  on conflict (code) do nothing;
alter table counters drop constraint counters_kind_check;
alter table counters add constraint counters_kind_check check (kind in ('verification', 'security', 'gate', 'dinner', 'desk'));
insert into counters (code, label, kind, active)
  select 'VER-' || i, 'Verification ' || i, 'verification', false from generate_series(1, 2) i
  on conflict (code) do nothing;

update event_settings set verification_step = true where campus_code = 'BLR' and security_step;
update counters set active = true where kind = 'verification' and (select verification_step from event_settings);

create or replace view party_state with (security_invoker = true) as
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
  coalesce(dn.a, 0) as dinner_alumnus,   coalesce(dn.s, 0) as dinner_spouse,   coalesce(dn.k, 0) as dinner_kids,   coalesce(dn.pa, 0) as dinner_parents,
  coalesce(vf.a, 0) as verification_alumnus, coalesce(vf.s, 0) as verification_spouse, coalesce(vf.k, 0) as verification_kids, coalesce(vf.pa, 0) as verification_parents
from parties p
left join st vf on vf.party_id = p.id and vf.checkpoint = 'verification'
left join st sc on sc.party_id = p.id and sc.checkpoint = 'security'
left join st en on en.party_id = p.id and en.checkpoint = 'entry'
left join st dn on dn.party_id = p.id and dn.checkpoint = 'dinner'
where p.deleted_at is null;

create or replace function get_settings() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare e event_settings;
begin
  perform _require_staff();
  select * into e from event_settings;
  return jsonb_build_object('campusCode', e.campus_code, 'campusName', e.campus_name, 'eventName', e.event_name,
    'eventDate', e.event_date, 'venue', e.venue, 'securityStep', e.security_step, 'verificationStep', e.verification_step, 'minBatchYear', e.min_batch_year,
    'maxBatchYear', e.max_batch_year, 'schools', e.schools, 'isLive', e.is_live, 'passPrefix', e.pass_prefix);
end $$;

create or replace function admin_set_counter_count(p_kind text, p_count int) returns jsonb language plpgsql security definer set search_path = public as $$
declare me staff_users := _require_role('admin'); before int; pre text; lbl text; k text := case p_kind when 'gate' then 'gates' else p_kind end;
begin
  if p_kind not in ('verification', 'security', 'gate', 'dinner') then raise exception 'Unknown counter kind'; end if;
  if p_count is null or p_count < 1 or p_count > 20 then raise exception 'Choose from 1 to 20 counters'; end if;
  pre := case p_kind when 'verification' then 'VER-' when 'security' then 'SEC-' when 'gate' then 'GATE-' else 'DINNER-' end;
  lbl := case p_kind when 'verification' then 'Verification ' when 'security' then 'Security ' when 'gate' then 'Event check-in ' else 'Dinner ' end;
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

create or replace function _push_event(me staff_users, p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  eid uuid := (p->>'id')::uuid;
  act event_action := coalesce(p->>'action', 'pass')::event_action;
  vid uuid := nullif(p->>'voidsEventId', '')::uuid;
  cat timestamptz := to_timestamp((p->>'clientAt')::numeric / 1000.0);
  pid uuid := (p->>'partyId')::uuid;
  cp text := coalesce(p->>'checkpoint', '');
  tgt scan_events; par parties; sec boolean; ver boolean; prev text; nxt text; prev_label text;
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
  select security_step, verification_step into sec, ver from event_settings;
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
    nxt := case cp when 'verification' then 'security' when 'security' then 'entry' when 'entry' then 'dinner' end;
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
    if cp not in ('verification', 'security', 'entry', 'dinner') then raise exception 'Unknown stage'; end if;
    if cp = 'verification' and not coalesce(ver, false) then raise exception 'This campus has no verification stage'; end if;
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

    prev := case cp when 'dinner' then 'entry' when 'entry' then case when coalesce(sec, false) then 'security' end
                    when 'security' then case when coalesce(ver, false) then 'verification' end end;
    select t.a, t.s, t.k, t.p into ua, us, uk, up from _stage_totals(pid, cp) t;
    if prev is null then
      -- First stage: the list caps the alumnus and spouse; kids and parents may go above it, up to this person's limit.
      ma := 1; ms := case when legacy then rs else greatest(rs, 1) end;   -- a guest can bring one spouse who is not on the list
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
    if prev is null and not is_admin and ((nk > 0 and uk + nk > rk) or (np > 0 and up + np > rp) or (ns > 0 and us + ns > rs))
       and length(btrim(coalesce(p->>'reason', ''))) < 3 then
      raise exception 'A reason is required to add a spouse, kids or parents above the guest list';
    end if;
  end if;

  insert into scan_events (id, party_id, checkpoint, action, qty, n_alumnus, n_spouse, n_kids, n_parents, voids_event_id, reason,
                           override_reason, method, actor_id, counter, device_id, client_at, app_version)
  values (eid, pid, cp, act, q, na, ns, nk, np, vid, nullif(p->>'reason', ''), nullif(p->>'overrideReason', ''), p->>'method',
          me.id, nullif(p->>'counter', ''), (p->>'deviceId')::uuid, cat, p->>'appVersion');
  return '{"status":"accepted"}'::jsonb;
end $$;
commit;
select campus_code, security_step, verification_step, (select count(*) from counters where kind = 'verification' and active) as verification_counters from event_settings;
