-- Migration 32: siblings, a fifth kind of guest counted at the door.
--
-- 1. Siblings are like parents, never on the guest list: they are counted at a scan only. scan_events gains n_siblings (default 0, so every
--    old row stays valid) and qty = alumnus + spouse + kids + parents + siblings.
-- 2. At a campus's first stage siblings can be counted above the list: a volunteer or staff member up to 3 in all, an admin or dev up to 50.
--    Everyone but an admin gives a reason (3 letters at least), kept on the scan, as for parents. Later stages are capped by the stage
--    before, siblings included. A phone on an older app sends no siblings and keeps working.
-- 3. party_state gains the per-stage sibling totals (at the end) and counts them in headcount. get_snapshot returns siblings on each scan
--    and audit_feed's check-in line carries them.
-- Apply this BEFORE the app that sends siblings: an older database does not refuse them, it silently leaves them out of a scan that also
-- counts someone else (a scan of siblings alone is refused as "Nobody to check in"). Safe on a live project: nothing is deleted.
-- (31 is kept for the audit-log clear fix.)

alter table scan_events add column n_siblings int not null default 0;
alter table scan_events drop constraint scan_events_composition;
alter table scan_events add constraint scan_events_composition
  check (n_alumnus between 0 and 1 and n_spouse >= 0 and n_kids >= 0 and n_parents >= 0 and n_siblings >= 0
         and qty = n_alumnus + n_spouse + n_kids + n_parents + n_siblings);

-- Live (not undone) totals of one party at one stage, by kind. p_without leaves one event out (to test an undo).
drop function _stage_totals(uuid, text, uuid);
create function _stage_totals(p_party uuid, p_cp text, p_without uuid default null)
returns table(a int, s int, k int, p int, b int) language sql stable set search_path = public as $$
  select coalesce(sum(e.n_alumnus), 0)::int, coalesce(sum(e.n_spouse), 0)::int, coalesce(sum(e.n_kids), 0)::int,
         coalesce(sum(e.n_parents), 0)::int, coalesce(sum(e.n_siblings), 0)::int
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
  tgt scan_events; par parties; sec boolean; ver boolean; prev text; nxt text; prev_label text;
  na int := 0; ns int := 0; nk int := 0; np int := 0; nb int := 0; q int;
  ua int; us int; uk int; up int; ub int;      -- already counted at this stage
  ma int; ms int; mk int; mp int; mb int;      -- the most this stage may reach
  xa int; xs int; xk int; xp int; xb int;      -- the next stage's total
  ra int; rs int; rk int; rp int; rb int;      -- remaining at this stage after an undo (on a pass: what the list registered)
  is_admin boolean := me.role >= 'admin';
  limit_k int := case when me.role >= 'admin' then 50 else 3 end;
  limit_p int := case when me.role >= 'admin' then 50 else 2 end;
  limit_b int := case when me.role >= 'admin' then 50 else 3 end;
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
      select t.a, t.s, t.k, t.p, t.b into ra, rs, rk, rp, rb from _stage_totals(pid, cp, vid) t;
      select t.a, t.s, t.k, t.p, t.b into xa, xs, xk, xp, xb from _stage_totals(pid, nxt) t;
      if xa > ra or xs > rs or xk > rk or xp > rp or xb > rb then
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
    rb := 0;   -- siblings are never on the guest list: always counted above it
    if p ? 'alumnus' or p ? 'spouse' or p ? 'kids' or p ? 'parents' or p ? 'siblings' then
      na := coalesce((p->>'alumnus')::int, 0); ns := coalesce((p->>'spouse')::int, 0);
      nk := coalesce((p->>'kids')::int, 0); np := coalesce((p->>'parents')::int, 0); nb := coalesce((p->>'siblings')::int, 0);
    else
      -- A phone on an older version sends heads only: alumnus first, then spouse, then kids. It cannot add kids or parents.
      legacy := true;
      q := coalesce((p->>'qty')::int, 1);
      na := least(1, q); ns := least(rs, q - na); nk := q - na - ns;
    end if;
    if na < 0 or ns < 0 or nk < 0 or np < 0 or nb < 0 or na > 1 then raise exception 'Invalid head count'; end if;
    q := na + ns + nk + np + nb;
    if q = 0 then raise exception 'Nobody to check in'; end if;

    prev := case cp when 'dinner' then 'entry' when 'entry' then case when coalesce(sec, false) then 'security' end
                    when 'security' then case when coalesce(ver, false) then 'verification' end end;
    select t.a, t.s, t.k, t.p, t.b into ua, us, uk, up, ub from _stage_totals(pid, cp) t;
    if prev is null then
      -- First stage: the list caps the alumnus and spouse; kids and parents may go above it, up to this person's limit.
      ma := 1; ms := case when legacy then rs else greatest(rs, 1) end;   -- a guest can bring one spouse who is not on the list
      mk := case when legacy then rk else greatest(rk, limit_k) end;
      mp := case when legacy then rp else greatest(rp, limit_p) end;
      mb := case when legacy then rb else greatest(rb, limit_b) end;
    else
      select t.a, t.s, t.k, t.p, t.b into ma, ms, mk, mp, mb from _stage_totals(pid, prev) t;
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
    if nb > 0 and ub + nb > mb then
      raise exception '%', case when prev is null then format('Only %s siblings on this pass (%s)', mb, case when is_admin then 'that is the most' else 'an admin can add more' end)
                                else format('Only %s siblings through %s so far', mb, prev_label) end;
    end if;
    -- Above the list (more kids, parents or siblings than registered): everyone but an admin gives a reason, kept on the scan.
    if prev is null and not is_admin and ((nk > 0 and uk + nk > rk) or (np > 0 and up + np > rp) or (ns > 0 and us + ns > rs) or (nb > 0 and ub + nb > rb))
       and length(btrim(coalesce(p->>'reason', ''))) < 3 then
      raise exception 'A reason is required to add a spouse, kids, parents or siblings above the guest list';
    end if;
  end if;

  insert into scan_events (id, party_id, checkpoint, action, qty, n_alumnus, n_spouse, n_kids, n_parents, n_siblings, voids_event_id, reason,
                           override_reason, method, actor_id, counter, device_id, client_at, app_version)
  values (eid, pid, cp, act, q, na, ns, nk, np, nb, vid, nullif(p->>'reason', ''), nullif(p->>'overrideReason', ''), p->>'method',
          me.id, nullif(p->>'counter', ''), (p->>'deviceId')::uuid, cat, p->>'appVersion');
  return '{"status":"accepted"}'::jsonb;
