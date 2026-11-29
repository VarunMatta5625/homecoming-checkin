
do $t$
declare pid uuid; pid2 uuid; vol uuid; dv uuid := gen_random_uuid(); r jsonb; ev uuid; hub text := 'https://hub.test/auth/v1';
begin
  select id into pid from parties where deleted_at is null and party_size >= 2 order by lead_name limit 1;
  select id into pid2 from parties where deleted_at is null order by lead_name desc limit 1;
  -- ============ ANON ============
  perform _back(); execute 'set local role anon';
  perform _att('anon','select staff_users','select * from staff_users');
  perform _att('anon','select audit_log','select * from audit_log');
  perform _att('anon','select parties','select * from parties');
  perform _att('anon','select party_contacts','select * from party_contacts');
  perform _att('anon','select scan_events','select * from scan_events');
  perform _att('anon','select party_state','select * from party_state');
  perform _att('anon','select event_settings','select * from event_settings');
  perform _att('anon','whoami','select whoami()');
  perform _att('anon','push_batch','select push_batch(''[]''::jsonb)');
  perform _att('anon','insert staff_users','insert into staff_users(email, role) values (''evil@x.test'',''admin'')');
  perform _att('anon','insert scan_events','insert into scan_events(id) values (gen_random_uuid())');
  perform _att('anon','truncate party_state view','truncate party_state');
  perform _back();
  -- ============ UNLISTED hub user ============
  perform _as_token(gen_random_uuid(), 'nobody@x.test', hub, true);
  perform _att('unlisted','whoami returns nothing', $$select 1 / (case when whoami() is null then 0 else 1 end)$$);   -- null => division by zero => "blocked"
  perform _att('unlisted','rows in parties via party_state', $$select 1 / (select count(*) from party_state)::int$$, true);
  perform _att('unlisted','get_snapshot','select get_snapshot(0,0,10)');
  perform _att('unlisted','push_batch','select push_batch(''[]''::jsonb)');
  perform _att('unlisted','get_settings','select get_settings()', false);
  perform _att('unlisted','select staff_users rows', $$select 1 / (select count(*) from staff_users)::int$$);
  perform _att('unlisted','select audit_log rows', $$select 1 / (select count(*) from audit_log)::int$$);
  perform _att('unlisted','select scan_events rows', $$select 1 / (select count(*) from scan_events)::int$$);
  perform _att('unlisted','select counters rows', $$select 1 / (select count(*) from counters)::int$$);
  perform _att('unlisted','select event_settings rows', $$select 1 / (select count(*) from event_settings)::int$$, false);
  perform _att('unlisted','admin_import_users','select admin_import_users(''[{"email":"a@b.co"}]''::jsonb)');
  perform _att('unlisted','admin_set_user','select admin_set_user(''evil@x.test'',''E'',''admin'',true)');
  perform _att('unlisted','self-insert staff', $$insert into staff_users(email, role, active) values ('nobody@x.test','admin',true)$$);
  perform _back();
  -- ============ VOLUNTEER ============
  perform _as_token((select id from auth.users where email='vol@x.test'), 'vol@x.test', hub, true);
  perform whoami();
  perform _att('volunteer','promote self: update staff_users', $$update staff_users set role='admin' where email='vol@x.test'$$);
  perform _att('volunteer','promote self: admin_set_user', $$select admin_set_user('vol@x.test','V','admin',true)$$);
  perform _att('volunteer','promote self: import users', $$select admin_import_users('[{"email":"vol@x.test","role":"admin"}]'::jsonb)$$);
  perform _att('volunteer','delete audit_log', $$delete from audit_log$$);
  perform _att('volunteer','update audit_log', $$update audit_log set actor_id = null$$);
  perform _att('volunteer','delete scan_events', $$delete from scan_events$$);
  perform _att('volunteer','insert scan_events direct', $$insert into scan_events(id, party_id, checkpoint, action, qty) values (gen_random_uuid(), '${}'::uuid, 'entry','pass',1)$$);
  perform _att('volunteer','update event_settings', $$update event_settings set security_step = true$$);
  perform _att('volunteer','update event_settings hub_issuer', $$update event_settings set hub_issuer = 'https://evil.test/auth/v1'$$);
  perform _att('volunteer','update parties', $$update parties set party_size = 99$$);
  perform _att('volunteer','insert counters', $$insert into counters(code,label,kind,active) values ('X','X','gate',true)$$);
  perform _att('volunteer','get_party_contact (personal data)', format('select get_party_contact(%L)', pid));
  perform _att('volunteer','admin_export_passes','select admin_export_passes()');
  perform _att('volunteer','admin_list_users','select admin_list_users()');
  perform _att('volunteer','audit_feed','select audit_feed()');
  perform _att('volunteer','admin_flush_checkins','select admin_flush_checkins(''x'', false)');
  perform _att('volunteer','admin_raise_party', format('select admin_raise_party(%L,1,1,%L)', pid, 'because'));
  perform _att('volunteer','admin_set_counter_count','select admin_set_counter_count(''gate'', 50)');
  perform _att('volunteer','admin_set_gate_count (old)','select admin_set_gate_count(50)');
  perform _att('volunteer','admin_clear_audit_log','select admin_clear_audit_log(''x'')');
  perform _att('volunteer','update_party','select update_party(null::uuid, ''{}''::jsonb, ''x'')');
  perform _att('volunteer','resolve_review', format('select resolve_review(%L, %L)', pid, 'n'));
  perform _att('volunteer','call internal _push_event', $$select _push_event(null, '{}'::jsonb)$$);
  perform _att('volunteer','call internal _require_role', $$select _require_role('admin')$$);
  perform _att('volunteer','admin_delete_user','select admin_delete_user(''adm@x.test'')');
  perform _att('volunteer','read staff_users rows beyond self', $$select 1 / greatest((select count(*) from staff_users where email <> 'vol@x.test')::int, 0)$$, true);
  perform _back();
end $t$;
select who, attack, outcome from _res where outcome like '!!%' or outcome = 'ok' order by n;
select count(*) as total_attacks, count(*) filter (where outcome like 'blocked%') as blocked from _res;
