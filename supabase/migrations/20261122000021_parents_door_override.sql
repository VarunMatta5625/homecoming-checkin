-- Migration 21: parents, and kids and parents added at the door.
--
-- 1. A fourth kind of guest: the alumnus's parents. They are never on the guest list; they are counted at a scan only.
--    scan_events gains n_parents (default 0, so every old row stays valid) and qty = alumnus + spouse + kids + parents.
-- 2. At a campus's first stage (Security where there is one, otherwise Event check-in) kids and parents can be counted
--    above the guest list. The limit is for the stage's total, not per scan:
--      volunteer and staff: kids up to 3 (or the registered number, if that is higher), parents up to 2,
--                           and a reason (at least 3 letters, kept on the scan) for every scan that goes above the list;
--      admin and dev:       up to 50 of each, no reason.
--    Later stages are capped by the stage before, parents included, as before. A phone on the earlier version, which sends
--    only a head count, stays held to the registered party.
-- 3. party_state gains the per-stage parents totals and counts them in headcount. get_snapshot returns parents on each scan.
-- Apply this before the app that sends parents. Safe on a live project: nothing is deleted and old rows keep their meaning.

alter table scan_events add column n_parents int not null default 0;
alter table scan_events drop constraint scan_events_composition;
alter table scan_events add constraint scan_events_composition
  check (n_alumnus between 0 and 1 and n_spouse >= 0 and n_kids >= 0 and n_parents >= 0
         and qty = n_alumnus + n_spouse + n_kids + n_parents);

-- Live (not undone) totals of one party at one stage, by kind. p_without leaves one event out (to test an undo).
drop function _stage_totals(uuid, text, uuid);
create function _stage_totals(p_party uuid, p_cp text, p_without uuid default null)
returns table(a int, s int, k int, p int) language sql stable set search_path = public as $$
  select coalesce(sum(e.n_alumnus), 0)::int, coalesce(sum(e.n_spouse), 0)::int, coalesce(sum(e.n_kids), 0)::int,
         coalesce(sum(e.n_parents), 0)::int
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
  na int := 0; ns int := 0; nk int := 0; np int := 0; q int;
  ua int; us int; uk int; up int;      -- already counted at this stage
  ma int; ms int; mk int; mp int;      -- the most this stage may reach
  xa int; xs int; xk int; xp int;      -- the next stage's total
  ra int; rs int; rk int; rp int;      -- remaining at this stage after an undo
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
      mp := case when legacy then 0 else limit_p end;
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
    -- Above the list (more kids than registered, or any parent): everyone but an admin gives a reason, kept on the scan.
    if prev is null and not is_admin and ((nk > 0 and uk + nk > rk) or np > 0)
       and length(btrim(coalesce(p->>'reason', ''))) < 3 then
      raise exception 'A reason is required to add kids above the guest list, or any parents';
    end if;
  end if;

  insert into scan_events (id, party_id, checkpoint, action, qty, n_alumnus, n_spouse, n_kids, n_parents, voids_event_id, reason,
                           override_reason, method, actor_id, counter, device_id, client_at, app_version)
  values (eid, pid, cp, act, q, na, ns, nk, np, vid, nullif(p->>'reason', ''), nullif(p->>'overrideReason', ''), p->>'method',
          me.id, nullif(p->>'counter', ''), (p->>'deviceId')::uuid, cat, p->>'appVersion');
  return '{"status":"accepted"}'::jsonb;
end $$;

-- party_state: parents per stage, and in the headcount. Re-created, so its privileges are set again (SELECT only, as in migration 17).
drop view party_state;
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
               spouse, children, extra_spouse, extra_kids, party_size, parking, possible_duplicate_of, deleted_at, change_seq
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
