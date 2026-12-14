-- READ-ONLY. Run in the SQL editor of each campus project (VSKP, BLR, HYD). It changes nothing.
-- One row comes back. "done" columns say which migrations are already applied there.
select
  (select campus_code from event_settings)                                   as campus,
  (select is_live from event_settings)                                       as event_is_live,
  (select hub_issuer from event_settings)                                    as hub_issuer,
  exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'admin_set_counter_count')   as m14_done,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_settings' and column_name = 'hub_issuer') as m15_done,
  exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'admin_import_users')        as m16_done,
  (not has_table_privilege('authenticated', 'public.party_state', 'INSERT')
   and not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'admin_set_gate_count')
   and exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'push_batch' and prosrc like '%200%')) as m17_done,
  exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'whoami' and prosrc like '%app_metadata%')        as m18_done,
  exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'admin_import_guests' and prosrc like '%jsonb_typeof(p_rows) is distinct%') as m19_done,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_settings' and column_name = 'pass_prefix') as m20_done,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'scan_events' and column_name = 'n_parents') as m21_done,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'parties' and column_name = 'parents') as m22_done,
  position('Staff can only view Stats' in pg_get_functiondef('public.push_batch(jsonb)'::regprocedure)) > 0 as m23_done,
  position('add a spouse, kids' in pg_get_functiondef('public._push_event(public.staff_users, jsonb)'::regprocedure)) > 0 as m24_done,
  position('p_add_parents' in pg_get_functiondef('public.admin_raise_party(uuid, integer, integer, integer, text)'::regprocedure)) > 0 as m25_done,
  exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'party_details') as m26_done,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'sheet' and p.proname = 'copy') as m27_done,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_settings' and column_name = 'verification_step') as m29_done,
  exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'get_alumni') as m30_done,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'scan_events' and column_name = 'n_siblings') as m32_done,
  (select count(*) from staff_users where active)                            as active_staff,
  (select count(*) from parties)                                             as guests,
  (select count(*) from scan_events)                                         as scans;
