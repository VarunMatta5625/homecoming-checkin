-- Attack batch 3: admin and staff RPCs with garbage, as an admin and as staff. Rows with outcome 'ok' under "probe" are listed for review.
create function _probe(who text, name text, sql text) returns void language plpgsql as $$
declare e text;
begin e := _try(sql); insert into _res(who, attack, outcome) values (who, name, case when e is null then 'ACCEPTED' else 'refused: ' || left(e, 80) end); end $$;
grant execute on function _probe(text,text,text) to authenticated;
do $t$
declare hub text := 'https://hub.test/auth/v1'; adm uuid; stf uuid; p1 uuid; p2 uuid;
begin
  select id into adm from auth.users where email='adm@x.test'; select id into stf from auth.users where email='stf@x.test';
  select id into p1 from parties where deleted_at is null order by lead_name limit 1;
  select id into p2 from parties where deleted_at is null order by lead_name desc limit 1;
  perform _as_token(adm,'adm@x.test',hub,true); perform whoami();
  -- user import garbage
  perform _probe('admin','import_users: not an array', $$select admin_import_users('{"a":1}'::jsonb)$$);
  perform _probe('admin','import_users: null', $$select admin_import_users(null)$$);
  perform _probe('admin','import_users: empty array', $$select admin_import_users('[]'::jsonb)$$);
  perform _probe('admin','import_users: element is a string', $$select admin_import_users('["x@y.co"]'::jsonb)$$);
  perform _probe('admin','import_users: element null', $$select admin_import_users('[null]'::jsonb)$$);
  perform _probe('admin','import_users: missing email', $$select admin_import_users('[{"name":"x"}]'::jsonb)$$);
  perform _probe('admin','import_users: bad email', $$select admin_import_users('[{"email":"not an email"}]'::jsonb)$$);
  perform _probe('admin','import_users: email with newline', $$select admin_import_users(jsonb_build_array(jsonb_build_object('email', E'a@b.co\nc@d.co')))$$);
  perform _probe('admin','import_users: role superuser', $$select admin_import_users('[{"email":"z1@y.co","role":"superuser"}]'::jsonb)$$);
  perform _probe('admin','import_users: role dev (privilege above admin)', $$select admin_import_users('[{"email":"z2@y.co","role":"dev"}]'::jsonb)$$);
  perform _probe('admin','import_users: role Admin caps', $$select admin_import_users('[{"email":"z3@y.co","role":"Admin"}]'::jsonb)$$);
  perform _probe('admin','import_users: 10k rows', $$select admin_import_users((select jsonb_agg(jsonb_build_object('email','bulk'||g||'@y.co')) from generate_series(1,10000) g))$$);
  perform _probe('admin','import_users: name 1MB', $$select admin_import_users(jsonb_build_array(jsonb_build_object('email','big@y.co','name',repeat('x',1000000))))$$);
  perform _probe('admin','import_users: demote self via import', $$select admin_import_users('[{"email":"adm@x.test","role":"volunteer"}]'::jsonb)$$);
  perform _probe('admin','import_users: touch the dev account', $$select admin_import_users('[{"email":"dev@x.test","role":"volunteer"}]'::jsonb)$$);
  perform _probe('admin','import_users: reactivate / duplicate email twice', $$select admin_import_users('[{"email":"dup@y.co"},{"email":"DUP@y.co"}]'::jsonb)$$);
  -- set_user
  perform _probe('admin','set_user: make a dev', $$select admin_set_user('z9@y.co','Z','dev',true)$$);
  perform _probe('admin','set_user: demote the dev', $$select admin_set_user('dev@x.test','D','volunteer',true)$$);
  perform _probe('admin','set_user: deactivate the dev', $$select admin_set_user('dev@x.test','D','dev',false)$$);
  perform _probe('admin','set_user: delete the dev', $$select admin_delete_user('dev@x.test')$$);
  perform _probe('admin','delete self', $$select admin_delete_user('adm@x.test')$$);
  perform _probe('admin','set_user: null email', $$select admin_set_user(null,'x','volunteer',true)$$);
  perform _probe('admin','set_user: empty email', $$select admin_set_user('','x','volunteer',true)$$);
  perform _probe('admin','set_user: email with spaces/case', $$select admin_set_user('  MiXed@Y.co ','x','volunteer',true)$$);
  perform _probe('admin','set_user: null role', $$select admin_set_user('n1@y.co','x',null,true)$$);
  -- party
  perform _probe('admin','raise_party: huge', format($$select admin_raise_party(%L, 2000000000, 2000000000, 'abc')$$, p1));
  perform _probe('admin','raise_party: int overflow add', format($$select admin_raise_party(%L, 2147483647, 1, 'abc')$$, p1));
  perform _probe('admin','raise_party: raise by 1 ok', format($$select admin_raise_party(%L, 1, 0, 'abc')$$, p1));
  perform _probe('admin','raise_party: null reason', format($$select admin_raise_party(%L, 1, 0, null)$$, p1));
  perform _probe('admin','raise_party: negative', format($$select admin_raise_party(%L, -1, 2, 'abc')$$, p1));
  perform _probe('admin','update_party: set children 11', format($$select update_party(%L, '{"children":11}', 'x')$$, p1));
  perform _probe('admin','update_party: children -1', format($$select update_party(%L, '{"children":-1}', 'x')$$, p1));
  perform _probe('admin','update_party: batch_year 1', format($$select update_party(%L, '{"batch_year":1}', 'x')$$, p1));
  perform _probe('admin','update_party: lead_name empty', format($$select update_party(%L, '{"lead_name":""}', 'x')$$, p1));
  perform _probe('admin','update_party: lead_name 1MB', format($$select update_party(%L, jsonb_build_object('lead_name', repeat('x',1000000)), 'x')$$, p1));
  perform _probe('admin','update_party: unknown keys are ignored (id, qr_token, deleted_at)', format($$select update_party(%L, '{"id":"00000000-0000-4000-8000-000000000000","qr_token":"hax","deleted_at":"2020-01-01","change_seq":1}', 'x')$$, p1));
  perform _probe('admin','update_party: entitled_override -1', format($$select update_party(%L, '{"entitled_override":-1}', 'x')$$, p1));
  perform _probe('admin','update_party: spouse bad enum', format($$select update_party(%L, '{"spouse":"maybe-not"}', 'x')$$, p1));
  perform _probe('admin','update_party: lower children below what already entered', format($$select update_party(%L, '{"children":0,"spouse":"no"}', 'x')$$, p1));
  perform _probe('admin','update_party: patch is a string', format($$select update_party(%L, '"x"'::jsonb, 'x')$$, p1));
  perform _probe('admin','update_party: patch null', format($$select update_party(%L, null, 'x')$$, p1));
  perform _probe('admin','update_party: reason whitespace', format($$select update_party(%L, '{"notes":"n"}', '   ')$$, p1));
  perform _probe('admin','resolve_review: unknown party', $$select resolve_review(gen_random_uuid(), 'note here')$$);
  -- counters
  perform _probe('admin','counter count -1', $$select admin_set_counter_count('gate', -1)$$);
  perform _probe('admin','counter count 0', $$select admin_set_counter_count('gate', 0)$$);
  perform _probe('admin','counter count 1000000', $$select admin_set_counter_count('gate', 1000000)$$);
  perform _probe('admin','counter count 26', $$select admin_set_counter_count('gate', 26)$$);
  perform _probe('admin','counter kind bad', $$select admin_set_counter_count('x', 3)$$);
  perform _probe('admin','counter kind null', $$select admin_set_counter_count(null, 3)$$);
  -- feeds and snapshot
  perform _probe('admin','audit_feed limit -1', $$select audit_feed(-1, null, null)$$);
  perform _probe('admin','audit_feed limit 1e9', $$select audit_feed(1000000000, null, null)$$);
  perform _probe('admin','audit_feed limit null', $$select audit_feed(null, null, null)$$);
  perform _probe('admin','get_snapshot limit -5', $$select get_snapshot(0, 0, -5)$$);
  perform _probe('admin','get_snapshot limit null', $$select get_snapshot(0, 0, null)$$);
  perform _probe('admin','get_snapshot huge limit', $$select get_snapshot(0, 0, 2000000000)$$);
  perform _probe('admin','get_snapshot negative cursors', $$select get_snapshot(-1, -1, 10)$$);
  perform _probe('admin','get_snapshot null cursors', $$select get_snapshot(null, null, 10)$$);
  -- heartbeat
  perform _probe('admin','heartbeat: huge strings', $$select device_heartbeat(gen_random_uuid(), repeat('x',1000000), 5, repeat('y',1000000), now())$$);
  perform _probe('admin','heartbeat: negative pending', $$select device_heartbeat(gen_random_uuid(), 'G', -5, '1', now())$$);
  perform _probe('admin','heartbeat: null device', $$select device_heartbeat(null, 'G', 1, '1', now())$$);
  perform _probe('admin','heartbeat: client time year 3000', $$select device_heartbeat(gen_random_uuid(), 'G', 1, '1', '3000-01-01')$$);
  -- guests import
  perform _probe('admin','import_guests: not an array', $$select admin_import_guests('f.csv','{"a":1}'::jsonb,false)$$);
  perform _probe('admin','import_guests: null rows', $$select admin_import_guests('f.csv',null,false)$$);
  perform _probe('admin','import_guests: empty', $$select admin_import_guests('f.csv','[]'::jsonb,false)$$);
  perform _probe('admin','import_guests: element not an object', $$select admin_import_guests('f.csv','["x"]'::jsonb,false)$$);
  perform _probe('admin','import_guests: missing fields', $$select admin_import_guests('f.csv','[{}]'::jsonb,false)$$);
  perform _probe('admin','import_guests: replace with empty list (wipes roster?)', $$select admin_import_guests('f.csv','[]'::jsonb,true)$$);
  perform _probe('admin','export passes', $$select admin_export_passes()$$);
  perform _probe('admin','get_party_contact unknown', $$select get_party_contact(gen_random_uuid())$$);
  perform _probe('admin','flush preview', $$select admin_flush_preview()$$);
  perform _probe('admin','clear audit log: no reason', $$select admin_clear_audit_log('')$$);
  perform _probe('admin','clear audit log: null', $$select admin_clear_audit_log(null)$$);
  perform _probe('admin','set_user: demote self', $$select admin_set_user('adm@x.test','Adm','volunteer',true)$$);
  perform _probe('admin','set_user: deactivate self (only admin besides dev)', $$select admin_set_user('adm@x.test','Adm','admin',false)$$);
  perform _back();
end $t$;
select who, attack, outcome from _res where who='admin' order by n;
