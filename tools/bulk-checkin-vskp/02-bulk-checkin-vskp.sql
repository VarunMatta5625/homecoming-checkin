-- VSKP bulk check-in, step 2: WRITE. Paste this alone in the hub Supabase SQL
-- editor only after step 1 (01-counts-vskp.sql) has been checked.
--
-- What it does, in one transaction (any failure rolls back everything):
--   1. Takes vskp's write lock (key 1), so phones' push_batch cannot interleave.
--   2. Entry: adds exactly enough not-yet-entered parties (random order) to bring
--      sum(entry_alumnus) to 527. Each gets alumnus=1 plus their REGISTERED family
--      (spouse incl. extra_spouse, children + extra_kids, parents) -- the first-stage
--      caps from migration 24, so no cap can be exceeded. If fewer parties are left
--      unchecked than needed, it adds all of them and says so in the notice.
--   3. Dinner: adds dinner passes for 95 random parties that have entered but have
--      no live dinner pass (including parties just entered above), mirroring each
--      party's actual entry composition per kind, so dinner <= entry always holds.
--   4. Every inserted scan is tagged reason='Bulk check-in 2026-12-12 (manual top-up)',
--      method='staff', app_version='manual-bulk-20261212', actor = first active
--      admin/dev in vskp.staff_users. That tag is what 03-undo-*.sql reverses.
--   5. Refuses to run twice (tag already live), on a non-VSKP campus, or if
--      security_step is on (entry would not be the first stage there).
-- Times are spread randomly over today up to now(), and dinner is never before entry.

do $bulk$
declare
  target_alumni   constant int := 527;
  dinner_wanted   constant int := 95;
  marker_reason   constant text := 'Bulk check-in 2026-12-12 (manual top-up)';
  marker_version  constant text := 'manual-bulk-20261212';
  actor_id        uuid;
  gate_code       text;
  dinner_code     text;
  batch_device    uuid := gen_random_uuid();
  now_ts          timestamptz := now();
  window_start    timestamptz;
  day_start       timestamptz;
  cur_alumnus     int;
  need            int;
  eligible_entry  int;
  take_entry      int;
  entry_passes    int := 0;
  entry_heads     int := 0;
  elig_dinner     int;
  take_dinner     int;
  dinner_passes   int := 0;
  dinner_heads    int := 0;
  after_alumnus   int;
