-- VSKP bulk check-in, step 1: READ-ONLY counts. Paste this alone in the hub
-- Supabase SQL editor first and send back the one result row.
-- Nothing is written. Schema is named explicitly (vskp), nothing in public/blr/hyd.

select
  (select campus_code from vskp.event_settings)   as campus_code,
  (select is_live from vskp.event_settings)       as is_live,
  (select security_step from vskp.event_settings) as security_step,
  (select event_date from vskp.event_settings)    as event_date,
  (select count(*) from vskp.parties p where p.deleted_at is null)                        as total_parties,
  coalesce(sum(ps.entry_alumnus), 0)::int                                                  as entry_alumni_now,
  coalesce(sum(ps.entry_spouse), 0)::int                                                   as entry_spouse_now,
  coalesce(sum(ps.entry_kids), 0)::int                                                     as entry_kids_now,
  coalesce(sum(ps.entry_parents), 0)::int                                                  as entry_parents_now,
  coalesce(sum(ps.entry_alumnus + ps.entry_spouse + ps.entry_kids + ps.entry_parents), 0)::int as entry_heads_now,
  count(*) filter (where ps.headcount > 0)::int                                            as parties_entered,
  count(*) filter (where coalesce(ps.headcount, 0) = 0)::int                               as parties_not_entered,
  greatest(0, 527 - coalesce(sum(ps.entry_alumnus), 0)::int)                               as parties_to_add_to_reach_527,
  coalesce(sum(ps.dinner_alumnus), 0)::int                                                 as dinner_alumni_now,
  coalesce(sum(ps.dinner_alumnus + ps.dinner_spouse + ps.dinner_kids + ps.dinner_parents), 0)::int as dinner_heads_now,
  count(*) filter (where ps.headcount > 0
                     and (ps.dinner_alumnus + ps.dinner_spouse + ps.dinner_kids + ps.dinner_parents) = 0)::int
                                                                                             as parties_entered_no_dinner,
  (select count(*) from vskp.staff_users s where s.active and s.role >= 'admin')           as active_admin_or_dev_staff,
  (select code from vskp.counters c where c.kind = 'gate'   and c.active order by c.code limit 1) as first_gate_counter,
  (select code from vskp.counters c where c.kind = 'dinner' and c.active order by c.code limit 1) as first_dinner_counter,
  (select count(*) from vskp.scan_events e
    where e.action = 'pass' and e.app_version = 'manual-bulk-20261212'
      and not exists (select 1 from vskp.scan_events v where v.action = 'void' and v.voids_event_id = e.id))
                                                                                             as bulk_passes_already_live,
  (select count(*) from vskp.scan_events e where e.checkpoint = 'entry'  and e.action = 'pass'
      and not exists (select 1 from vskp.scan_events v where v.action = 'void' and v.voids_event_id = e.id)
      and e.n_alumnus = 0 and (e.n_spouse + e.n_kids + e.n_parents) > 0)                    as entry_passes_without_alumnus,
  (select count(*) from vskp.scan_events e where e.checkpoint = 'dinner' and e.action = 'pass'
      and not exists (select 1 from vskp.scan_events v where v.action = 'void' and v.voids_event_id = e.id))
                                                                                             as live_dinner_passes
from vskp.party_state ps;