end $$;

create or replace view party_state with (security_invoker = true) as
with live as (
  select e.* from scan_events e
  where e.action = 'pass'
    and not exists (select 1 from scan_events v where v.action = 'void' and v.voids_event_id = e.id)
),
st as (
  select party_id, checkpoint, sum(n_alumnus)::int a, sum(n_spouse)::int s, sum(n_kids)::int k, sum(n_parents)::int pa, sum(n_siblings)::int sb, min(client_at) first_at
  from live group by 1, 2
)
select p.id as party_id,
  p.party_size                                              as entitled,
  (coalesce(en.a + en.s + en.k + en.pa + en.sb, 0) > 0)             as entered,
  en.first_at                                               as entered_at,
  en.a + en.s + en.k + en.pa + en.sb                                as headcount,
  (p.possible_duplicate_of is not null)                     as possible_duplicate,
  coalesce(sc.a, 0) as security_alumnus, coalesce(sc.s, 0) as security_spouse, coalesce(sc.k, 0) as security_kids, coalesce(sc.pa, 0) as security_parents,
  coalesce(en.a, 0) as entry_alumnus,    coalesce(en.s, 0) as entry_spouse,    coalesce(en.k, 0) as entry_kids,    coalesce(en.pa, 0) as entry_parents,
  coalesce(dn.a, 0) as dinner_alumnus,   coalesce(dn.s, 0) as dinner_spouse,   coalesce(dn.k, 0) as dinner_kids,   coalesce(dn.pa, 0) as dinner_parents,
  coalesce(vf.a, 0) as verification_alumnus, coalesce(vf.s, 0) as verification_spouse, coalesce(vf.k, 0) as verification_kids, coalesce(vf.pa, 0) as verification_parents,
  coalesce(sc.sb, 0) as security_siblings, coalesce(en.sb, 0) as entry_siblings, coalesce(dn.sb, 0) as dinner_siblings, coalesce(vf.sb, 0) as verification_siblings
from parties p
left join st vf on vf.party_id = p.id and vf.checkpoint = 'verification'
left join st sc on sc.party_id = p.id and sc.checkpoint = 'security'
left join st en on en.party_id = p.id and en.checkpoint = 'entry'
left join st dn on dn.party_id = p.id and dn.checkpoint = 'dinner'
where p.deleted_at is null;

-- get_snapshot and audit_feed are long: add the one field to each in place (fails, and changes nothing, if the text is not as expected).
do $t$
declare def text;
begin
  def := pg_get_functiondef('get_snapshot(bigint, bigint, int)'::regprocedure);
  if def not like '%e.n_parents as parents%' or def like '%n_siblings%' then raise exception 'get_snapshot is not as expected'; end if;
  execute replace(def, 'e.n_parents as parents', 'e.n_parents as parents, e.n_siblings as siblings');

  def := pg_get_functiondef('audit_feed(int, bigint, text)'::regprocedure);
  if def not like '%''parents'', e.n_parents)%' or def like '%n_siblings%' then raise exception 'audit_feed is not as expected'; end if;
  execute replace(def, '''parents'', e.n_parents)', '''parents'', e.n_parents, ''siblings'', e.n_siblings)');
end $t$;
