-- VSKP bulk check-in, step 3: UNDO. Paste alone in the hub SQL editor to reverse
-- 02-bulk-checkin-vskp.sql. It voids (never deletes) every live pass tagged
-- app_version='manual-bulk-20261212': dinners first, then entries -- one transaction.
-- It refuses if a bulk-entered party has since gained a REAL (non-bulk) dinner pass,
-- because voiding its entry would leave dinner without entry; review those by hand first.
-- Run 01-counts-vskp.sql afterwards: bulk_passes_already_live should be 0 and the
-- alumni/dinner counts back to their pre-bulk values (plus any real scans since).

do $undo$
declare
  marker_version constant text := 'manual-bulk-20261212';
  undo_reason    constant text := 'Undo bulk check-in 2026-12-12';
  actor_id       uuid;
  batch_device   uuid := gen_random_uuid();
  n_dinner       int := 0;
  n_entry        int := 0;
  conflicted     int := 0;
begin
  perform pg_advisory_xact_lock(1);  -- vskp write lock

  if (select campus_code from vskp.event_settings) is distinct from 'VSKP' then
    raise exception 'bulk-undo: campus_code is not VSKP, refusing';
  end if;

  select id into actor_id
  from vskp.staff_users
  where active and role >= 'admin'
  order by (role = 'dev') desc, created_at
  limit 1;
  if actor_id is null then raise exception 'bulk-undo: no active admin/dev in vskp.staff_users'; end if;

  select count(distinct e.party_id)::int into conflicted
  from vskp.scan_events e
  where e.action = 'pass' and e.app_version = marker_version and e.checkpoint = 'entry'
    and not exists (select 1 from vskp.scan_events v where v.action = 'void' and v.voids_event_id = e.id)
    and exists (select 1 from vskp.scan_events d
                where d.party_id = e.party_id and d.action = 'pass' and d.checkpoint = 'dinner'
                  and coalesce(d.app_version, '') <> marker_version
                  and not exists (select 1 from vskp.scan_events v2
                                  where v2.action = 'void' and v2.voids_event_id = d.id));
  if conflicted > 0 then
    raise exception 'bulk-undo: % bulk-entered parties now have a real dinner pass; void those dinners by hand first', conflicted;
  end if;

  with targets as (
    select e.id, e.party_id, e.checkpoint
    from vskp.scan_events e
    where e.action = 'pass' and e.app_version = marker_version and e.checkpoint = 'dinner'
      and not exists (select 1 from vskp.scan_events v where v.action = 'void' and v.voids_event_id = e.id)
  ), inserted as (
    insert into vskp.scan_events
      (id, party_id, checkpoint, action, qty, n_alumnus, n_spouse, n_kids, n_parents,
       voids_event_id, reason, override_reason, method, actor_id, counter, device_id, client_at, app_version)
    select gen_random_uuid(), t.party_id, t.checkpoint, 'void', 0, 0, 0, 0, 0,
           t.id, undo_reason, null, 'staff', actor_id, null, batch_device, now(), marker_version || '-undo'
    from targets t
    returning id
  )
  select count(*)::int into n_dinner from inserted;

  with targets as (
    select e.id, e.party_id, e.checkpoint
    from vskp.scan_events e
    where e.action = 'pass' and e.app_version = marker_version and e.checkpoint = 'entry'
      and not exists (select 1 from vskp.scan_events v where v.action = 'void' and v.voids_event_id = e.id)
  ), inserted as (
    insert into vskp.scan_events
      (id, party_id, checkpoint, action, qty, n_alumnus, n_spouse, n_kids, n_parents,
       voids_event_id, reason, override_reason, method, actor_id, counter, device_id, client_at, app_version)
    select gen_random_uuid(), t.party_id, t.checkpoint, 'void', 0, 0, 0, 0, 0,
           t.id, undo_reason, null, 'staff', actor_id, null, batch_device, now(), marker_version || '-undo'
    from targets t
    returning id
  )
  select count(*)::int into n_entry from inserted;

  if n_dinner + n_entry > 0 then
    insert into vskp.audit_log (actor_id, table_name, row_id, action, after, reason)
    values (actor_id, 'scan_events', 'bulk-20261212', 'bulk_checkin_undo',
            jsonb_build_object('voidedDinner', n_dinner, 'voidedEntry', n_entry),
            undo_reason);
  end if;

  raise notice 'bulk-undo done: voided % dinner and % entry bulk passes', n_dinner, n_entry;
end
$undo$;
