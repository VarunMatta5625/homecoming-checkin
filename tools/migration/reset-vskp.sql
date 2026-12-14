-- Reset test activity for Visakhapatnam only, on the shared hub project. Run in the hub's SQL editor.
-- Deletes every scan, review resolution, on-spot guest and device status row in schema vskp.
-- Booked guests stay: remove them afterwards with the app's Import screen, "Replace the list".
-- Refuses once vskp is live. Does not touch blr, hyd, staff, counters, settings or the alumni directory.
do $$ begin
  if (select is_live from vskp.event_settings) then raise exception 'VSKP is live: refusing to reset'; end if;
  alter table vskp.scan_events disable trigger scan_events_no_update;
  delete from vskp.scan_events;
  alter table vskp.scan_events enable trigger scan_events_no_update;
  delete from vskp.review_resolutions;
  update vskp.parties set possible_duplicate_of = null
    where possible_duplicate_of in (select id from vskp.parties where source = 'onspot');
  delete from vskp.party_contacts where party_id in (select id from vskp.parties where source = 'onspot');
  delete from vskp.parties where source = 'onspot';
  delete from vskp.device_status;
end $$;

select (select count(*) from vskp.scan_events) as scans,
       (select count(*) from vskp.parties where source = 'onspot') as onspot,
       (select count(*) from vskp.parties where deleted_at is null) as guests_still_listed;
