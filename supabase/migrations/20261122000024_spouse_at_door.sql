-- Migration 24: a spouse can be added at the door.
--
-- Until now a spouse could only be checked in if the guest list had one. At a campus's first stage (Security where there is one,
-- otherwise Event check-in) one spouse may now be counted above the list, the same way kids and parents can:
--   - one spouse in all, for a volunteer, staff and an admin alike (the registered number, if that is higher);
--   - everyone but an admin gives a reason (3 letters at least), kept on the scan, as for kids and parents above the list.
-- Later stages are still capped by the stage before. A phone on the older version sends heads only and still cannot add a spouse.
-- Replaces one function only. Safe at any time. Apply it before the app that shows the spouse stepper to a guest with no spouse.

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
