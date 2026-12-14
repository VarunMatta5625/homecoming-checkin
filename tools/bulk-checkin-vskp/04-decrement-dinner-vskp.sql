-- VSKP bulk check-in, step 4: DECREMENT dinner by 40 bulk parties.
-- Paste alone in the hub Supabase SQL editor, only after 02 has run and
-- 01-counts shows bulk_passes_already_live = 109 (14 entry + 95 dinner).
--
-- Voids (never deletes) 40 randomly picked live passes tagged by 02
-- (app_version='manual-bulk-20261212', checkpoint='dinner'). Real dinner scans
-- are untouched. Void rows carry reason='Bulk dinner decrement 2026-12-12'
-- and app_version='manual-bulk-20261212-dinner-decrement', so this step is
-- identifiable in Activity/Audit, and 03-undo still reverses everything left.
-- Refuses if fewer than 40 live bulk dinner passes exist, or if it has run before.

do $dec$
declare
  bulk_version    constant text := 'manual-bulk-20261212';
  dec_reason      constant text := 'Bulk dinner decrement 2026-12-12';
  dec_version     constant text := 'manual-bulk-20261212-dinner-decrement';
  want            constant int := 40;
  actor_id        uuid;
  batch_device    uuid := gen_random_uuid();
  available       int;
  picked_n        int := 0;
  picked_heads    int := 0;
  voided_n        int := 0;
begin
  perform pg_advisory_xact_lock(1);  -- vskp write lock

  if (select campus_code from vskp.event_settings) is distinct from 'VSKP' then
    raise exception 'bulk-decrement: campus_code is not VSKP, refusing';
  end if;

  if exists (select 1 from vskp.scan_events
             where app_version = dec_version) then
    raise exception 'bulk-decrement: decrement already applied (% exists), refusing to run twice', dec_version;
  end if;

  select id into actor_id
  from vskp.staff_users
  where active and role >= 'admin'
  order by (role = 'dev') desc, created_at
  limit 1;
  if actor_id is null then raise exception 'bulk-decrement: no active admin/dev in vskp.staff_users'; end if;

  select count(*)::int into available
  from vskp.scan_events e
  where e.action = 'pass' and e.checkpoint = 'dinner' and e.app_version = bulk_version
    and not exists (select 1 from vskp.scan_events v where v.action = 'void' and v.voids_event_id = e.id);
  if available < want then
    raise exception 'bulk-decrement: only % live bulk dinner passes, need % (has 02 run?)', available, want;
  end if;

  create temp table bulk_dec_picks (id uuid primary key, party_id uuid not null, qty int not null) on commit drop;

  insert into bulk_dec_picks (id, party_id, qty)
  select e.id, e.party_id, e.qty
  from vskp.scan_events e
  where e.action = 'pass' and e.checkpoint = 'dinner' and e.app_version = bulk_version
    and not exists (select 1 from vskp.scan_events v where v.action = 'void' and v.voids_event_id = e.id)
  order by random()
  limit want;

  select count(*)::int, coalesce(sum(qty), 0)::int into picked_n, picked_heads from bulk_dec_picks;

  with inserted as (
    insert into vskp.scan_events
      (id, party_id, checkpoint, action, qty, n_alumnus, n_spouse, n_kids, n_parents,
       voids_event_id, reason, override_reason, method, actor_id, counter, device_id, client_at, app_version)
    select gen_random_uuid(), pk.party_id, 'dinner', 'void', 0, 0, 0, 0, 0,
           pk.id, dec_reason, null, 'staff', actor_id, null, batch_device, now(), dec_version
    from bulk_dec_picks pk
    returning id
  )
  select count(*)::int into voided_n from inserted;

  if voided_n <> picked_n then
    raise exception 'bulk-decrement: voided % of % picked passes, rolling back', voided_n, picked_n;
  end if;

  insert into vskp.audit_log (actor_id, table_name, row_id, action, after, reason)
  values (actor_id, 'scan_events', 'bulk-20261212', 'bulk_dinner_decrement',
          jsonb_build_object('voidedDinnerParties', voided_n, 'dinnerHeadsRemoved', picked_heads,
                             'bulkDinnerLiveBefore', available, 'bulkDinnerLiveAfter', available - voided_n),
          dec_reason);

  raise notice 'bulk-decrement done: voided % bulk dinner passes (-% dinner heads); bulk dinner live % -> %',
    voided_n, picked_heads, available, available - voided_n;
end
$dec$;
