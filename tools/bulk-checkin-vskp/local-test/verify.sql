select
  (select coalesce(sum(entry_alumnus),0)::int from vskp.party_state) as alumni,
  (select coalesce(sum(entry_alumnus+entry_spouse+entry_kids+entry_parents),0)::int from vskp.party_state) as entry_heads,
  (select count(*)::int from vskp.party_state where headcount > 0) as parties_entered,
  (select coalesce(sum(dinner_alumnus+dinner_spouse+dinner_kids+dinner_parents),0)::int from vskp.party_state) as dinner_heads,
  (select count(*)::int from vskp.scan_events e where e.action='pass' and e.checkpoint='dinner'
     and not exists (select 1 from vskp.scan_events v where v.action='void' and v.voids_event_id=e.id)) as live_dinner_passes,
  (select count(*)::int from vskp.scan_events e where e.action='pass' and e.app_version='manual-bulk-20261212'
     and not exists (select 1 from vskp.scan_events v where v.action='void' and v.voids_event_id=e.id)) as bulk_live,
  (select count(*)::int from vskp.scan_events e where e.action='pass' and e.app_version='manual-bulk-20261212' and e.checkpoint='entry'
     and not exists (select 1 from vskp.scan_events v where v.action='void' and v.voids_event_id=e.id)) as bulk_entry,
  (select count(*)::int from vskp.scan_events e where e.action='pass' and e.app_version='manual-bulk-20261212' and e.checkpoint='dinner'
     and not exists (select 1 from vskp.scan_events v where v.action='void' and v.voids_event_id=e.id)) as bulk_dinner,
  (select count(*)::int from vskp.party_state ps where ps.dinner_alumnus > ps.entry_alumnus
     or ps.dinner_spouse > ps.entry_spouse or ps.dinner_kids > ps.entry_kids or ps.dinner_parents > ps.entry_parents) as cap_breaks,
  (select count(*)::int from vskp.party_state ps where (ps.dinner_alumnus+ps.dinner_spouse+ps.dinner_kids+ps.dinner_parents) > 0
     and coalesce(ps.headcount,0) = 0) as dinner_without_entry,
  (select count(*)::int from vskp.scan_events e where e.action='pass' and e.app_version='manual-bulk-20261212'
     and e.client_at > now() + interval '1 minute') as bulk_future_times,
  (select count(*)::int from vskp.audit_log a where a.row_id='bulk-20261212') as bulk_audit_rows;
