-- One sample admin per campus and one person listed only at Bengaluru, from the local stand-in. Output holds real
-- email addresses: it stays in a shell variable and is never written to disk.
select json_build_object(
  'vskp', json_build_object(
    'admin', (select json_build_object('sub', coalesce(auth_user_id, gen_random_uuid()), 'email', email) from vskp.staff_users where active and role in ('dev','admin') order by auth_user_id is null, role desc limit 1),
    'issuer', (select hub_issuer from vskp.event_settings),
    'parties', (select count(*) from vskp.parties), 'scans', (select count(*) from vskp.scan_events), 'staff', (select count(*) from vskp.staff_users), 'counters', (select count(*) from vskp.counters),
    'free', (select p.id from vskp.parties p where p.deleted_at is null and not exists (select 1 from vskp.scan_events e where e.party_id = p.id) order by p.id limit 1)),
  'blr', json_build_object(
    'admin', (select json_build_object('sub', coalesce(auth_user_id, gen_random_uuid()), 'email', email) from blr.staff_users where active and role in ('dev','admin') order by auth_user_id is null, role desc limit 1),
    'issuer', (select hub_issuer from blr.event_settings),
    'parties', (select count(*) from blr.parties), 'scans', (select count(*) from blr.scan_events), 'staff', (select count(*) from blr.staff_users), 'counters', (select count(*) from blr.counters),
    'free', (select p.id from blr.parties p where p.deleted_at is null and not exists (select 1 from blr.scan_events e where e.party_id = p.id) order by p.id limit 1)),
  'hyd', json_build_object(
    'admin', (select json_build_object('sub', coalesce(auth_user_id, gen_random_uuid()), 'email', email) from hyd.staff_users where active and role in ('dev','admin') order by auth_user_id is null, role desc limit 1),
    'issuer', (select hub_issuer from hyd.event_settings),
    'parties', (select count(*) from hyd.parties), 'scans', (select count(*) from hyd.scan_events), 'staff', (select count(*) from hyd.staff_users), 'counters', (select count(*) from hyd.counters),
    'free', (select p.id from hyd.parties p where p.deleted_at is null and not exists (select 1 from hyd.scan_events e where e.party_id = p.id) order by p.id limit 1)),
  'onlyBlr', (select json_build_object('sub', coalesce(auth_user_id, gen_random_uuid()), 'email', email) from blr.staff_users b
    where active and not exists (select 1 from vskp.staff_users v where v.email = b.email) and not exists (select 1 from hyd.staff_users h where h.email = b.email) limit 1));