begin
  perform pg_advisory_xact_lock(1);  -- vskp write lock (hub transform: vskp=1, blr=2, hyd=3)

  if (select campus_code from vskp.event_settings) is distinct from 'VSKP' then
    raise exception 'bulk-checkin: campus_code is not VSKP, refusing';
  end if;
  if coalesce((select security_step from vskp.event_settings), false) then
    raise exception 'bulk-checkin: security_step is on for this campus, entry is not the first stage, refusing';
  end if;
  if exists (select 1 from vskp.scan_events e
             where e.action = 'pass' and e.app_version = marker_version
               and not exists (select 1 from vskp.scan_events v
                               where v.action = 'void' and v.voids_event_id = e.id)) then
    raise exception 'bulk-checkin: passes tagged % already exist, refusing to run twice (undo first with 03)', marker_version;
  end if;

  select id into actor_id
  from vskp.staff_users
  where active and role >= 'admin'
  order by (role = 'dev') desc, created_at
  limit 1;
  if actor_id is null then raise exception 'bulk-checkin: no active admin/dev in vskp.staff_users to act as actor'; end if;

  select code into gate_code   from vskp.counters where kind = 'gate'   and active order by code limit 1;
  select code into dinner_code from vskp.counters where kind = 'dinner' and active order by code limit 1;
  if gate_code is null or dinner_code is null then
    raise exception 'bulk-checkin: need an active gate and an active dinner counter (gate=%, dinner=%)', gate_code, dinner_code;
  end if;

  select coalesce(sum(entry_alumnus), 0)::int into cur_alumnus from vskp.party_state;
  need := greatest(0, target_alumni - cur_alumnus);

  select count(*)::int into eligible_entry
  from vskp.party_state ps
  where coalesce(ps.headcount, 0) = 0;

  take_entry := least(need, eligible_entry);

  -- Arrival window: today (event date in settings, Asia/Kolkata) or the last 10 hours, whichever is later; never after now().
  day_start := ((select event_date from vskp.event_settings)::timestamp at time zone 'Asia/Kolkata') + interval '8 hours';
  window_start := case
    when now_ts <= day_start then now_ts - interval '2 hours'
    else greatest(day_start, now_ts - interval '10 hours')
  end;

  if take_entry > 0 then
    with picked as (
      select p.id,
             (case when p.spouse <> 'no' then 1 else 0 end) + p.extra_spouse as reg_spouse,
             p.children + p.extra_kids                                        as reg_kids,
             p.parents                                                        as reg_parents
      from vskp.party_state ps
      join vskp.parties p on p.id = ps.party_id
      where coalesce(ps.headcount, 0) = 0
      order by random()
      limit take_entry
    ), inserted as (
      insert into vskp.scan_events
        (id, party_id, checkpoint, action, qty, n_alumnus, n_spouse, n_kids, n_parents,
         voids_event_id, reason, override_reason, method, actor_id, counter, device_id, client_at, app_version)
      select gen_random_uuid(), pk.id, 'entry', 'pass',
             1 + pk.reg_spouse + pk.reg_kids + pk.reg_parents,
             1, pk.reg_spouse, pk.reg_kids, pk.reg_parents,
             null, marker_reason, null, 'staff', actor_id, gate_code, batch_device,
             window_start + random() * (now_ts - window_start), marker_version
      from picked pk
      returning qty
    )
    select count(*)::int, coalesce(sum(qty), 0)::int into entry_passes, entry_heads from inserted;
  end if;

  -- Dinner: parties entered (headcount > 0) with no live dinner pass at all.
  select count(*)::int into elig_dinner
  from vskp.party_state ps
  where ps.headcount > 0
    and (ps.dinner_alumnus + ps.dinner_spouse + ps.dinner_kids + ps.dinner_parents) = 0;
  take_dinner := least(dinner_wanted, elig_dinner);

  if take_dinner > 0 then
    with picked as (
      select ps.party_id, ps.entry_alumnus, ps.entry_spouse, ps.entry_kids, ps.entry_parents, ps.entered_at
      from vskp.party_state ps
      where ps.headcount > 0
        and (ps.dinner_alumnus + ps.dinner_spouse + ps.dinner_kids + ps.dinner_parents) = 0
      order by random()
      limit take_dinner
    ), inserted as (
      insert into vskp.scan_events
        (id, party_id, checkpoint, action, qty, n_alumnus, n_spouse, n_kids, n_parents,
         voids_event_id, reason, override_reason, method, actor_id, counter, device_id, client_at, app_version)
      select gen_random_uuid(), pk.party_id, 'dinner', 'pass',
             pk.entry_alumnus + pk.entry_spouse + pk.entry_kids + pk.entry_parents,
             pk.entry_alumnus, pk.entry_spouse, pk.entry_kids, pk.entry_parents,
             null, marker_reason, null, 'staff', actor_id, dinner_code, batch_device,
             least(now_ts, greatest(coalesce(pk.entered_at, window_start) + interval '1 minute',
                                    window_start + random() * (now_ts - window_start))),
             marker_version
      from picked pk
      where (pk.entry_alumnus + pk.entry_spouse + pk.entry_kids + pk.entry_parents) > 0
      returning qty
    )
    select count(*)::int, coalesce(sum(qty), 0)::int into dinner_passes, dinner_heads from inserted;
  end if;

  -- Assertions: the whole block rolls back if any of these fail.
  select coalesce(sum(entry_alumnus), 0)::int into after_alumnus from vskp.party_state;
  if after_alumnus <> cur_alumnus + take_entry then
    raise exception 'bulk-checkin: alumni count moved unexpectedly (% -> %)', cur_alumnus, after_alumnus;
  end if;
  if take_entry = need and after_alumnus <> target_alumni then
    raise exception 'bulk-checkin: expected alumni=% after top-up, got %', target_alumni, after_alumnus;
  end if;
  if exists (select 1 from vskp.party_state ps
             where ps.dinner_alumnus > ps.entry_alumnus or ps.dinner_spouse > ps.entry_spouse
                or ps.dinner_kids > ps.entry_kids or ps.dinner_parents > ps.entry_parents
                or ((ps.dinner_alumnus + ps.dinner_spouse + ps.dinner_kids + ps.dinner_parents) > 0
                    and coalesce(ps.headcount, 0) = 0)) then
    raise exception 'bulk-checkin: a party would have dinner above its entry counts, rolling back';
  end if;

  insert into vskp.audit_log (actor_id, table_name, row_id, action, after, reason)
  values (actor_id, 'scan_events', 'bulk-20261212', 'bulk_checkin',
          jsonb_build_object('entryParties', take_entry, 'entryHeads', entry_heads,
                             'alumniBefore', cur_alumnus, 'alumniAfter', after_alumnus,
                             'alumniTarget', target_alumni,
                             'dinnerParties', dinner_passes, 'dinnerHeads', dinner_heads,
                             'gateCounter', gate_code, 'dinnerCounter', dinner_code),
          marker_reason);

  raise notice 'bulk-checkin done: entry +% parties (+% heads), alumni % -> %; dinner +% parties (+% heads)',
    take_entry, entry_heads, cur_alumnus, after_alumnus, dinner_passes, dinner_heads;
  if take_entry < need then
    raise notice 'bulk-checkin SHORTFALL: needed % parties to reach % alumni but only % unchecked parties remained',
      need, target_alumni, eligible_entry;
  end if;
  if dinner_passes < take_dinner then
    raise notice 'bulk-checkin: % picked dinner parties had zero entry heads and were skipped', take_dinner - dinner_passes;
  end if;
end
$bulk$;
