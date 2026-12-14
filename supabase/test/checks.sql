-- Acceptance checks from the build spec, run as real roles against the migrations.
update event_settings set hub_issuer = 'https://hub.test/auth/v1';
-- Signs in as a hub user: the token carries the hub's issuer, the email, and whether the email is verified.
create function _as_token(p_sub uuid, p_email text, p_iss text, p_verified boolean, p_provider text default 'google') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_sub::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_sub, 'iss', p_iss, 'email', p_email,
    'app_metadata', case when p_provider is null then '{}'::jsonb else jsonb_build_object('provider', p_provider, 'providers', jsonb_build_array(p_provider)) end,
    'user_metadata', jsonb_build_object('email_verified', p_verified))::text, true);
  execute 'set local role authenticated';
end $$;
create function _as(who text) returns void language plpgsql as $$
begin
  perform _as_token((select id from auth.users where email = who), who, 'https://hub.test/auth/v1',
                    (select email_confirmed_at is not null from auth.users where email = who));
end $$;
create function _back() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claim.sub', '', true); perform set_config('request.jwt.claims', '', true); end $$;
-- Runs sql; returns the error text, or null when it succeeded.
create function _try(sql text) returns text language plpgsql as $$
begin execute sql; return null; exception when others then return sqlerrm; end $$;
create function _ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', msg; end if;
  raise notice 'PASS: %', msg;
end $$;
create function _ev(pid uuid, cp text, qty int, who uuid, dev uuid, ago_s int default 0, extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('id', gen_random_uuid(), 'type', 'event', 'payload', jsonb_build_object(
    'id', gen_random_uuid(), 'partyId', pid, 'checkpoint', cp, 'action', 'pass', 'qty', qty, 'method', 'qr',
    'counter', case cp when 'security' then 'SEC-1' when 'entry' then 'GATE-1' else 'DINNER-1' end, 'deviceId', dev,
    'clientAt', ((extract(epoch from now()) - ago_s) * 1000)::bigint) || extra) $$;

-- Same, with who came spelled out: alumnus (0/1), spouse, kids.
create function _evc(pid uuid, cp text, a int, s int, k int, who uuid, dev uuid, ago_s int default 0, extra jsonb default '{}') returns jsonb language sql as $$
  select _ev(pid, cp, a + s + k, who, dev, ago_s, jsonb_build_object('alumnus', a, 'spouse', s, 'kids', k) || extra) $$;

grant execute on function _as(text), _back(), _try(text), _ok(boolean, text), _ev(uuid, text, int, uuid, uuid, int, jsonb),
  _evc(uuid, text, int, int, int, uuid, uuid, int, jsonb) to authenticated;

do $t$
declare
  pa uuid; pb uuid; pc uuid; d1 uuid := gen_random_uuid(); d2 uuid := gen_random_uuid();
  it jsonb; r jsonb; ent int; n int; v1 uuid; err text; ev jsonb; ev3 jsonb; evid text;
begin
  insert into auth.users (email, email_confirmed_at) values
    ('admin@homecoming.test', now()), ('staff@homecoming.test', now()), ('volunteer1@homecoming.test', now()),
    ('volunteer2@homecoming.test', now()), ('inactive@homecoming.test', now()), ('unlisted@homecoming.test', now());
  select id into pa from parties order by lead_name, id limit 1 offset 0;
  select id into pb from parties order by lead_name, id limit 1 offset 1;
  select id into pc from parties order by lead_name, id limit 1 offset 2;
  update parties set spouse = 'yes', children = 3 where id in (pa, pb, pc);   -- room for every test below

  -- Unlisted account: nothing at all
  perform _as('unlisted@homecoming.test');
  perform _ok(whoami() is null, 'unlisted account: whoami returns null (Not authorised)');
  perform _ok((select count(*) from parties) = 0, 'unlisted account: sees no parties');
  perform _ok(_try('select get_snapshot()') is not null, 'unlisted account: get_snapshot refused');
  perform _ok(_try('select push_batch(''[]''::jsonb)') is not null, 'unlisted account: push_batch refused');
  perform _back();

  perform _as('inactive@homecoming.test');
  perform _ok((whoami()->>'active')::boolean = false, 'inactive account: whoami says inactive');
  perform _ok((select count(*) from parties) = 0, 'inactive account: sees no parties');
  perform _back();

  -- Link accounts by verified email
  perform _as('admin@homecoming.test');     perform _ok(whoami()->>'role' = 'admin', 'admin links and gets role admin'); perform _back();
  perform _as('staff@homecoming.test');     perform _ok(whoami()->>'role' = 'staff', 'staff links and gets role staff'); perform _back();
  perform _as('volunteer1@homecoming.test'); perform _ok(whoami()->>'role' = 'volunteer', 'volunteer 1 links'); perform _back();
  perform _as('volunteer2@homecoming.test'); perform _ok(whoami()->>'role' = 'volunteer', 'volunteer 2 links'); perform _back();

  -- Volunteer cannot reach staff/admin things
  perform _as('volunteer1@homecoming.test');
  perform _ok((select count(*) from parties) = 120, 'volunteer reads the roster');
  perform _ok(_try('select count(*) from party_contacts') like 'permission denied%', 'volunteer cannot read party_contacts');
  perform _ok(_try('select notes from parties') like 'permission denied%', 'volunteer cannot read parties.notes');
  perform _ok(_try('select get_party_contact(''' || pa || ''')') is not null, 'volunteer cannot call get_party_contact');
  perform _ok(_try('select resolve_review(''' || pa || ''', ''x'')') is not null, 'volunteer cannot resolve a review');
  perform _ok(_try('select admin_set_user(''a@b.co'', ''A'', ''admin'', true)') is not null, 'volunteer cannot call admin_set_user');
  perform _ok(_try('select audit_feed()') is not null, 'volunteer cannot read the audit feed');
  perform _ok((select count(*) from staff_users) = 1, 'volunteer sees only their own staff_users row');
  perform _ok(_try('insert into parties (id, pass_code, qr_token, lead_name, batch_year) values (gen_random_uuid(), ''X'', ''X'', ''X'', 2000)') is not null, 'no direct insert into parties');
  perform _ok(_try('delete from scan_events') is not null, 'no direct delete on scan_events');
  perform _ok(not (get_snapshot()::text like '%+91%' or get_snapshot()::text like '%@%' or get_snapshot()::text like '%90000%'), 'snapshot has no mobile numbers or emails');
  perform _back();

  -- push_batch: accepted, then replay creates no duplicates
  perform _as('volunteer1@homecoming.test');
  it := jsonb_build_array(_evc(pa, 'entry', 1, 1, 0, null, d1), _evc(pa, 'entry', 0, 0, 1, null, d1));
  r := push_batch(it);
  perform _ok(r->0->>'status' = 'accepted' and r->1->>'status' = 'accepted', 'push_batch accepts new items');
  r := push_batch(it);
  perform _ok(r->0->>'status' = 'duplicate' and r->1->>'status' = 'duplicate', 'replaying the same batch returns duplicate');
  perform _back();
  perform _ok((select count(*) from scan_events where party_id = pa) = 2, 'replay created no duplicate events');

  -- Two devices check in the same party: the parts add up, and the same person cannot be counted twice
  perform _as('volunteer1@homecoming.test'); perform push_batch(jsonb_build_array(_evc(pb, 'entry', 1, 0, 0, null, d1))); perform _back();
  perform _as('volunteer2@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(pb, 'entry', 1, 0, 0, null, d2)));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like '%alumnus is already counted%', 'the alumnus cannot be checked in twice');
  r := push_batch(jsonb_build_array(_evc(pb, 'entry', 0, 1, 2, null, d2)));
  perform _ok(r->0->>'status' = 'accepted', 'the rest of the party can come in later, from another phone');
  perform _back();
  perform _ok((select entered and headcount = 4 and entry_alumnus = 1 and entry_spouse = 1 and entry_kids = 2 from party_state where party_id = pb), 'parts add up per kind and the party counts as checked in');

  -- Dinner is a check-in into the dinner arena, behind the event check-in
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(pc, 'dinner', 1, 0, 0, null, d1)));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like '%not been through Event check-in%', 'dinner is refused before the event check-in');
  perform _back();
  perform _ok((select not entered and dinner_alumnus = 0 from party_state where party_id = pc), 'a refused dinner scan counts for nobody');

  -- Undo rules
  perform _as('volunteer1@homecoming.test');
  ev := _ev(pc, 'entry', 1, null, d1);
  perform push_batch(jsonb_build_array(ev));
  evid := ev->'payload'->>'id';
  perform _back();
  perform _as('volunteer2@homecoming.test');
  r := push_batch(jsonb_build_array(_ev(pc, 'entry', 0, null, d2, 0, jsonb_build_object('action','void','voidsEventId', evid, 'reason', 'Wrong guest'))));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like '%own scans%', 'volunteer cannot undo someone else''s scan');
  perform _back();
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_ev(pc, 'entry', 0, null, d1, 0, jsonb_build_object('action','void','voidsEventId', evid, 'reason', 'Tapped by mistake'))));
  perform _ok(r->0->>'status' = 'accepted', 'volunteer can undo their own scan in time');
  r := push_batch(jsonb_build_array(_ev(pc, 'entry', 0, null, d1, 0, jsonb_build_object('action','void','voidsEventId', evid, 'reason', 'again'))));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like '%Already undone%', 'cannot undo the same scan twice');
  ev := _ev(pc, 'entry', 1, null, d1, 300);
  perform push_batch(jsonb_build_array(ev));
  r := push_batch(jsonb_build_array(_ev(pc, 'entry', 0, null, d1, 0, jsonb_build_object('action','void','voidsEventId', ev->'payload'->>'id', 'reason', 'late'))));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like '%window%', 'volunteer cannot undo after 120 seconds');
  r := push_batch(jsonb_build_array(_ev(pc, 'entry', 0, null, d1, 0, jsonb_build_object('action','void','voidsEventId', ev->'payload'->>'id', 'reason', 'x', 'method', 'staff'))));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like '%Staff only%', 'volunteer cannot send a staff-method event');
  perform _back();
  perform _as('admin@homecoming.test');
  r := push_batch(jsonb_build_array(_ev(pc, 'entry', 0, null, d1, 0, jsonb_build_object('action','void','voidsEventId', ev->'payload'->>'id', 'reason', 'Guest left', 'method', 'staff'))));
  perform _ok(r->0->>'status' = 'accepted', 'an admin can undo any scan, any time');
  perform _ok(_try('select mobile from party_contacts') like 'permission denied%', 'staff cannot read party_contacts directly (only through the audited function)');
  perform _ok(_try('select notes from parties') like 'permission denied%', 'staff cannot read parties.notes directly');
  perform _back();

  -- A void must target a plain scan of the same guest
  perform _as('volunteer1@homecoming.test');
  ev := _evc(pa, 'entry', 0, 0, 1, null, d1);
  perform push_batch(jsonb_build_array(ev));
  r := push_batch(jsonb_build_array(_ev(pb, 'entry', 0, null, d1, 0, jsonb_build_object('action','void','voidsEventId', ev->'payload'->>'id', 'reason', 'wrong guest'))));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like '%another guest%', 'a void cannot point at another guest''s scan');
  ev3 := _ev(pa, 'entry', 0, null, d1, 0, jsonb_build_object('action','void','voidsEventId', ev->'payload'->>'id', 'reason', 'oops'));
  perform push_batch(jsonb_build_array(ev3));
  r := push_batch(jsonb_build_array(_ev(pa, 'entry', 0, null, d1, 0, jsonb_build_object('action','void','voidsEventId', ev3->'payload'->>'id', 'reason', 'undo the undo'))));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like '%Nothing to undo%', 'a void cannot point at another void');
  perform _back();

  -- On-spot registration + duplicate mobile
  perform _as('volunteer1@homecoming.test');
  v1 := gen_random_uuid();
  r := push_batch(jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type', 'party', 'payload', jsonb_build_object(
    'party', jsonb_build_object('id', v1, 'passCode', 'GH26-ZZZZ1', 'qrToken', 'tok-zzzz1', 'leadName', 'On Spot Guest', 'batchYear', 2010,
                                'school', 'School of Science', 'department', 'Physics', 'course', 'M.Sc', 'spouse', 'yes', 'children', 1, 'parking', 'none'),
    'contact', jsonb_build_object('mobile', '90000 00001', 'email', null)))));
  perform _ok(r->0->>'status' = 'accepted', 'on-spot party accepted');
  perform _back();
  perform _ok((select possible_duplicate_of from parties where id = v1) is not null, 'same mobile flags possible_duplicate_of');
  perform _ok((select mobile from party_contacts where party_id = v1) = '+919000000001', 'mobile normalised to +91 and stored only in party_contacts');
  perform _ok((select mobile_last4 from parties where id = v1) = '0001', 'roster keeps only the last 4 digits');

  -- Staff powers and audit
  perform _as('admin@homecoming.test');
  perform _ok(get_party_contact(pa)->>'mobile' like '+91%', 'an admin can read a contact');
  perform update_party(pa, '{"notes": "Corrected note"}', 'Guest corrected headcount');
  perform _ok(_try('select update_party(''' || pa || ''', ''{"children": 5}'', ''Guest corrected headcount'')') like '%only be raised by an admin%', 'staff cannot raise the registered party through update_party');
  perform _ok(_try('select update_party(''' || pa || ''', ''{"spouse": "yes"}'', ''x'')') like '%only be raised by an admin%', 'staff cannot change the spouse through update_party');
  perform _ok(_try('select update_party(''' || pa || ''', ''{}'', '''')') is not null, 'update_party needs a reason');
  perform _back();
  perform _ok((select count(*) from audit_log where action = 'read' and table_name = 'party_contacts') = 1, 'contact read is audited');
  perform _ok((select reason from audit_log where table_name = 'parties' and action = 'update' order by id desc limit 1) = 'Guest corrected headcount', 'party edit is audited with its reason');

  -- Admin and the last-admin guard
  perform _as('admin@homecoming.test');
  perform admin_set_user('new.volunteer@homecoming.test', 'New V', 'volunteer', true);
  perform _ok((select count(*) from jsonb_array_elements(admin_list_users())) = 6, 'admin adds a user and lists them');
  perform _ok(jsonb_array_length(audit_feed(50)->'entries') > 0, 'admin reads the audit feed');
  perform _ok(_try('select admin_set_user(''admin@homecoming.test'', ''Test Admin'', ''staff'', true)') like '%last active admin%', 'cannot demote the last admin');
  perform _ok(_try('select admin_set_user(''admin@homecoming.test'', ''Test Admin'', ''admin'', false)') like '%last active admin%', 'cannot deactivate the last admin');
  perform admin_set_user('second.admin@homecoming.test', 'Second', 'admin', true);
  perform admin_set_user('admin@homecoming.test', 'Test Admin', 'staff', true);
  perform _ok(true, 'with a second admin, the first can be demoted');
  perform _back();

  -- Function grants: signed-out visitors get nothing; signed-in users get exactly the app's functions
  perform _ok(not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
      and p.proname not in ('_as', '_as_token', '_back', '_try', '_ok', '_ev', '_evc')), 'anon can execute no function in the public schema');
  perform _ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
      and p.proname not in ('_as', '_as_token', '_back', '_try', '_ok', '_ev', '_evc')) = 28, 'signed-in users can execute exactly the 28 functions the app needs');

  -- Sign-up hook: only listed emails may create an account, and only Supabase Auth may run the hook
  execute 'set local role supabase_auth_admin';
  r := hook_before_user_created('{"user": {"email": "Admin@Homecoming.test"}}');
  err := (hook_before_user_created('{"user": {"email": "stranger@example.com"}}'))->'error'->>'message';
  ev := hook_before_user_created('{"user": {}}');
  execute 'reset role';
  perform _ok(r = '{}'::jsonb, 'sign-up hook lets a listed email in, whatever its capitals');
  perform _ok(err like 'NOT_ON_LIST%', 'sign-up hook refuses an email that is not listed');
  perform _ok(ev->'error' is not null, 'sign-up hook refuses a user with no email');
  perform _ok(not has_function_privilege('authenticated', 'hook_before_user_created(jsonb)', 'execute')
          and not has_function_privilege('anon', 'hook_before_user_created(jsonb)', 'execute'), 'sign-up hook cannot be called by users or the signed-out role');

  -- Append-only
  perform _ok(_try('update scan_events set qty = 9') like '%append-only%', 'scan_events cannot be updated');
  perform _ok(_try('delete from scan_events') like '%append-only%', 'scan_events cannot be deleted');
  raise notice 'ALL CHECKS PASSED';
end $t$;

-- Guest import and pass export (run after the block above, as the same session)
do $t$
declare
  rows jsonb; bad jsonb; r jsonb; ex jsonb; n int; before_n int; t0 timestamptz; err text; old_ids uuid[]; ch0 bigint;
begin
  update staff_users set role = 'admin' where email = 'admin@homecoming.test';
  select jsonb_agg(jsonb_build_object('name', 'Bulk Guest ' || g, 'batchYear', 1990 + (g % 30), 'school', 'School of Science',
           'department', 'Physics', 'course', 'M.Sc',
           'mobile', case when g = 3 then '90000 00001' else '+91 ' || (7000000000 + case when g = 2 then 1 else g end)::text end,
           'email', 'bulk' || g || '@example.com', 'spouse', case when g % 3 = 0 then 'yes' else 'no' end, 'children', g % 3,
           'parking', 'none'))
    into rows from generate_series(1, 5000) g;
  select count(*) into before_n from parties where deleted_at is null;

  -- Only admins may import or export
  perform _as('volunteer1@homecoming.test');
  perform _ok(_try('select admin_import_guests(''x.csv'', ''[]'', false)') like '%not authorised%', 'volunteer cannot import guests');
  perform _ok(_try('select admin_export_passes()') like '%not authorised%', 'volunteer cannot export passes');
  perform _back();
  perform _as('staff@homecoming.test');
  perform _ok(_try('select admin_import_guests(''x.csv'', ''[]'', false)') like '%not authorised%', 'staff cannot import guests');
  perform _ok(_try('select admin_export_passes()') like '%not authorised%', 'staff cannot export passes');
  perform _back();
  execute 'set local role anon';
  perform _ok(_try('select admin_import_guests(''x.csv'', ''[]'', false)') like 'permission denied%', 'signed-out visitor cannot import guests');
  perform _ok(_try('select admin_export_passes()') like 'permission denied%', 'signed-out visitor cannot export passes');
  execute 'reset role';

  -- A bad row stops the whole import: nothing is written
  perform _as('admin@homecoming.test');
  bad := jsonb_build_array(rows->0, jsonb_build_object('name', 'No Phone', 'batchYear', 2001, 'school', 'School of Law', 'course', 'LLB', 'mobile', '12345'));
  err := _try('select admin_import_guests(''bad.csv'', ' || quote_literal(bad::text) || ', false)');
  perform _back();
  perform _ok(err like 'Guest 2 (No Phone): the mobile needs 10 digits', 'a bad row is refused and named by its position');
  perform _ok((select count(*) from parties where deleted_at is null) = before_n and not exists (select 1 from import_batches where filename = 'bad.csv'),
              'a refused import writes nothing');

  -- 5000 guests in one go (timing is printed; the hosted database stops a request after about 8 seconds)
  perform _as('admin@homecoming.test');
  t0 := clock_timestamp();
  r := admin_import_guests('big.csv', rows, false);
  perform _back();
  raise notice 'TIMING: importing 5000 guests took % ms', round(extract(epoch from clock_timestamp() - t0) * 1000);
  perform _ok((r->>'imported')::int = 5000 and (select count(*) from parties where deleted_at is null) = before_n + 5000, 'admin imports 5000 guests');
  perform _ok((select count(distinct pass_code) from parties) = (select count(*) from parties), 'every pass code is different');
  perform _ok((select count(*) from parties where import_batch_id = (r->>'batch')::uuid and pass_code ~ '^GH26-[2-9A-HJKMNP-TV-Z]{5}$') = 5000, 'pass codes use the GH26-XXXXX format');
  perform _ok((select count(distinct qr_token) from parties) = (select count(*) from parties) and (select min(length(qr_token)) from parties where import_batch_id = (r->>'batch')::uuid) = 22, 'every QR token is different and 22 characters');
  perform _ok((r->>'flagged')::int = 2, 'a repeated mobile is flagged, in the file and against an existing guest');
  perform _ok((select count(*) from parties where import_batch_id = (r->>'batch')::uuid and possible_duplicate_of is not null) = 2, 'flagged guests point at the guest they may repeat');
  perform _ok((select mobile from party_contacts c join parties p on p.id = c.party_id where p.lead_name = 'Bulk Guest 1') = '+917000000001', 'imported mobile is stored as +91 and ten digits, in party_contacts only');
  perform _ok((select mobile_last4 from parties where lead_name = 'Bulk Guest 1') = '0001', 'imported guest keeps only the last 4 digits in the roster');
  perform _ok((select count(*) from audit_log where table_name = 'parties' and action = 'insert' and reason = 'Guest list import: big.csv') = 5000, 'every imported guest is in the audit log with the file name');

  -- Replace: refused while scans exist, and while the event is live
  perform _as('admin@homecoming.test');
  perform _ok(_try('select admin_import_guests(''again.csv'', ' || quote_literal(jsonb_build_array(rows->0)::text) || ', true)') like 'Scans already exist%', 'replace is refused while scans exist');
  perform _back();
  update event_settings set is_live = true;
  alter table scan_events disable trigger scan_events_no_update; delete from scan_events; alter table scan_events enable trigger scan_events_no_update;
  perform _as('admin@homecoming.test');
  perform _ok(_try('select admin_import_guests(''again.csv'', ' || quote_literal(jsonb_build_array(rows->0)::text) || ', true)') like 'The event is live%', 'replace is refused once the event is live');
  r := admin_import_guests('late.csv', jsonb_build_array(jsonb_build_object('name', 'Late Guest', 'batchYear', 2000, 'school', 'School of Law', 'course', 'LLB', 'mobile', '9111111111')), false);
  perform _back();
  perform _ok((r->>'imported')::int = 1, 'adding guests is still allowed once the event is live');
  update event_settings set is_live = false;

  -- Replace: old guests are retired (soft delete), phones see the change, a retired guest's mobile is not a duplicate
  select array_agg(id) into old_ids from parties where deleted_at is null;
  select max(change_seq) into ch0 from parties;
  perform _as('admin@homecoming.test');
  r := admin_import_guests('fresh.csv', jsonb_build_array(
         jsonb_build_object('name', 'Fresh One', 'batchYear', 1999, 'school', 'School of Science', 'course', 'B.Sc', 'mobile', '9000000001', 'spouse', 'maybe', 'children', 2, 'parking', 'two_wheeler', 'dinnerOverride', 6),
         jsonb_build_object('name', 'Fresh Two', 'batchYear', 1999, 'school', 'School of Law', 'course', 'LLB', 'mobile', '9000000002')), true);
  perform _back();
  perform _ok((r->>'retired')::int = cardinality(old_ids) and (r->>'imported')::int = 2, 'replace retires every current guest and adds the new ones');
  perform _ok((select count(*) from parties where deleted_at is null) = 2, 'only the new guests are current after a replace');
  perform _ok((select min(change_seq) from parties where id = any(old_ids)) > ch0, 'retired guests get new change numbers, so phones learn about them');
  perform _ok((r->>'flagged')::int = 0, 'a retired guest''s mobile is not flagged as a duplicate');
  perform _ok((select entitled from party_state ps join parties p on p.id = ps.party_id where p.lead_name = 'Fresh One') = 4, 'a dinner override in an import file is ignored: the entitlement is the party size');
  perform _ok((select parking::text || spouse::text || children::text from parties where lead_name = 'Fresh One') = 'two_wheelermaybe2', 'imported spouse, children and parking are kept');

  -- Export: every current guest, contacts included, and the export itself is audited
  perform _as('admin@homecoming.test');
  ex := admin_export_passes();
  perform _back();
  perform _ok(jsonb_array_length(ex) = 2 and ex->0 ? 'pass_code' and ex->0 ? 'qr_token' and ex->0 ? 'mobile' and ex->0 ? 'email' and ex->0 ? 'party_size', 'export lists current guests with the columns the pass sheets use');
  perform _ok((select count(*) from audit_log where action = 'read' and table_name = 'party_contacts' and reason = 'Pass list export') = 1, 'an export is recorded in the audit log');
  raise notice 'IMPORT CHECKS PASSED';
end $t$;

-- Undo without trusting the phone's clock, and heartbeats that can't overwrite another user's row (migration 8)
do $t$
declare
  pa uuid; d1 uuid := gen_random_uuid(); d2 uuid := gen_random_uuid(); dx uuid := gen_random_uuid();
  ev jsonb; r jsonb; vo jsonb;
begin
  select id into pa from parties where deleted_at is null order by lead_name limit 1;
  vo := '{"action":"void","reason":"Tapped by mistake"}';

  -- Same phone, undo within the window while offline: accepted even though the scan was received long ago.
  perform _as('volunteer1@homecoming.test');
  ev := _ev(pa, 'entry', 1, null, d1, 300);
  perform push_batch(jsonb_build_array(ev));
  perform _back();
  set local session_replication_role = replica;      -- the log is append-only; the test needs an old received_at
  update scan_events set received_at = now() - interval '10 minutes' where id = (ev->'payload'->>'id')::uuid;
  set local session_replication_role = origin;
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_ev(pa, 'entry', 0, null, d1, 240, vo || jsonb_build_object('voidsEventId', ev->'payload'->>'id'))));
  perform _ok(r->0->>'status' = 'accepted', 'an offline undo from the same phone is accepted when it syncs late');

  -- An undo dated before the scan (backdated clock) is refused.
  ev := _ev(pa, 'entry', 1, null, d1, 10);
  perform push_batch(jsonb_build_array(ev));
  r := push_batch(jsonb_build_array(_ev(pa, 'entry', 0, null, d1, 120, vo || jsonb_build_object('voidsEventId', ev->'payload'->>'id'))));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like '%before the scan%', 'an undo dated before its scan is rejected');

  -- Another phone, scan only just received: accepted. The server's clock decides.
  r := push_batch(jsonb_build_array(_ev(pa, 'entry', 0, null, d2, 0, vo || jsonb_build_object('voidsEventId', ev->'payload'->>'id'))));
  perform _ok(r->0->>'status' = 'accepted', 'an undo from another phone is accepted while the scan is fresh');
  perform _back();

  -- Another phone, scan received long ago: refused, whatever the undo's own timestamp says.
  perform _as('volunteer1@homecoming.test');
  ev := _ev(pa, 'entry', 1, null, d1, 0);
  perform push_batch(jsonb_build_array(ev));
  perform _back();
  set local session_replication_role = replica;
  update scan_events set received_at = now() - interval '10 minutes' where id = (ev->'payload'->>'id')::uuid;
  set local session_replication_role = origin;
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_ev(pa, 'entry', 0, null, d2, 0, vo || jsonb_build_object('voidsEventId', ev->'payload'->>'id'))));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like '%window%', 'an undo from another phone is rejected once the scan is old, whatever its timestamp says');
  perform _back();

  -- Heartbeats: each user writes only their own row for a device id.
  perform _as('volunteer1@homecoming.test');
  perform device_heartbeat(dx, 'DINNER-1', 0, 'one', now());
  perform _back();
  perform _as('volunteer2@homecoming.test');
  perform device_heartbeat(dx, 'DINNER-9', 5, 'two', now());
  perform _back();
  perform _ok((select counter from device_status where device_id = dx and user_id = (select id from staff_users where email = 'volunteer1@homecoming.test')) = 'DINNER-1', 'another user''s heartbeat does not overwrite the first user''s row');
  perform _ok((select count(*) from device_status where device_id = dx) = 2, 'each user gets their own row for a shared device id');
  perform _as('volunteer1@homecoming.test');
  perform device_heartbeat(dx, 'DINNER-2', 1, 'one', now());
  perform _back();
  perform _ok((select counter from device_status where device_id = dx and user_id = (select id from staff_users where email = 'volunteer1@homecoming.test')) = 'DINNER-2', 'a user''s own heartbeat still updates their row');
  raise notice 'MIGRATION 8 CHECKS PASSED';
end $t$;

-- Migration 9 is superseded by 14: dinner is back, and the shape of party_state has changed
do $t$
declare ps text;
begin
  select string_agg(column_name, ',' order by ordinal_position) into ps from information_schema.columns where table_name = 'party_state';
  perform _ok(ps = 'party_id,entitled,entered,entered_at,headcount,possible_duplicate,security_alumnus,security_spouse,security_kids,security_parents,entry_alumnus,entry_spouse,entry_kids,entry_parents,dinner_alumnus,dinner_spouse,dinner_kids,dinner_parents,verification_alumnus,verification_spouse,verification_kids,verification_parents,security_siblings,entry_siblings,dinner_siblings,verification_siblings', 'party_state carries entry totals and per-stage totals by kind');
  perform _ok((select count(*) from counters where kind = 'dinner' and active) = 10, 'dinner counters are on again');
  perform _ok((select count(*) from counters where kind = 'security') = 2 and (select label from checkpoints where code = 'entry') = 'Event check-in', 'security counters exist and the entry stage is called Event check-in');
  raise notice 'MIGRATION 9 SUPERSEDED CHECKS PASSED';
end $t$;

-- Flush (migration 10)
do $t$
declare r jsonb; p1 uuid; p2 uuid; os uuid := gen_random_uuid(); d1 uuid := gen_random_uuid(); pre jsonb; gone int;
begin
  update staff_users set role = 'admin', active = true where email = 'admin@homecoming.test';
  select id into p1 from parties where source = 'booked' and deleted_at is null order by pass_code limit 1 offset 0;
  select id into p2 from parties where source = 'booked' and deleted_at is null order by pass_code limit 1 offset 1;
  update parties set spouse = 'yes', children = 3 where id in (p1, p2);   -- room for the head counts below
  perform _as('volunteer1@homecoming.test');
  perform push_batch(jsonb_build_array(
    _ev(p1, 'entry', 2, null, d1), _ev(p2, 'entry', 3, null, d1),
    jsonb_build_object('id', gen_random_uuid(), 'type', 'party', 'payload', jsonb_build_object(
      'party', jsonb_build_object('id', os, 'passCode', 'GH26-FLSH1', 'qrToken', 'tok-flsh1', 'leadName', 'Flush Walk-in', 'batchYear', 2011,
                                  'school', 'School of Science', 'spouse', 'no', 'children', 0, 'parking', 'none'),
      'contact', jsonb_build_object('mobile', '90000 07777', 'email', null)))));
  perform push_batch(jsonb_build_array(_ev(os, 'entry', 1, null, d1)));
  perform _ok(_try('select admin_flush_checkins(''rehearsal over'', false)') like '%not authorised%', 'a volunteer cannot flush');
  perform _ok(_try('select admin_flush_preview()') like '%not authorised%', 'a volunteer cannot preview a flush');
  perform _back();
  perform _as('staff@homecoming.test');
  perform _ok(_try('select admin_flush_checkins(''rehearsal over'', false)') like '%not authorised%', 'staff cannot flush');
  perform _back();
  perform _ok((select entered from party_state where party_id = p1) and (select entered from party_state where party_id = os), 'the test guests start checked in');

  perform _as('admin@homecoming.test');
  pre := admin_flush_preview();
  perform _ok((pre->>'checkedIn')::int >= 3 and (pre->>'scans')::int >= 3 and (pre->>'onSpot')::int >= 1 and jsonb_typeof(pre->'phones') = 'array', 'preview counts check-ins, scans and on-spot guests');
  perform _ok(_try('select admin_flush_checkins('' ab '', false)') like '%reason is required%', 'a flush needs a reason');
  perform _ok((select count(*) from scan_events where action = 'void' and reason like 'Flush:%') = 0, 'a refused flush wrote nothing');

  -- Flush, keep on-spot guests
  r := admin_flush_checkins('rehearsal over', false);
  perform _back();
  perform _ok((r->>'voided')::int = (pre->>'scans')::int and (r->>'removedOnSpot')::int = 0, 'flush voids every live check-in and removes nobody');
  perform _ok(not (select entered from party_state where party_id = p1) and not (select entered from party_state where party_id = p2), 'flushed guests are not checked in');
  perform _ok(exists (select 1 from party_state where party_id = os) and not (select entered from party_state where party_id = os), 'an on-spot guest stays registered but is not checked in');
  perform _ok((select count(*) from party_state where entered) = 0, 'nobody is checked in after a flush');
  perform _ok((select count(distinct client_at) from scan_events where reason = 'Flush: rehearsal over') = 1 and (select bool_and(method = 'staff') from scan_events where reason = 'Flush: rehearsal over'), 'the flush voids share one timestamp and are marked staff');
  perform _ok((select count(*) from audit_log where action = 'flush' and reason = 'rehearsal over') = 1, 'the flush is in the audit log');
  perform _ok(exists (select 1 from party_contacts where party_id = os), 'keeping on-spot guests keeps their contact rows');

  -- Scanning again works, and a second flush voids only what is live
  perform _as('volunteer1@homecoming.test');
  perform push_batch(jsonb_build_array(_ev(p1, 'entry', 2, null, d1)));
  perform _back();
  perform _ok((select entered from party_state where party_id = p1), 'a guest can be checked in again after a flush');
  gone := (select count(*) from parties where source = 'booked' and deleted_at is not null);
  perform _as('admin@homecoming.test');
  r := admin_flush_checkins('second round', true);
  perform _back();
  perform _ok((r->>'voided')::int = 1, 'a second flush voids only the one live check-in');
  perform _ok((r->>'removedOnSpot')::int >= 1 and not exists (select 1 from party_state where party_id = os), 'removing on-spot guests takes them off the roster');
  perform _ok((select deleted_at is not null from parties where id = os) and not exists (select 1 from party_contacts where party_id = os), 'a removed on-spot guest is soft-deleted and its contact is gone');
  perform _ok((select count(*) from parties where source = 'booked' and deleted_at is not null) = gone, 'booked guests are never touched');
  perform _as('volunteer1@homecoming.test');
  perform _ok((get_snapshot(0, 0, 100000)::text like '%Flush: second round%'), 'phones can read the flush voids in a snapshot');
  perform _back();
  raise notice 'MIGRATION 10 CHECKS PASSED';
end $t$;

-- Delete a person (migration 11)
do $t$
declare r jsonb; u jsonb; d1 uuid := gen_random_uuid(); pa uuid; sid uuid;
begin
  update staff_users set role = 'admin', active = true where email = 'admin@homecoming.test';
  insert into auth.users (email, email_confirmed_at) values ('del.signedin@homecoming.test', now());
  select id into pa from parties where deleted_at is null order by pass_code limit 1;
  perform _as('admin@homecoming.test');
  perform admin_set_user('del.clean@homecoming.test', 'Never Signed In', 'staff', false);
  perform admin_set_user('del.signedin@homecoming.test', 'Signed In Only', 'volunteer', true);
  perform admin_set_user('del.active@homecoming.test', 'Still Active', 'volunteer', true);
  perform _back();
  perform _as('del.signedin@homecoming.test'); perform whoami(); perform _back();   -- links the account: one audit entry of their own
  perform _as('admin@homecoming.test');
  perform admin_set_user('del.signedin@homecoming.test', 'Signed In Only', 'volunteer', false);
  u := (select x from jsonb_array_elements(admin_list_users()) x where x->>'email' = 'del.clean@homecoming.test');
  perform _ok((u->>'canDelete')::boolean, 'a person with no history is listed as deletable');
  u := (select x from jsonb_array_elements(admin_list_users()) x where x->>'email' = 'admin@homecoming.test');
  perform _ok(not (u->>'canDelete')::boolean, 'you are never listed as deletable yourself');
  u := (select x from jsonb_array_elements(admin_list_users()) x where x->>'email' = 'volunteer1@homecoming.test');
  perform _ok(not (u->>'canDelete')::boolean, 'a person who scanned guests is not deletable');
  perform _back();

  perform _as('volunteer2@homecoming.test');
  perform _ok(_try('select admin_delete_user(''del.clean@homecoming.test'')') like '%not authorised%', 'a volunteer cannot delete a person');
  perform _back();
  perform _as('staff@homecoming.test');
  perform _ok(_try('select admin_delete_user(''del.clean@homecoming.test'')') like '%not authorised%', 'staff cannot delete a person');
  perform _back();

  perform _as('admin@homecoming.test');
  perform _ok(_try('select admin_delete_user(''admin@homecoming.test'')') like '%delete yourself%', 'you cannot delete yourself');
  perform _ok(_try('select admin_delete_user(''del.active@homecoming.test'')') like '%Switch them off first%', 'an active person must be switched off before deleting');
  perform _ok(_try('select admin_delete_user(''nobody@homecoming.test'')') like '%No such person%', 'deleting an unknown email is refused');
  perform _ok(_try('select admin_delete_user(''volunteer1@homecoming.test'')') like '%Switch them off first%', 'an active person with scans is refused');
  perform _back();
  update staff_users set active = false where email = 'volunteer1@homecoming.test';
  perform _as('admin@homecoming.test');
  perform _ok(_try('select admin_delete_user(''volunteer1@homecoming.test'')') like '%on record%', 'a switched-off person with scans is refused');
  perform _ok((select count(*) from staff_users where email = 'volunteer1@homecoming.test') = 1, 'the refused person is still on the list');

  r := admin_delete_user('del.clean@homecoming.test');
  perform _ok(not exists (select 1 from staff_users where email = 'del.clean@homecoming.test') and r->>'email' = 'del.clean@homecoming.test', 'a person with no history is deleted');
  sid := (select id from staff_users where email = 'del.signedin@homecoming.test');
  perform _ok(exists (select 1 from audit_log where actor_id = sid), 'the signed-in account has an audit entry of its own');
  perform admin_delete_user('del.signedin@homecoming.test');
  perform _back();
  perform _ok(not exists (select 1 from staff_users where email = 'del.signedin@homecoming.test'), 'a person who only signed in is deleted too');
  perform _ok(not exists (select 1 from audit_log where actor_id = sid) and exists (select 1 from audit_log where row_id = sid::text and action = 'update'), 'their audit entries stay, without the pointer to the deleted account');
  perform _ok((select count(*) from audit_log where table_name = 'staff_users' and action = 'delete' and reason = 'User deleted') = 2, 'each deletion is in the audit log');
  perform _ok((select count(*) from audit_log where table_name = 'staff_users' and action = 'delete' and actor_id = (select id from staff_users where email = 'admin@homecoming.test')) >= 2, 'the audit log says which admin deleted them');
  perform _as('unlisted@homecoming.test');
  perform _ok(_try('select push_batch(''[]''::jsonb)') like '%switched off or removed%', 'an account that is not on the list is told it is switched off or removed');
  perform _back();
  perform _as('inactive@homecoming.test');
  perform _ok(_try('select get_snapshot()') like '%switched off or removed%', 'a switched-off account is told so by every sync call');
  perform _back();
  perform _as('volunteer2@homecoming.test');
  perform _ok(_try('select admin_import_guests(''x'', ''[]''::jsonb, false)') = 'not authorised', 'a role that is too low still says not authorised');
  perform _back();
  insert into auth.users (email, email_confirmed_at) values ('del.active@homecoming.test', now());
  perform _as('del.active@homecoming.test');
  perform _ok(whoami()->>'role' = 'volunteer', 'a person who was never switched off still gets in');
  perform _back();
  raise notice 'MIGRATION 11 CHECKS PASSED';
end $t$;


-- Migration 12: resolve a review, set the number of gate desks, list devices.
do $t$
declare r jsonb; pa uuid := gen_random_uuid(); pb uuid := gen_random_uuid(); d1 uuid := gen_random_uuid(); seq0 bigint; seq1 bigint; n int;
begin
  update staff_users set role = 'admin', active = true where email = 'admin@homecoming.test';
  update staff_users set active = true where email in ('staff@homecoming.test', 'volunteer1@homecoming.test');   -- earlier blocks switch some of them off
  perform _as('volunteer1@homecoming.test');
  perform push_batch(jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type', 'party', 'payload', jsonb_build_object('party', jsonb_build_object('id', pa, 'passCode', 'GH26-RVW01', 'qrToken', 'tok-rvw01', 'leadName', 'Review One', 'batchYear', 2012, 'school', 'School of Science', 'spouse', 'no', 'children', 0, 'parking', 'none'), 'contact', jsonb_build_object('mobile', '90000 08888', 'email', null))), jsonb_build_object('id', gen_random_uuid(), 'type', 'party', 'payload', jsonb_build_object('party', jsonb_build_object('id', pb, 'passCode', 'GH26-RVW02', 'qrToken', 'tok-rvw02', 'leadName', 'Review Two', 'batchYear', 2012, 'school', 'School of Science', 'spouse', 'no', 'children', 0, 'parking', 'none'), 'contact', jsonb_build_object('mobile', '90000 08888', 'email', null)))));
  perform device_heartbeat(d1, 'GATE-1', 3, '9.9.9', now());
  perform _ok(_try('select resolve_review(''' || pb || ''', ''Different person'')') like '%not authorised%', 'a volunteer cannot resolve a review');
  perform _ok(_try('select admin_set_counter_count(''gate'', 3)') like '%not authorised%', 'a volunteer cannot set the gate count');
  perform _ok(_try('select admin_list_devices()') like '%not authorised%', 'a volunteer cannot list devices');
  perform _back();
  perform _ok((select possible_duplicate_of from parties where id = pb) = pa, 'the second party with the same mobile is flagged');

  perform _as('admin@homecoming.test');
  perform _ok(_try('select resolve_review(''' || pb || ''', '' x '')') like '%reason is required%', 'resolving a review needs a reason');
  perform _ok(_try('select resolve_review(''' || pa || ''', ''Different person'')') like '%not flagged%', 'a guest that is not flagged cannot be resolved');
  perform _ok((select possible_duplicate_of from parties where id = pb) is not null, 'a refused resolve leaves the flag');
  seq0 := (select change_seq from parties where id = pb);
  perform resolve_review(pb, 'Different person');
  seq1 := (select change_seq from parties where id = pb);
  perform _back();
  perform _ok((select possible_duplicate_of from parties where id = pb) is null, 'resolving clears the flag');
  perform _ok(seq1 > seq0, 'resolving gives the party a new change number, so phones pull it');
  perform _ok((select count(*) from review_resolutions where party_id = pb and note = 'Different person') = 1, 'the resolution is recorded with its note');
  perform _ok(exists (select 1 from audit_log where table_name = 'parties' and row_id = pb::text and action = 'update' and reason = 'Not a duplicate: Different person'), 'the resolution is in the audit log with its reason');
  perform _as('admin@homecoming.test');
  perform _ok(_try('select resolve_review(''' || pb || ''', ''Again'')') like '%not flagged%', 'a resolved guest cannot be resolved twice');
  perform _back();

  -- Gate desks
  perform _as('admin@homecoming.test');
  perform _ok(_try('select admin_set_counter_count(''gate'', 0)') like '%1 to 20%' and _try('select admin_set_counter_count(''gate'', 21)') like '%1 to 20%', 'the gate count must be 1 to 20');
  r := admin_set_counter_count('gate', 4);
  perform _ok((select count(*) from counters where kind = 'gate' and active) = 4 and (select count(*) from counters where kind = 'gate') = 4, 'a higher gate count adds the missing desks');
  perform _ok(jsonb_array_length(r) = 4 and r->0->>'label' = 'Event check-in 1', 'the new list is returned');
  r := admin_set_counter_count('gate', 1);
  perform _ok((select count(*) from counters where kind = 'gate' and active) = 1 and (select count(*) from counters where kind = 'gate') = 4, 'a lower gate count switches desks off and keeps their rows');
  perform _ok((select count(*) from counters where kind = 'dinner') = 10, 'dinner counters are not touched');
  perform admin_set_counter_count('gate', 2);
  perform _ok((select count(*) from counters where kind = 'gate' and active) = 2 and (select active from counters where code = 'GATE-2'), 'switching a desk back on works');
  perform _ok(exists (select 1 from audit_log where table_name = 'counters' and action = 'set' and (after->>'gates')::int = 2 and (before->>'gates')::int = 1), 'a gate count change is in the audit log');

  -- Devices
  r := admin_list_devices();
  n := (select count(*) from jsonb_array_elements(r) x where x->>'deviceId' = d1::text and x->>'counter' = 'GATE-1' and (x->>'pending')::int = 3 and x->>'appVersion' = '9.9.9' and x->>'email' = 'volunteer1@homecoming.test');
  perform _ok(n = 1, 'the device list shows the phone, its person, counter, unsent count and version');
  perform _back();
  raise notice 'MIGRATION 12 CHECKS PASSED';
end $t$;


-- Migration 13: the audit feed, and clearing it.
do $t$
declare r jsonb; e jsonb; pg1 jsonb; pg2 jsonb; k1 text; n_before bigint; log_before bigint; since_ms bigint; pa uuid; d1 uuid := gen_random_uuid();
begin
  update staff_users set role = 'admin', active = true where email = 'admin@homecoming.test';
  update staff_users set active = true where email in ('staff@homecoming.test', 'volunteer1@homecoming.test');   -- earlier blocks switch some of them off
  select id into pa from parties where source = 'booked' and deleted_at is null order by pass_code limit 1 offset 0;
  perform _as('volunteer1@homecoming.test'); perform _ok(_try('select audit_feed()') like '%not authorised%' and _try('select admin_clear_audit_log(''rehearsal over'')') like '%not authorised%', 'a volunteer cannot read or clear the audit log'); perform _back();
  perform _as('staff@homecoming.test'); perform _ok(_try('select audit_feed()') like '%not authorised%' and _try('select admin_clear_audit_log(''rehearsal over'')') like '%not authorised%', 'staff cannot read or clear the audit log'); perform _back();

  perform _as('admin@homecoming.test');
  r := audit_feed(200);
  perform _ok(jsonb_typeof(r->'entries') = 'array' and (r->'since') = 'null'::jsonb, 'the feed is an object with a since time and a list of entries');
  perform _ok(exists (select 1 from jsonb_array_elements(r->'entries') x where x->>'kind' = 'checkin' and x->>'subject' is not null and x->>'actor' is not null), 'check-ins are in the feed with the guest and who did it');
  perform _ok(exists (select 1 from jsonb_array_elements(r->'entries') x where x->>'kind' in ('undo', 'reset')), 'undos and resets are in the feed');
  perform _ok(exists (select 1 from jsonb_array_elements(r->'entries') x where x->>'kind' = 'contact_read'), 'opening a contact is in the feed');
  perform _ok(exists (select 1 from jsonb_array_elements(r->'entries') x where x->>'kind' = 'user_added'), 'adding a person is in the feed');
  perform _ok(r::text !~ '\+91' and r::text !~ '"before"' and r::text !~ '"after"' and r::text !~ 'tok-', 'the feed carries no mobile numbers, QR tokens or raw rows');
  perform _ok(not exists (select 1 from jsonb_array_elements(audit_feed(200)->'entries') x where x->>'reason' like 'Flush: %' and x->>'kind' in ('undo', 'reset')), 'the voids a flush writes are not listed one by one');
  perform _ok((select max((x->>'n')::int) from jsonb_array_elements(audit_feed(200)->'entries') x where x->>'kind' = 'guests_imported') >= 5000, 'a 5000-guest import is one line with a count');
  perform _ok(not exists (select 1 from jsonb_array_elements(audit_feed(200)->'entries') x where x->>'kind' = 'other' and x->>'reason' like 'Guest list import%'), 'import rows are classified');

  -- Paging: pages do not overlap and keep newest-first order
  pg1 := audit_feed(5)->'entries';
  e := pg1->4;
  pg2 := audit_feed(5, (e->>'atUs')::bigint, e->>'key')->'entries';
  perform _ok(jsonb_array_length(pg1) = 5 and jsonb_array_length(pg2) = 5, 'the feed returns the page size asked for');
  perform _ok(not exists (select 1 from jsonb_array_elements(pg1) a join jsonb_array_elements(pg2) b on a->>'key' = b->>'key'), 'the next page does not repeat the last one');
  perform _ok((pg2->0->>'atUs')::bigint < (pg1->4->>'atUs')::bigint or ((pg2->0->>'atUs')::bigint = (pg1->4->>'atUs')::bigint and pg2->0->>'key' < pg1->4->>'key'), 'the next page continues where the last stopped');
  perform _ok(jsonb_array_length(audit_feed(10000)->'entries') <= 200, 'the page size is capped at 200');

  perform _ok(_try('select admin_clear_audit_log('' ab '')') like '%reason is required%', 'clearing needs a reason');
  perform _back();
  update event_settings set is_live = true;
  perform _as('admin@homecoming.test');
  perform _ok(_try('select admin_clear_audit_log(''rehearsal over'')') like '%event is live%', 'clearing is refused once the event is live');
  perform _back();
  update event_settings set is_live = false;
end $t$;

-- A new transaction, so the clear's timestamp is later than everything above (a DO block has one now()).
do $t$
declare r jsonb; since_ms bigint; log_before bigint; pa uuid; d1 uuid := gen_random_uuid();
begin
  select id into pa from parties where source = 'booked' and deleted_at is null order by pass_code limit 1 offset 0;
  select count(*) into log_before from audit_log;
  perform _as('admin@homecoming.test');
  since_ms := (admin_clear_audit_log('rehearsal over')->>'since')::bigint;
  r := audit_feed(200);
  perform _ok((r->>'since')::bigint = since_ms, 'the feed reports when it was cleared');
  perform _ok(jsonb_array_length(r->'entries') = 1 and r->'entries'->0->>'kind' = 'audit_cleared' and r->'entries'->0->>'reason' = 'rehearsal over', 'after a clear the feed starts with the clear itself and nothing older');
  perform _back();
  perform _ok((select count(*) from audit_log) > log_before, 'clearing deletes nothing');
  perform _ok((select count(*) from scan_events) > 0, 'the scans stay');

  -- New activity shows up after a clear
  perform _as('volunteer1@homecoming.test');
  perform push_batch(jsonb_build_array(_ev(pa, 'entry', 1, null, d1)));
  perform _back();
  perform _as('admin@homecoming.test');
  r := audit_feed(200);
  perform _ok(exists (select 1 from jsonb_array_elements(r->'entries') x where x->>'kind' = 'checkin') and jsonb_array_length(r->'entries') = 2, 'a check-in after the clear is listed');
  perform admin_flush_checkins('rehearsal over', false);
  r := audit_feed(200);
  perform _ok(exists (select 1 from jsonb_array_elements(r->'entries') x where x->>'kind' = 'flush' and (x->'extra'->>'voided')::int >= 1) and not exists (select 1 from jsonb_array_elements(r->'entries') x where x->>'kind' in ('undo', 'reset')), 'a flush is one line, not one line per guest');
  perform _back();
  raise notice 'MIGRATION 13 CHECKS PASSED';
end $t$;

-- Stages, who came, caps and the admin raise (migration 14)
do $t$
declare
  p1 uuid := gen_random_uuid(); p2 uuid := gen_random_uuid(); p3 uuid := gen_random_uuid();
  d1 uuid := gen_random_uuid(); r jsonb; e1 jsonb; e2 jsonb; s jsonb;
begin
  update staff_users set role = 'admin' where email = 'admin@homecoming.test';
  insert into parties (id, pass_code, qr_token, lead_name, batch_year, spouse, children) values
    (p1, 'GH26-C14A', 'tok-c14a', 'Cap One', 2000, 'yes', 2),
    (p2, 'GH26-C14B', 'tok-c14b', 'Cap Two', 2001, 'maybe', 1),
    (p3, 'GH26-C14C', 'tok-c14c', 'Cap Three', 2002, 'no', 0);

  -- Settings
  perform _as('volunteer1@homecoming.test'); s := get_settings(); perform _back();
  perform _ok(s->>'campusCode' = 'VSKP' and (s->>'securityStep')::boolean = false and jsonb_array_length(s->'schools') = 7, 'get_settings gives the campus, its stages and its schools');

  -- Security off (VSKP, HYD): event check-in is the first stage and is capped by the registered party
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(p1, 'security', 1, 0, 0, null, d1)));
  perform _ok(r->0->>'reason' like '%no security stage%', 'a campus without security refuses security scans');
  r := push_batch(jsonb_build_array(_evc(p1, 'entry', 1, 1, 1, null, d1)));
  perform _ok(r->0->>'status' = 'accepted', 'a party can come in with only some of its kids');
  r := push_batch(jsonb_build_array(_evc(p1, 'entry', 1, 0, 0, null, d1)));
  perform _ok(r->0->>'reason' like '%alumnus is already counted%', 'the alumnus cannot be counted twice');
  r := push_batch(jsonb_build_array(_evc(p1, 'entry', 0, 1, 0, null, d1)));
  perform _ok(r->0->>'reason' like 'Only 1 spouse on this pass%', 'more spouses than registered are refused, with the admin route named');
  r := push_batch(jsonb_build_array(_evc(p1, 'entry', 0, 0, 2, null, d1)));
  perform _ok(r->0->>'reason' like 'A reason is required%', 'more kids than registered need a reason from a volunteer');
  r := push_batch(jsonb_build_array(_evc(p1, 'entry', 0, 0, 1, null, d1)));
  perform _ok(r->0->>'status' = 'accepted', 'the other kid can come later');
  r := push_batch(jsonb_build_array(_evc(p1, 'entry', 0, 0, 0, null, d1)));
  perform _ok(r->0->>'reason' like '%Nobody%', 'a check-in of nobody is refused');
  r := push_batch(jsonb_build_array(_evc(p1, 'entry', 2, 0, 0, null, d1)));
  perform _ok(r->0->>'reason' like '%Invalid%', 'two alumni in one scan is refused');
  perform _back();
  perform _ok((select entered and headcount = 4 and entry_alumnus = 1 and entry_spouse = 1 and entry_kids = 2 and entitled = 4 from party_state where party_id = p1), 'party_state adds the parts per kind');
  perform _ok((select bool_and(qty = n_alumnus + n_spouse + n_kids + n_parents) from scan_events where party_id = p1), 'every scan''s total equals its parts');

  -- Dinner sits behind the event check-in, per kind
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(p2, 'dinner', 1, 0, 0, null, d1)));
  perform _ok(r->0->>'reason' like '%not been through Event check-in%', 'no dinner before the event check-in');
  perform push_batch(jsonb_build_array(_evc(p2, 'entry', 1, 0, 0, null, d1)));
  r := push_batch(jsonb_build_array(_evc(p2, 'dinner', 1, 1, 0, null, d1)));
  perform _ok(r->0->>'reason' like 'Only 0 spouse through Event check-in%', 'dinner cannot count a spouse the event check-in has not');
  r := push_batch(jsonb_build_array(_evc(p2, 'dinner', 1, 0, 0, null, d1)));
  perform _ok(r->0->>'status' = 'accepted', 'dinner takes the alumnus who came in');
  perform push_batch(jsonb_build_array(_evc(p2, 'entry', 0, 1, 1, null, d1)));
  r := push_batch(jsonb_build_array(_evc(p2, 'dinner', 0, 1, 0, null, d1)));
  perform _ok(r->0->>'status' = 'accepted', 'a spouse who came in later can go to dinner');
  perform _back();
  perform _ok((select dinner_alumnus = 1 and dinner_spouse = 1 and dinner_kids = 0 and entry_kids = 1 from party_state where party_id = p2), 'dinner may hold fewer than the event check-in');

  -- Undo: not while the next stage holds more than would remain
  perform _as('admin@homecoming.test');
  e1 := _evc(p3, 'entry', 1, 0, 0, null, d1, 0, '{"method":"staff"}');
  perform push_batch(jsonb_build_array(e1));
  e2 := _evc(p3, 'dinner', 1, 0, 0, null, d1, 0, '{"method":"staff"}');
  perform push_batch(jsonb_build_array(e2));
  r := push_batch(jsonb_build_array(_ev(p3, 'entry', 0, null, d1, 0, jsonb_build_object('action', 'void', 'voidsEventId', e1->'payload'->>'id', 'reason', 'oops', 'method', 'staff'))));
  perform _ok(r->0->>'reason' like 'Undo Dinner first%', 'an event check-in cannot be undone while dinner counts it');
  r := push_batch(jsonb_build_array(_ev(p3, 'dinner', 0, null, d1, 0, jsonb_build_object('action', 'void', 'voidsEventId', e2->'payload'->>'id', 'reason', 'oops', 'method', 'staff'))));
  perform _ok(r->0->>'status' = 'accepted', 'dinner can be undone');
  r := push_batch(jsonb_build_array(_ev(p3, 'entry', 0, null, d1, 0, jsonb_build_object('action', 'void', 'voidsEventId', e1->'payload'->>'id', 'reason', 'oops', 'method', 'staff'))));
  perform _ok(r->0->>'status' = 'accepted', 'then the event check-in can be undone');
  perform _back();
  perform _ok((select not entered and dinner_alumnus = 0 from party_state where party_id = p3), 'the party is back to not arrived');

  -- An older phone sends heads only: alumnus, then spouse, then kids
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_ev(p3, 'entry', 2, null, d1)));
  perform _ok(r->0->>'reason' like 'Only 0 kids%', 'heads-only scans are split alumnus first and held to the same caps');
  r := push_batch(jsonb_build_array(_ev(p3, 'entry', 1, null, d1)));
  perform _ok(r->0->>'status' = 'accepted' and (select entry_alumnus = 1 from party_state where party_id = p3), 'a heads-only scan of one is the alumnus');
  perform _back();

  -- The admin raise: only an admin, with a reason, audited; the registered party grows, nothing else
  perform _as('staff@homecoming.test');
  perform _ok(_try('select admin_raise_party(''' || p3 || ''', 1, 0, 0, ''Guest brought family'')') is not null, 'staff cannot raise the registered party');
  perform _back();
  perform _as('volunteer1@homecoming.test');
  perform _ok(_try('select admin_raise_party(''' || p3 || ''', 1, 0, 0, ''Guest brought family'')') is not null, 'a volunteer cannot raise the registered party');
  perform _back();
  perform _as('admin@homecoming.test');
  perform _ok(_try('select admin_raise_party(''' || p3 || ''', 1, 0, 0, '''')') like '%reason%', 'a raise needs a reason');
  perform _ok(_try('select admin_raise_party(''' || p3 || ''', 0, 0, 0, ''nothing'')') like '%at least one%', 'a raise must add someone');
  perform admin_raise_party(p3, 1, 1, 2, 'Guest brought family');
  perform _back();
  perform _ok((select parents = 1 and extra_kids = 2 and extra_spouse = 1 and party_size = 5 and spouse = 'no' and children = 0 from parties where id = p3), 'the raise adds a spouse, a parent and kids to the registered party and leaves the guest list alone');
  perform _ok((select reason = 'Guest brought family' from audit_log where table_name = 'parties' and row_id = p3::text and action = 'update' order by id desc limit 1), 'the raise is audited with its reason');
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(p3, 'entry', 0, 1, 2, null, d1, 0, '{"parents":1,"qty":4}')));
  perform _ok(r->0->>'status' = 'accepted', 'after the raise the extra spouse, parent and kids can come in without a reason');
  perform _back();

  -- Security on (BLR): security -> event check-in -> dinner
  update event_settings set security_step = true, campus_code = 'BLR', campus_name = 'Bengaluru';
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(p1, 'entry', 0, 0, 0, null, d1)));
  r := push_batch(jsonb_build_array(_evc(p2, 'security', 1, 1, 0, null, d1)));
  perform _ok(r->0->>'status' = 'accepted', 'security accepts who is screened');
  r := push_batch(jsonb_build_array(_evc(p2, 'security', 0, 0, 1, null, d1)));
  perform _ok(r->0->>'status' = 'accepted', 'screening can also come in parts');
  r := push_batch(jsonb_build_array(_evc(p2, 'security', 0, 0, 1, null, d1)));
  perform _ok(r->0->>'reason' like 'A reason is required%', 'security: kids above the registered party need a reason from a volunteer');
  perform _back();

  -- p2 already has event check-in totals from before security was switched on; a fresh party shows the chain
  insert into parties (id, pass_code, qr_token, lead_name, batch_year, spouse, children) values
    ('00000000-0000-0000-0000-0000000000c1', 'GH26-C14D', 'tok-c14d', 'Chain Four', 2003, 'yes', 2);
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc('00000000-0000-0000-0000-0000000000c1', 'entry', 1, 0, 0, null, d1)));
  perform _ok(r->0->>'reason' like '%not been through Security%', 'at a campus with security, event check-in needs security first');
  perform push_batch(jsonb_build_array(_evc('00000000-0000-0000-0000-0000000000c1', 'security', 1, 0, 1, null, d1)));
  r := push_batch(jsonb_build_array(_evc('00000000-0000-0000-0000-0000000000c1', 'entry', 1, 1, 0, null, d1)));
  perform _ok(r->0->>'reason' like 'Only 0 spouse through Security%', 'event check-in cannot count a spouse security has not');
  r := push_batch(jsonb_build_array(_evc('00000000-0000-0000-0000-0000000000c1', 'entry', 1, 0, 1, null, d1)));
  perform _ok(r->0->>'status' = 'accepted', 'event check-in takes who security cleared');
  perform _back();
  perform _as('admin@homecoming.test');
  r := push_batch(jsonb_build_array(_ev('00000000-0000-0000-0000-0000000000c1', 'security', 0, null, d1, 0, jsonb_build_object('action', 'void', 'voidsEventId',
         (select id from scan_events where party_id = '00000000-0000-0000-0000-0000000000c1' and checkpoint = 'security' limit 1), 'reason', 'oops', 'method', 'staff'))));
  perform _ok(r->0->>'reason' like 'Undo Event check-in first%', 'security cannot be undone while the event check-in counts it');
  perform _back();

  -- A flush clears every stage
  perform _as('admin@homecoming.test');
  perform admin_flush_checkins('rehearsal over', false);
  perform _back();
  perform _ok((select count(*) from party_state where entered or security_alumnus + security_spouse + security_kids + dinner_alumnus + dinner_spouse + dinner_kids > 0) = 0, 'a flush clears security, event check-in and dinner');
  update event_settings set security_step = false, campus_code = 'VSKP', campus_name = 'Visakhapatnam';
  raise notice 'MIGRATION 14 CHECKS PASSED';
end $t$;

-- The dev role (migration 14)
do $t$
declare r jsonb;
begin
  insert into auth.users (email, email_confirmed_at) values ('dev@homecoming.test', now());
  insert into staff_users (email, display_name, role, active) values ('dev@homecoming.test', 'Test Dev', 'dev', true);
  update staff_users set role = 'admin', active = true where email = 'admin@homecoming.test';
  perform _as('dev@homecoming.test');
  perform _ok(whoami()->>'role' = 'dev', 'a dev signs in with role dev');
  perform _ok(has_role('admin') and has_role('staff'), 'a dev can do what an admin can');
  perform admin_set_user('second.dev@homecoming.test', 'Second Dev', 'dev', true);
  perform _ok((select role from staff_users where email = 'second.dev@homecoming.test') = 'dev', 'a dev can add a dev');
  perform _back();
  perform _as('admin@homecoming.test');
  perform _ok(_try('select admin_set_user(''third.dev@homecoming.test'', ''X'', ''dev'', true)') like '%Only a dev%', 'an admin cannot add a dev');
  perform _ok(_try('select admin_set_user(''dev@homecoming.test'', ''Test Dev'', ''volunteer'', true)') like '%Only a dev%', 'an admin cannot demote or edit a dev');
  perform _ok(_try('select admin_set_user(''dev@homecoming.test'', ''Test Dev'', ''dev'', false)') like '%Only a dev%', 'an admin cannot switch a dev off');
  perform admin_set_user('plain.staff@homecoming.test', 'Plain', 'staff', true);
  perform _ok((select role from staff_users where email = 'plain.staff@homecoming.test') = 'staff', 'an admin can still add staff');
  perform _back();
  update staff_users set active = false where email = 'second.dev@homecoming.test';
  perform _as('admin@homecoming.test');
  perform _ok(_try('select admin_delete_user(''second.dev@homecoming.test'')') like '%Only a dev%', 'an admin cannot delete a dev');
  perform _back();
  perform _as('dev@homecoming.test');
  perform _ok((admin_delete_user('second.dev@homecoming.test'))->>'email' = 'second.dev@homecoming.test', 'a dev can delete a dev');
  perform _back();
  -- A dev counts as an admin for the last-admin guard
  update staff_users set active = false where role = 'admin' and email <> 'dev@homecoming.test';
  perform _ok(true, 'with a dev active, the last admin can be switched off');
  update staff_users set active = true where email = 'admin@homecoming.test';
  raise notice 'DEV ROLE CHECKS PASSED';
end $t$;

-- Hub login (migration 15)
do $t$
declare u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); r jsonb; fk int;
begin
  perform _ok((select count(*) from pg_constraint where conrelid = 'staff_users'::regclass and contype = 'f' and confrelid = 'auth.users'::regclass) = 0,
              'staff_users no longer points at auth.users');
  insert into staff_users (email, display_name, role, active) values ('hub.person@homecoming.test', 'Hub Person', 'volunteer', true);
  -- a hub user that does not exist in this project's auth.users links by the email in the token
  perform _as_token(u1, 'hub.person@homecoming.test', 'https://hub.test/auth/v1', true);
  r := whoami();
  perform _ok(r->>'role' = 'volunteer' and (r->>'active')::boolean, 'a hub token with a listed, verified email signs in');
  perform _back();
  perform _ok((select auth_user_id from staff_users where email = 'hub.person@homecoming.test') = u1, 'the hub user id is stored as the link');
  perform _as_token(u1, 'hub.person@homecoming.test', 'https://hub.test/auth/v1', true);
  perform _ok(is_active_staff(), 'the link makes the person active staff for every policy');
  perform _back();
  -- the same email arriving with another hub user id relinks
  perform _as_token(u2, 'hub.person@homecoming.test', 'https://hub.test/auth/v1', true);
  perform _ok(whoami()->>'role' = 'volunteer', 'a changed hub user id relinks');
  perform _back();
  perform _ok((select auth_user_id from staff_users where email = 'hub.person@homecoming.test') = u2, 'the new id replaced the old link');
  -- refusals
  perform _as_token(u1, 'hub.person@homecoming.test', 'https://evil.test/auth/v1', true);
  perform _ok(whoami() is null, 'a token from another issuer is refused');
  perform _back();
  perform _as_token(u1, 'hub.person@homecoming.test', 'https://hub.test/auth/v1', false);
  perform _ok(whoami() is null, 'an unverified email is refused');
  perform _back();
  perform _as_token(u1, 'nobody@homecoming.test', 'https://hub.test/auth/v1', true);
  perform _ok(whoami() is null, 'an email that is not on the list is refused');
  perform _back();
  update event_settings set hub_issuer = null;
  perform _as_token(u2, 'hub.person@homecoming.test', 'https://hub.test/auth/v1', true);
  perform _ok(whoami() is null, 'with no hub issuer set, nobody gets in');
  perform _back();
  update event_settings set hub_issuer = 'https://hub.test/auth/v1';
  update staff_users set active = false where email = 'hub.person@homecoming.test';
  perform _as_token(u2, 'hub.person@homecoming.test', 'https://hub.test/auth/v1', true);
  perform _ok((whoami()->>'active')::boolean = false, 'a switched-off person is told so');
  perform _back();
  raise notice 'MIGRATION 15 CHECKS PASSED';
end $t$;

-- Bulk user import (migration 16)
do $t$
declare r jsonb; before_n int; e text;
begin
  perform _as('admin@homecoming.test');
  r := admin_import_users('[{"email":"New.One@Homecoming.test","name":"New One","role":"staff"},{"email":"new.two@homecoming.test"}]'::jsonb);
  perform _back();
  perform _ok((r->>'added')::int = 2 and (r->>'updated')::int = 0, 'two new people are added');
  perform _ok((select role::text from staff_users where email = 'new.one@homecoming.test') = 'staff', 'the email is lowercased and the role kept');
  perform _ok((select role::text from staff_users where email = 'new.two@homecoming.test') = 'volunteer', 'a blank role means volunteer');
  perform _as('admin@homecoming.test');
  r := admin_import_users('[{"email":"new.one@homecoming.test","name":"New One","role":"staff"},{"email":"new.two@homecoming.test","name":"Two","role":"volunteer"}]'::jsonb);
  perform _back();
  perform _ok((r->>'unchanged')::int = 1 and (r->>'updated')::int = 1, 'a repeat leaves the same person alone and updates a changed name');
  perform _ok((select display_name from staff_users where email = 'new.two@homecoming.test') = 'Two', 'the name was updated');
  update staff_users set active = false where email = 'new.two@homecoming.test';
  perform _as('admin@homecoming.test');
  r := admin_import_users('[{"email":"new.two@homecoming.test","role":"volunteer"}]'::jsonb);
  perform _back();
  perform _ok((select active from staff_users where email = 'new.two@homecoming.test') and (select display_name from staff_users where email = 'new.two@homecoming.test') = 'Two',
              'a switched-off person is switched back on and keeps their name');
  -- refusals change nothing
  select count(*) into before_n from staff_users;
  perform _as('admin@homecoming.test');
  e := _try($q$select admin_import_users('[{"email":"ok.person@homecoming.test"},{"email":"not-an-email"}]'::jsonb)$q$);
  perform _back();
  perform _ok(e like 'Row 2%valid email%' and (select count(*) from staff_users) = before_n, 'a bad row is named and nothing is added');
  perform _as('admin@homecoming.test');
  perform _ok(_try($q$select admin_import_users('[{"email":"a@homecoming.test"},{"email":"A@homecoming.test"}]'::jsonb)$q$) like '%twice%', 'a repeated email is refused');
  perform _ok(_try($q$select admin_import_users('[{"email":"a@homecoming.test","role":"boss"}]'::jsonb)$q$) like '%role must be%', 'an unknown role is refused');
  perform _ok(_try($q$select admin_import_users('[{"email":"a@homecoming.test","role":"dev"}]'::jsonb)$q$) like '%only a dev%', 'an admin cannot add a dev');
  perform _ok(_try($q$select admin_import_users('[{"email":"dev@homecoming.test","role":"staff"}]'::jsonb)$q$) like '%only a dev%', 'an admin cannot change a dev');
  perform _ok(_try($q$select admin_import_users('[{"email":"admin@homecoming.test","role":"volunteer"}]'::jsonb)$q$) like '%own role%', 'an admin cannot change their own role');
  perform _ok(_try($q$select admin_import_users('[]'::jsonb)$q$) like '%no people%', 'an empty list is refused');
  perform _back();
  perform _as('staff@homecoming.test');
  perform _ok(_try($q$select admin_import_users('[{"email":"x@homecoming.test"}]'::jsonb)$q$) is not null, 'staff cannot import people');
  perform _back();
  perform _as('dev@homecoming.test');
  r := admin_import_users('[{"email":"new.dev@homecoming.test","role":"dev"}]'::jsonb);
  perform _back();
  perform _ok((r->>'added')::int = 1, 'a dev can add a dev');
  raise notice 'MIGRATION 16 CHECKS PASSED';
end $t$;


-- Migration 17: party_state grants, push_batch cap, admin_set_gate_count gone.
do $t$
declare big jsonb; e text; r jsonb;
begin
  perform _ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon'), 'anon holds no privilege on any table or view');
  perform _ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name = 'party_state' and grantee = 'authenticated' and privilege_type <> 'SELECT'), 'signed-in users can only read party_state');
  perform _ok(has_table_privilege('authenticated', 'party_state', 'select'), 'signed-in users can read party_state');
  perform _ok(to_regprocedure('admin_set_gate_count(int)') is null, 'the old gate count function is gone');
  select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'type', 'nothing')) into big from generate_series(1, 201);
  perform _as('volunteer1@homecoming.test');
  e := _try('select push_batch(' || quote_literal(big::text) || '::jsonb)');
  perform _ok(e like '%200 at most%', 'a batch of 201 is refused');
  perform _ok(_try('select push_batch(''{"a":1}''::jsonb)') like '%must be a list%', 'a batch that is not a list is refused');
  select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'type', 'nothing')) into big from generate_series(1, 200);
  r := push_batch(big);
  perform _back();
  perform _ok(jsonb_array_length(r) = 200, 'a batch of 200 is processed');
  raise notice 'MIGRATION 17 CHECKS PASSED';
end $t$;

-- Migration 18: whoami trusts the server-set sign-in provider, not the user-writable user_metadata.
do $t$
declare r jsonb; uid uuid := (select id from auth.users where email = 'volunteer1@homecoming.test'); evil uuid := gen_random_uuid();
begin
  perform _as_token(uid, 'volunteer1@homecoming.test', 'https://hub.test/auth/v1', true, 'google');
  perform _ok(whoami() is not null, 'a Google sign-in with a listed email still gets in');
  perform _back();
  perform _as_token(evil, 'volunteer1@homecoming.test', 'https://hub.test/auth/v1', true, 'email');
  perform _ok(whoami() is null, 'an email/password hub account claiming a listed email (user_metadata says verified) is refused');
  perform _ok(_try('select push_batch(''[]''::jsonb)') is not null, 'and cannot call push_batch');
  perform _back();
  perform _as_token(evil, 'volunteer1@homecoming.test', 'https://hub.test/auth/v1', true, null);
  perform _ok(whoami() is null, 'a token with no app_metadata provider is refused');
  perform _back();
  reset role;
  perform _ok((select auth_user_id from staff_users where email = 'volunteer1@homecoming.test') = uid, 'the refused attempts did not take over the staff row');
  perform _back();
  raise notice 'MIGRATION 18 CHECKS PASSED';
end $t$;

-- Migration 19: input guards found in the QA pass.
do $t$
declare n0 int; pid uuid; i int; e text; r jsonb;
begin
  select count(*) into n0 from parties where deleted_at is null;
  select id into pid from parties where deleted_at is null order by pass_code limit 1;
  perform _as('admin@homecoming.test');
  -- a null list must not slip past the "no guests" check (it used to, and with replace on it retired every guest)
  perform _ok(_try('select admin_import_guests(''x.csv'', null, true)') like '%no guests%', 'a null guest list is refused');
  perform _ok(_try('select admin_import_guests(''x.csv'', null, false)') like '%no guests%', 'a null guest list is refused, replace off too');
  perform _back();
  perform _ok((select count(*) from parties where deleted_at is null) = n0, 'and no guest was retired');
  perform _as('volunteer1@homecoming.test');
  -- heartbeat: a phone with a wrong clock, long text, negative count, and many device ids
  perform device_heartbeat(gen_random_uuid(), repeat('x', 5000), -7, repeat('y', 5000), '3000-01-01');
  perform device_heartbeat(gen_random_uuid(), 'G', 1, '1', '1970-01-01');
  for i in 1..30 loop perform device_heartbeat(gen_random_uuid(), 'G', 1, '1', now()); end loop;
  perform _back();
  perform _ok(not exists (select 1 from device_status where length(counter) > 60 or length(app_version) > 60 or pending_count < 0), 'heartbeat text is cut short and the count is never negative');
  perform _ok((select count(*) from device_status where user_id = (select id from staff_users where email = 'volunteer1@homecoming.test')) <= 20, 'one person keeps at most 20 device rows');
  perform _as('admin@homecoming.test');
  perform _ok(_try(format('select update_party(%L, ''{"lead_name":"   "}'', ''x'')', pid)) like '%name%', 'a blank name is refused');
  perform _ok(_try(format('select update_party(%L, jsonb_build_object(''lead_name'', repeat(''x'', 201)), ''x'')', pid)) like '%name%', 'a 201-letter name is refused');
  perform _ok(_try(format('select update_party(%L, ''{"lead_name":"Renamed Guest"}'', ''x'')', pid)) is null, 'a normal rename still works');
  perform _back();
  -- on-spot guests: bounds on the text a phone can send
  perform _as('volunteer1@homecoming.test');
  for i in 1..5 loop
    r := push_batch(jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type', 'party', 'payload', jsonb_build_object(
      'party', jsonb_build_object('id', gen_random_uuid(), 'passCode', 'GH26-BND' || i, 'qrToken', 'tok-bnd' || i,
        'leadName', case i when 1 then repeat('x', 5000) when 2 then ' ' else 'Bounds Guest' end, 'batchYear', 2010,
        'school', case i when 3 then repeat('s', 500) else 'School of Science' end, 'course', case i when 4 then repeat('c', 500) else 'B.Tech' end,
        'spouse', 'no', 'children', 0, 'parking', 'none'),
      'contact', jsonb_build_object('mobile', '9000010' || lpad(i::text, 3, '0'), 'email', case i when 5 then 'not an email' else null end)))));
    perform _ok(r->0->>'status' = 'rejected', 'on-spot guest ' || i || ' with out-of-bounds text is refused (' || coalesce(r->0->>'reason', '') || ')');
  end loop;
  r := push_batch(jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type', 'party', 'payload', jsonb_build_object(
    'party', jsonb_build_object('id', gen_random_uuid(), 'passCode', 'GH26-BNDOK', 'qrToken', 'tok-bndok', 'leadName', 'Bounds Fine', 'batchYear', 2010,
      'school', 'School of Science', 'course', 'B.Tech', 'spouse', 'no', 'children', 0, 'parking', 'none'),
    'contact', jsonb_build_object('mobile', '9000010999', 'email', 'fine@example.com')))));
  perform _ok(r->0->>'status' = 'accepted', 'a normal on-spot guest is still accepted');
  perform _back();
  raise notice 'MIGRATION 19 CHECKS PASSED';
end $t$;

-- Migration 20: the pass prefix is a setting.
do $t$
declare s jsonb; r jsonb; e text;
begin
  perform _as('volunteer1@homecoming.test'); s := get_settings(); perform _back();
  perform _ok(s->>'passPrefix' = 'GH26', 'get_settings gives the pass prefix (GH26 until it is changed)');
  e := _try($q$update event_settings set pass_prefix = 'gh 26'$q$);
  perform _ok(e like '%pass_prefix%', 'a prefix with lowercase letters or spaces is refused');
  update event_settings set pass_prefix = 'HC27';
  perform _as('admin@homecoming.test');
  r := admin_import_guests('prefix.csv', jsonb_build_array(jsonb_build_object('name', 'Prefix Guest', 'batchYear', 2001, 'school', 'School of Law',
    'department', 'Law', 'course', 'LL.B', 'mobile', '+91 9000020001', 'email', 'prefix.guest@example.com', 'spouse', 'no', 'children', 0, 'parking', 'none')), false);
  perform _back();
  perform _ok((select pass_code ~ '^HC27-[2-9A-HJKMNP-TV-Z]{5}$' from parties where lead_name = 'Prefix Guest'), 'new pass codes start with the configured prefix');
  perform _as('volunteer1@homecoming.test'); s := get_settings(); perform _back();
  perform _ok(s->>'passPrefix' = 'HC27', 'get_settings follows a changed prefix');
  update event_settings set pass_prefix = 'GH26';
  raise notice 'MIGRATION 20 CHECKS PASSED';
end $t$;

-- Migration 21: parents, and kids and parents added at the door.
do $t$
declare
  r jsonb; reg uuid := '00000000-0000-0000-0000-0000000000d1'; big uuid := '00000000-0000-0000-0000-0000000000d2';
  d3 uuid := gen_random_uuid(); e1 jsonb; cols text;
begin
  select string_agg(column_name, ',' order by ordinal_position) into cols from information_schema.columns where table_name = 'party_state' and column_name like '%parents';
  perform _ok(cols = 'security_parents,entry_parents,dinner_parents,verification_parents', 'party_state carries parents per stage');
  insert into parties (id, pass_code, qr_token, lead_name, batch_year, spouse, children) values
    (reg, 'GH26-M21A', 'tok-m21a', 'Door One', 2004, 'no', 1),
    (big, 'GH26-M21B', 'tok-m21b', 'Door Big', 2005, 'no', 6);
  update event_settings set security_step = false, campus_code = 'VSKP', campus_name = 'Visakhapatnam';

  -- A volunteer (first stage = Event check-in at this campus)
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(reg, 'entry', 1, 0, 1, null, d3)));
  perform _ok(r->0->>'status' = 'accepted', 'a volunteer checks in what the list says with no reason');
  r := push_batch(jsonb_build_array(_evc(reg, 'entry', 0, 0, 1, null, d3)));
  perform _ok(r->0->>'reason' like 'A reason is required%', 'a volunteer adding a kid above the list without a reason is refused');
  r := push_batch(jsonb_build_array(_evc(reg, 'entry', 0, 0, 0, null, d3, 0, '{"parents":1,"qty":1}')));
  perform _ok(r->0->>'reason' like 'A reason is required%', 'a volunteer adding a parent without a reason is refused');
  r := push_batch(jsonb_build_array(_evc(reg, 'entry', 0, 0, 1, null, d3, 0, '{"reason":"no"}')));
  perform _ok(r->0->>'reason' like 'A reason is required%', 'a reason under 3 letters does not count');
  r := push_batch(jsonb_build_array(_evc(reg, 'entry', 0, 0, 2, null, d3, 0, '{"reason":"Guest brought family"}')));
  perform _ok(r->0->>'status' = 'accepted', 'a volunteer takes the kids up to 3 with a reason');
  r := push_batch(jsonb_build_array(_evc(reg, 'entry', 0, 0, 1, null, d3, 0, '{"reason":"Guest brought family"}')));
  perform _ok(r->0->>'reason' like 'Only 3 kids on this pass%', 'a fourth kid is refused for a volunteer (the limit is on the stage total, not per scan)');
  r := push_batch(jsonb_build_array(_evc(reg, 'entry', 0, 0, 0, null, d3, 0, '{"parents":2,"qty":2,"reason":"Guest brought family"}')));
  perform _ok(r->0->>'status' = 'accepted', 'a volunteer takes 2 parents with a reason');
  r := push_batch(jsonb_build_array(_evc(reg, 'entry', 0, 0, 0, null, d3, 0, '{"parents":1,"qty":1,"reason":"Guest brought family"}')));
  perform _ok(r->0->>'reason' like 'Only 2 parents on this pass%', 'a third parent is refused for a volunteer');
  r := push_batch(jsonb_build_array(_evc(reg, 'entry', 0, 0, 0, null, d3, 0, '{"parents":-1,"qty":-1}')));
  perform _ok(r->0->>'reason' like '%Invalid%', 'negative parents are refused');
  -- a pass registered with 6 kids keeps its 6 (the limit is the larger of the two); it needs no reason up to 6
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 1, 0, 6, null, d3)));
  perform _ok(r->0->>'status' = 'accepted', 'a pass registered with 6 kids can bring 6 with no reason');
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 0, 0, 1, null, d3, 0, '{"reason":"Guest brought family"}')));
  perform _ok(r->0->>'reason' like 'Only 6 kids on this pass%', 'but no more than 6 for a volunteer');
  -- an older phone (head count only) cannot go above the list
  r := push_batch(jsonb_build_array(_ev(reg, 'entry', 1, null, d3)));
  perform _ok(r->0->>'reason' is not null and r->0->>'status' = 'rejected', 'a heads-only scan cannot add kids or parents');
  perform _back();
  perform _ok((select entry_kids = 3 and entry_parents = 2 and headcount = 6 from party_state where party_id = reg), 'party_state counts kids and parents, and headcount includes them');
  perform _ok((select reason = 'Guest brought family' from scan_events where party_id = reg and n_parents = 2), 'the reason is kept on the scan');

  -- Staff are held to the same limit and the same reason rule
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 0, 0, 0, null, d3, 0, '{"parents":1,"qty":1}')));
  perform _ok(r->0->>'reason' like 'A reason is required%', 'a volunteer also gives a reason for a parent');
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 0, 0, 0, null, d3, 0, '{"parents":3,"qty":3,"reason":"Registered late"}')));
  perform _ok(r->0->>'reason' like 'Only 2 parents on this pass%', 'a volunteer stops at 2 parents');
  perform _back();

  -- An admin: up to 50, no reason
  perform _as('admin@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 0, 0, 20, null, d3, 0, '{"parents":30,"qty":50}')));
  perform _ok(r->0->>'status' = 'accepted', 'an admin adds kids and parents above the list with no reason');
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 0, 0, 0, null, d3, 0, '{"parents":21,"qty":21}')));
  perform _ok(r->0->>'reason' like 'Only 50 parents on this pass%', 'an admin is stopped at 50 parents');
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 0, 0, 25, null, d3)));
  perform _ok(r->0->>'reason' like 'Only 50 kids on this pass%', 'an admin is stopped at 50 kids');
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 0, 0, 24, null, d3, 0, '{"parents":20,"qty":44}')));
  perform _ok(r->0->>'status' = 'accepted', 'an admin can fill up to exactly 50');
  perform _back();
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 0, 0, 0, null, d3, 0, '{"parents":1,"qty":1,"reason":"Guest brought family"}')));
  perform _ok(r->0->>'reason' like 'Only 2 parents on this pass%', 'what an admin counted does not widen the volunteer limit (' || coalesce(r->0->>'reason', 'none') || ')');
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 0, 0, 0, null, d3, 0, '{"spouse":0,"qty":0}')));
  perform _ok(r->0->>'reason' like '%Nobody%', 'an admin''s larger totals do not turn a volunteer''s empty scan into a limit error');
  perform _back();

  -- Later stages are capped by the stage before, parents included
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(reg, 'dinner', 1, 0, 2, null, d3, 0, '{"parents":2,"qty":5}')));
  perform _ok(r->0->>'status' = 'accepted', 'dinner takes parents the event check-in counted, with no reason');
  r := push_batch(jsonb_build_array(_evc(reg, 'dinner', 0, 0, 0, null, d3, 0, '{"parents":1,"qty":1}')));
  perform _ok(r->0->>'reason' like 'Only 2 parents through Event check-in%', 'dinner cannot count more parents than the event check-in');
  perform _back();
  perform _as('admin@homecoming.test');
  e1 := _ev(reg, 'entry', 0, null, d3, 0, jsonb_build_object('action', 'void', 'voidsEventId', (select id from scan_events where party_id = reg and n_parents = 2 and checkpoint = 'entry' and action = 'pass'), 'reason', 'oops', 'method', 'staff'));
  r := push_batch(jsonb_build_array(e1));
  perform _ok(r->0->>'reason' like 'Undo Dinner first%', 'parents at the event check-in cannot be undone while dinner counts them');
  perform _back();

  -- Same rule where security is the first stage (BLR)
  update event_settings set security_step = true, campus_code = 'BLR', campus_name = 'Bengaluru';
  insert into parties (id, pass_code, qr_token, lead_name, batch_year, spouse, children) values
    ('00000000-0000-0000-0000-0000000000d3', 'GH26-M21C', 'tok-m21c', 'Door Blr', 2006, 'no', 0);
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc('00000000-0000-0000-0000-0000000000d3', 'security', 1, 0, 0, null, d3, 0, '{"parents":2,"qty":3,"reason":"Registered late"}')));
  perform _ok(r->0->>'status' = 'accepted', 'at security (BLR) a volunteer adds parents with a reason');
  r := push_batch(jsonb_build_array(_evc('00000000-0000-0000-0000-0000000000d3', 'entry', 1, 0, 0, null, d3, 0, '{"parents":3,"qty":4}')));
  perform _ok(r->0->>'reason' like 'Only 2 parents through Security%', 'event check-in cannot count more parents than security');
  perform _back();
  update event_settings set security_step = false, campus_code = 'VSKP', campus_name = 'Visakhapatnam';

  -- Privileges stay as migration 17 left them
  perform _ok(not has_table_privilege('authenticated', 'public.party_state', 'INSERT') and has_table_privilege('authenticated', 'public.party_state', 'SELECT')
              and not has_table_privilege('anon', 'public.party_state', 'SELECT'), 'party_state is still SELECT-only for signed-in users');
  perform _ok((select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = '_stage_totals' and pg_get_function_arguments(oid) like '%'
              and has_function_privilege('authenticated', oid, 'execute')) = 0, 'the stage totals helper is still closed to signed-in users');
  raise notice 'MIGRATION 21 CHECKS PASSED';
end $t$;

-- Migration 22: parents on the guest list, and the audit log's kinds.
do $t$
declare
  r jsonb; d4 uuid := gen_random_uuid(); one uuid := '00000000-0000-0000-0000-0000000000e1'; two uuid := '00000000-0000-0000-0000-0000000000e2';
  e text; found boolean;
begin
  update event_settings set security_step = false, campus_code = 'VSKP', campus_name = 'Visakhapatnam';
  insert into parties (id, pass_code, qr_token, lead_name, batch_year, spouse, children, parents) values
    (one, 'GH26-M22A', 'tok-m22a', 'Parent One', 2007, 'no', 1, 1),
    (two, 'GH26-M22B', 'tok-m22b', 'Parent Two', 2008, 'yes', 0, 2);
  perform _ok((select party_size = 3 from parties where id = one) and (select party_size = 4 from parties where id = two), 'party_size counts registered parents');
  e := _try($q$insert into parties (id, pass_code, qr_token, lead_name, batch_year, parents) values (gen_random_uuid(), 'GH26-M22X', 'tok-m22x', 'Too Many', 2007, 11)$q$);
  perform _ok(e like '%parents%', 'a row with 11 parents is refused by the table (the guest list and on-spot form hold 0 to 2 themselves; an admin raise goes to 10)  (' || coalesce(e, 'no error') || ')');
  perform _ok(not has_table_privilege('authenticated', 'public.party_state', 'INSERT') and has_table_privilege('authenticated', 'public.party_state', 'SELECT'), 'party_state is still SELECT-only after the re-create');

  -- Check-in: what the list registered needs no reason; above it needs one, up to 2 for a volunteer
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(two, 'entry', 1, 1, 0, null, d4, 0, '{"parents":2,"qty":4}')));
  perform _ok(r->0->>'status' = 'accepted', 'a registered party of alumnus, spouse and 2 parents checks in with no reason');
  r := push_batch(jsonb_build_array(_evc(one, 'entry', 1, 0, 1, null, d4, 0, '{"parents":1,"qty":3}')));
  perform _ok(r->0->>'status' = 'accepted', 'one registered parent needs no reason');
  r := push_batch(jsonb_build_array(_evc(one, 'entry', 0, 0, 0, null, d4, 0, '{"parents":1,"qty":1}')));
  perform _ok(r->0->>'reason' like 'A reason is required%', 'a second parent above the list needs a reason');
  r := push_batch(jsonb_build_array(_evc(one, 'entry', 0, 0, 0, null, d4, 0, '{"parents":1,"qty":1,"reason":"Guest brought family"}')));
  perform _ok(r->0->>'status' = 'accepted', 'and is taken with a reason');
  r := push_batch(jsonb_build_array(_evc(one, 'entry', 0, 0, 0, null, d4, 0, '{"parents":1,"qty":1,"reason":"Guest brought family"}')));
  perform _ok(r->0->>'reason' like 'Only 2 parents on this pass%', 'a third parent is refused for a volunteer');
  perform _back();

  -- Update cannot touch parents; import and on-spot are bounded
  perform _as('admin@homecoming.test');
  perform _ok(_try('select update_party(''' || one || ''', ''{"parents": 2}''::jsonb, ''fix'')') like '%only be raised by an admin%', 'staff cannot change the registered parents');
  perform _back();
  perform _as('admin@homecoming.test');
  r := admin_import_guests('parents.csv', jsonb_build_array(jsonb_build_object('name', 'Import Parents', 'batchYear', 2001, 'school', 'School of Law',
    'mobile', '+91 9000030001', 'spouse', 'no', 'children', 1, 'parents', 2, 'parking', 'none')), false);
  perform _ok((select parents = 2 and party_size = 4 from parties where lead_name = 'Import Parents'), 'the guest list import takes parents');
  e := _try($q$select admin_import_guests('bad.csv', jsonb_build_array(jsonb_build_object('name', 'Bad Parents', 'batchYear', 2001, 'mobile', '9000030002', 'parents', 3)), false)$q$);
  perform _ok(e like '%parents must be a number from 0 to 2%', 'an import with 3 parents is refused');
  perform _ok((select bool_and(x ? 'parents') from jsonb_array_elements(admin_export_passes()) x), 'the pass export carries parents');
  found := exists (select 1 from jsonb_array_elements(audit_feed(200)->'entries') x
                   where x->>'kind' = 'checkin' and x->'extra'->>'parents' = '2' and x->'extra'->>'spouse' = '1');
  perform _ok(found, 'the audit feed says who came on a check-in: alumnus, spouse, kids and parents');
  found := exists (select 1 from jsonb_array_elements(audit_feed(200)->'entries') x where x->>'kind' = 'checkin' and x->>'reason' = 'Guest brought family');
  perform _ok(found, 'and keeps the reason for adding above the list');
  perform _back();

  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type', 'party', 'payload', jsonb_build_object(
    'party', jsonb_build_object('id', gen_random_uuid(), 'passCode', 'GH26-M22C', 'qrToken', 'tok-m22c', 'leadName', 'Spot Parents', 'batchYear', 2010,
      'school', 'School of Science', 'course', 'B.Tech', 'spouse', 'no', 'children', 3, 'parents', 3, 'parking', 'none'),
    'contact', jsonb_build_object('mobile', '9000030003', 'email', null)))));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like 'Parents: 0 to 2%', 'an on-spot guest with 3 parents is refused');
  r := push_batch(jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type', 'party', 'payload', jsonb_build_object(
    'party', jsonb_build_object('id', gen_random_uuid(), 'passCode', 'GH26-M22D', 'qrToken', 'tok-m22d', 'leadName', 'Spot Kids', 'batchYear', 2010,
      'school', 'School of Science', 'course', 'B.Tech', 'spouse', 'no', 'children', 4, 'parents', 0, 'parking', 'none'),
    'contact', jsonb_build_object('mobile', '9000030004', 'email', null)))));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like 'Kids: 0 to 3%', 'an on-spot guest with 4 kids is refused');
  r := push_batch(jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type', 'party', 'payload', jsonb_build_object(
    'party', jsonb_build_object('id', gen_random_uuid(), 'passCode', 'GH26-M22E', 'qrToken', 'tok-m22e', 'leadName', 'Spot Fine', 'batchYear', 2010,
      'school', 'School of Science', 'course', 'B.Tech', 'spouse', 'no', 'children', 3, 'parents', 2, 'parking', 'none'),
    'contact', jsonb_build_object('mobile', '9000030005', 'email', null)))));
  perform _ok(r->0->>'status' = 'accepted', 'an on-spot guest with 3 kids and 2 parents is accepted');
  perform _back();
  perform _ok((select parents = 2 and party_size = 6 from parties where lead_name = 'Spot Fine'), 'and keeps its parents');
  raise notice 'MIGRATION 22 CHECKS PASSED';
end $t$;

-- Migration 23: a staff account only looks at Stats.
do $t$
declare r jsonb; pid uuid := '00000000-0000-0000-0000-0000000000f1'; e text;
begin
  update event_settings set security_step = false, campus_code = 'VSKP', campus_name = 'Visakhapatnam';
  insert into parties (id, pass_code, qr_token, lead_name, batch_year, spouse, children) values (pid, 'GH26-M23A', 'tok-m23a', 'Stats Only', 2005, 'no', 1);
  insert into party_contacts (party_id, mobile) values (pid, '+91 9000040001');
  perform _as('staff@homecoming.test');
  e := _try(format('select push_batch(%L::jsonb)', jsonb_build_array(_evc(pid, 'entry', 1, 0, 0, null, gen_random_uuid()))::text));
  perform _ok(e like '%Staff can only view Stats%', 'a staff account cannot send scans (' || coalesce(e, 'no error') || ')');
  perform _ok(_try('select get_party_contact(''' || pid || ''')') like '%not authorised%', 'staff cannot open a guest''s contact');
  perform _ok(_try('select update_party(''' || pid || ''', ''{"lead_name":"Changed"}'', ''x'')') like '%not authorised%', 'staff cannot edit a guest');
  perform _ok(_try('select resolve_review(''' || pid || ''', ''Different person'')') like '%not authorised%', 'staff cannot clear a review flag');
  perform _ok(_try('select admin_set_counter_count(''gate'', 3)') like '%not authorised%', 'staff cannot set the gate count');
  perform _ok(_try('select admin_list_devices()') like '%not authorised%', 'staff cannot list devices');
  perform _ok((select count(*) from parties) > 0 and (select count(*) from checkpoints) > 0, 'staff can still read the guest list, which Stats is worked out from');
  perform _ok(get_snapshot(0, 0, 10) is not null, 'staff can still sync the roster');
  perform _back();
  perform _as('admin@homecoming.test');
  perform _ok(get_party_contact(pid)->>'mobile' like '+91%', 'an admin can still open a contact');
  perform _ok(_try('select update_party(''' || pid || ''', ''{"lead_name":"Changed"}'', ''Fix'')') is null, 'an admin can still edit a guest');
  perform _back();
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(pid, 'entry', 1, 0, 0, null, gen_random_uuid())));
  perform _ok(r->0->>'status' = 'accepted', 'a volunteer can still scan');
  perform _back();
  raise notice 'MIGRATION 23 CHECKS PASSED';
end $t$;

-- Migration 24: a spouse can be added at the door.
do $t$
declare r jsonb; reg uuid := '00000000-0000-0000-0000-0000000000f2'; d uuid := gen_random_uuid();
begin
  update event_settings set security_step = false, campus_code = 'VSKP', campus_name = 'Visakhapatnam';
  insert into parties (id, pass_code, qr_token, lead_name, batch_year, spouse, children) values (reg, 'GH26-M24A', 'tok-m24a', 'No Spouse', 2006, 'no', 0);
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(reg, 'entry', 1, 1, 0, null, d, 0, '{"spouse":1}')));
  perform _ok(r->0->>'reason' like 'A reason is required%', 'a volunteer adding a spouse who is not on the list needs a reason');
  r := push_batch(jsonb_build_array(_evc(reg, 'entry', 1, 1, 0, null, d, 0, '{"reason":"Guest brought spouse"}')));
  perform _ok(r->0->>'status' = 'accepted', 'a volunteer can add one spouse above the list with a reason');
  r := push_batch(jsonb_build_array(_evc(reg, 'entry', 0, 1, 0, null, d, 0, '{"reason":"Guest brought spouse"}')));
  perform _ok(r->0->>'reason' like 'Only 1 spouse on this pass%', 'a second spouse is refused');
  r := push_batch(jsonb_build_array(_evc(reg, 'dinner', 1, 1, 0, null, d)));
  perform _ok(r->0->>'status' = 'accepted', 'dinner takes the spouse the event check-in counted');
  perform _ok((select entry_spouse = 1 and dinner_spouse = 1 from party_state where party_id = reg), 'party_state counts the added spouse');
  perform _back();
  perform _as('admin@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(reg, 'entry', 0, 1, 0, null, gen_random_uuid())));
  perform _ok(r->0->>'reason' like 'Only 1 spouse on this pass%', 'an admin is held to one added spouse too (more come from Add to party)');
  perform _back();
  raise notice 'MIGRATION 24 CHECKS PASSED';
end $t$;

-- Migration 25: Add to party can add parents.
do $t$
declare pid uuid := '00000000-0000-0000-0000-0000000000f3';
begin
  insert into parties (id, pass_code, qr_token, lead_name, batch_year, spouse, children) values (pid, 'GH26-M25A', 'tok-m25a', 'Raise Me', 2007, 'no', 0);
  perform _as('admin@homecoming.test');
  perform _ok(_try('select admin_raise_party(''' || pid || ''', 0, 11, 0, ''Too many'')') like '%10 parents at most%', 'a party cannot be raised past 10 parents');
  perform admin_raise_party(pid, 0, 10, 0, 'Whole family');
  perform _ok((select parents = 10 from parties where id = pid), 'an admin can raise parents above the 2 a guest list holds');
  perform _ok(_try('select admin_raise_party(''' || pid || ''', 0, 1, 0, ''One more'')') like '%10 parents at most%', 'the tenth parent is the last');
  perform _back();
  raise notice 'MIGRATION 25 CHECKS PASSED';
end $t$;

-- Migration 26: notes about a guest, collected at Event check-in.
do $t$
declare r jsonb; e text; pid uuid := '00000000-0000-0000-0000-0000000000f4'; d jsonb; ex jsonb;
begin
  insert into parties (id, pass_code, qr_token, lead_name, batch_year, spouse, children) values (pid, 'GH26-M26A', 'tok-m26a', 'Details Guest', 2003, 'no', 0);
  perform _as('volunteer1@homecoming.test');
  perform _ok(_try('select * from party_details') like 'permission denied%', 'nobody can read party_details directly');
  r := push_batch(jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type', 'details', 'payload', jsonb_build_object('partyId', pid, 'location', ' Pune ', 'organisation', 'Acme', 'designation', '', 'note', ''))));
  perform _ok(r->0->>'status' = 'accepted', 'a volunteer can save details');
  r := push_batch(jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type', 'details', 'payload', jsonb_build_object('partyId', pid, 'location', '', 'organisation', '', 'designation', 'Manager', 'note', 'Met at the stage'))));
  perform _ok(r->0->>'status' = 'accepted', 'a later save adds to the first');
  r := push_batch(jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type', 'details', 'payload', jsonb_build_object('partyId', pid, 'location', '', 'organisation', '', 'designation', '', 'note', ''))));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like 'Nothing to save%', 'a save with every field empty is refused');
  r := push_batch(jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type', 'details', 'payload', jsonb_build_object('partyId', pid, 'note', repeat('x', 501)))));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like 'A note is too long%', 'a note over 500 letters is refused');
  r := push_batch(jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type', 'details', 'payload', jsonb_build_object('partyId', gen_random_uuid(), 'note', 'x'))));
  perform _ok(r->0->>'status' = 'rejected' and r->0->>'reason' like 'Unknown guest%', 'details for an unknown guest are refused');
  perform _ok(_try('select get_party_details(''' || pid || ''')') like '%not authorised%', 'a volunteer cannot read details');
  perform _back();
  perform _as('staff@homecoming.test');
  e := _try(format('select push_batch(%L::jsonb)', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type', 'details', 'payload', jsonb_build_object('partyId', pid, 'note', 'x')))::text));
  perform _ok(e like '%Staff can only view Stats%', 'a staff account cannot save details');
  perform _ok(_try('select get_party_details(''' || pid || ''')') like '%not authorised%', 'staff cannot read details');
  perform _back();
  perform _as('admin@homecoming.test');
  d := get_party_details(pid);
  perform _ok(d->>'location' = 'Pune' and d->>'organisation' = 'Acme' and d->>'designation' = 'Manager' and d->>'note' = 'Met at the stage', 'an admin reads the merged details, trimmed');
  perform _ok(d->>'by' is not null and (d->>'at')::bigint > 0, 'the details say who saved them last and when');
  perform _ok(get_party_details(gen_random_uuid()) is null, 'a guest with no details gives null');
  ex := admin_export_passes();
  perform _ok((select bool_and(x ? 'location' and x ? 'organisation' and x ? 'designation' and x ? 'note') from jsonb_array_elements(ex) x), 'the pass export carries the details columns');
  perform _ok((select x->>'designation' from jsonb_array_elements(ex) x where x->>'pass_code' = 'GH26-M26A') = 'Manager', 'the export has this guest''s details');
  perform _back();
  raise notice 'MIGRATION 26 CHECKS PASSED';
end $t$;

-- Migration 27: the Google Sheet copy. sheet_reader can run sheet.copy() and nothing else.
do $t$
declare pid uuid := '00000000-0000-0000-0000-0000000000f5'; j jsonb; g jsonb; who uuid; ev uuid := gen_random_uuid(); denied boolean := false;
begin
  insert into parties (id, pass_code, qr_token, lead_name, batch_year, spouse, children) values (pid, 'GH26-M27A', 'tok-m27a', '=Sheet Guest', 2004, 'yes', 1);
  insert into party_contacts (party_id, mobile, email) values (pid, '9000027000', 'sheet@example.test');
  select id into who from staff_users where email = 'volunteer1@homecoming.test';
  insert into scan_events (id, party_id, checkpoint, qty, n_alumnus, n_spouse, method, actor_id, device_id, client_at)
    values (gen_random_uuid(), pid, 'entry', 2, 1, 1, 'qr', who, gen_random_uuid(), now()),
           (ev, pid, 'dinner', 1, 1, 0, 'qr', who, gen_random_uuid(), now());
  insert into scan_events (id, party_id, checkpoint, action, qty, n_alumnus, voids_event_id, reason, method, actor_id, device_id, client_at)
    values (gen_random_uuid(), pid, 'dinner', 'void', 1, 1, ev, 'Mistake', 'qr', who, gen_random_uuid(), now());

  execute 'set local role sheet_reader';
  j := sheet.copy()::jsonb;
  begin perform 1 from public.party_contacts; exception when insufficient_privilege then denied := true; end;
  execute 'reset role';

  select jsonb_object_agg(col.name, r.row -> (col.i::int - 1)) into g
    from jsonb_array_elements(j->'rows') r(row), jsonb_array_elements_text(j->'columns') with ordinality col(name, i)
    where r.row->>0 = 'GH26-M27A';
  perform _ok((select bool_and(jsonb_array_length(r) = jsonb_array_length(j->'columns')) from jsonb_array_elements(j->'rows') r), 'every sheet row has one value per column');
  perform _ok(jsonb_array_length(j->'rows') = (select count(*) from parties where deleted_at is null), 'the sheet copy holds every current guest and no removed one');
  perform _ok(g->>'Mobile' = '9000027000' and g->>'Email' = 'sheet@example.test' and g->>'Kids' = '1' and g->>'Spouse' = 'yes', 'the sheet copy carries contacts and the party');
  perform _ok(g->>'Event check-in' = '2' and g->>'Event check-in time' is not null, 'the sheet copy carries check-ins with their time');
  perform _ok(g->>'Dinner' = '0' and g->>'Dinner time' is null, 'an undone scan is not in the sheet copy');
  perform _ok(position('tok-m27a' in j::text) = 0, 'the sheet copy holds no QR token');
  perform _ok(denied, 'sheet_reader cannot read a table');
  perform _ok(not exists (select 1 from information_schema.tables where table_schema = 'public'
    and has_table_privilege('sheet_reader', format('%I.%I', table_schema, table_name), 'SELECT')), 'sheet_reader can read no table or view');
  perform _ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('sheet_reader', p.oid, 'execute')
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
      and p.proname not in ('_as', '_as_token', '_back', '_try', '_ok', '_ev', '_evc')), 'sheet_reader can run no function in the public schema');
  perform _ok(not has_schema_privilege('anon', 'sheet', 'usage') and not has_schema_privilege('authenticated', 'sheet', 'usage')
    and not has_function_privilege('anon', 'sheet.copy()', 'execute') and not has_function_privilege('authenticated', 'sheet.copy()', 'execute'),
    'app users, signed in or not, cannot reach the sheet copy');
  raise notice 'MIGRATION 27 CHECKS PASSED';
end $t$;

-- Migration 29: Verification before Security (BLR).
do $t$
declare r jsonb; s jsonb; g uuid := '00000000-0000-0000-0000-000000000291'; d uuid := gen_random_uuid();
begin
  insert into parties (id, pass_code, qr_token, lead_name, batch_year, spouse, children) values (g, 'GH26-M29A', 'tok-m29a', 'Verify One', 2007, 'yes', 2);
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(g, 'verification', 1, 0, 0, null, d)));
  perform _ok(r->0->>'reason' like '%no verification stage%', 'a campus without verification refuses verification scans');
  s := get_settings();
  perform _ok((s->>'verificationStep')::boolean = false, 'get_settings says the verification stage is off');
  perform _back();

  update event_settings set security_step = true, verification_step = true, campus_code = 'BLR', campus_name = 'Bengaluru';
  perform _as('volunteer1@homecoming.test');
  s := get_settings();
  perform _ok((s->>'verificationStep')::boolean, 'get_settings says the verification stage is on');
  r := push_batch(jsonb_build_array(_evc(g, 'security', 1, 0, 0, null, d)));
  perform _ok(r->0->>'reason' like '%not been through Verification%', 'security refuses a guest who is not verified');
  r := push_batch(jsonb_build_array(_evc(g, 'verification', 1, 0, 1, null, d)));
  perform _ok(r->0->>'status' = 'accepted', 'verification accepts part of a party');
  r := push_batch(jsonb_build_array(_evc(g, 'security', 1, 1, 0, null, d)));
  perform _ok(r->0->>'reason' like 'Only 0 spouse through Verification%', 'security cannot count a spouse verification has not');
  r := push_batch(jsonb_build_array(_evc(g, 'security', 1, 0, 1, null, d)));
  perform _ok(r->0->>'status' = 'accepted', 'security takes who verification cleared');
  r := push_batch(jsonb_build_array(_evc(g, 'entry', 1, 0, 1, null, d)));
  perform _ok(r->0->>'status' = 'accepted', 'event check-in follows security as before');
  r := push_batch(jsonb_build_array(_evc(g, 'verification', 0, 0, 2, null, d)));
  perform _ok(r->0->>'reason' like 'A reason is required%', 'kids above the list at verification need a reason from a volunteer');
  perform _back();
  perform _ok((select verification_alumnus = 1 and verification_kids = 1 and security_kids = 1 from party_state where party_id = g), 'party_state counts the verification stage');

  perform _as('admin@homecoming.test');
  r := push_batch(jsonb_build_array(_ev(g, 'verification', 0, null, d, 0, jsonb_build_object('action', 'void', 'voidsEventId',
         (select id from scan_events where party_id = g and checkpoint = 'verification' limit 1), 'reason', 'oops', 'method', 'staff'))));
  perform _ok(r->0->>'reason' like 'Undo Security first%', 'verification cannot be undone while security counts it');
  r := admin_set_counter_count('verification', 3);
  perform _ok(jsonb_array_length(r) = 3 and r->2->>'code' = 'VER-3' and r->2->>'label' = 'Verification 3', 'an admin sets the number of verification counters');
  perform admin_set_counter_count('verification', 2);
  perform _back();

  update event_settings set verification_step = false, security_step = false, campus_code = 'VSKP', campus_name = 'Visakhapatnam';
  raise notice 'MIGRATION 29 CHECKS PASSED';
end $t$;

-- Migration 30: the campus alumni directory.
do $t$
declare r jsonb; a1 int; a2 int; a3 int; e text; mine text := (select campus_code from event_settings); other text;
begin
  other := case when mine = 'HYD' then 'BLR' else 'HYD' end;
  insert into alumni (regd, name, campus, batch_year, school, course, department, mobile, email)
  values ('R-1', 'Asha Example', mine, 2010, 'School of Technology', 'BTECH, CSE', 'CSE', '919876501234', 'Asha@Example.test') returning id into a1;
  insert into alumni (regd, name) values ('R-2', 'Bala Example') returning id into a2;
  insert into alumni (regd, name, campus, batch_year, school, mobile, email)
  values ('1218103', 'Chitra Faraway', other, 2012, 'School of Law', '919000007777', 'chitra@example.test') returning id into a3;

  perform _as('volunteer1@homecoming.test');
  perform _ok(_try('select count(*) from alumni') like 'permission denied%', 'nobody reads the alumni table directly');
  r := get_alumni();
  perform _ok(jsonb_array_length(r->'rows') = 2 and r->'next' = 'null'::jsonb, 'a volunteer downloads this campus and the people with none');
  perform _ok(r::text not like '%Faraway%', 'another campus is not in the download');
  perform _ok(r->'rows'->0->>2 = 'Asha Example' and r->'rows'->0->>7 = '1234' and jsonb_array_length(r->'rows'->0) = 8, 'a row carries the last 4 digits only');
  perform _ok(r::text not like '%987650%' and lower(r::text) not like '%@example%', 'no full mobile or email in the download');
  perform _ok(r->'rows'->1->>7 = '' and r->'rows'->1->>4 = '', 'a missing mobile or school comes out blank');
  r := get_alumni(0, 1);
  perform _ok((r->>'next')::int = a1, 'a full page says where to carry on');
  r := get_alumni(a1, 1);
  perform _ok(r->'rows'->0->>0 = a2::text, 'the next page starts after it');

  r := search_alumni('faraway CHITRA');
  perform _ok(r->'rows'->0->>0 = a3::text and r->'rows'->0->>8 = other and r->'more' = 'false'::jsonb, 'another campus is found by name, any word order, and says which campus');
  perform _ok(r::text not like '%900000%' and r::text not like '%@%' and r->'rows'->0->>7 = '7777', 'a search result carries the last 4 digits only');
  perform _ok(search_alumni('90000 07777')->'rows'->0->>0 = a3::text, 'a whole mobile finds its owner on any campus');
  perform _ok(search_alumni('CHITRA@example.test')->'rows'->0->>0 = a3::text, 'a whole email finds its owner, any case');
  perform _ok(search_alumni('7777')->'rows'->0->>0 = a3::text, '4 digits match the end of a mobile');
  perform _ok(search_alumni('1218103')->'rows'->0->>0 = a3::text, 'a registration number is found');
  r := search_alumni('example');
  perform _ok(jsonb_array_length(r->'rows') = 2, 'every name match is returned');
  perform _ok(jsonb_array_length(search_alumni('a')->'rows') = 0 and jsonb_array_length(search_alumni('')->'rows') = 0
              and jsonb_array_length(search_alumni('123')->'rows') = 0 and jsonb_array_length(search_alumni('%%%')->'rows') = 0, 'too little to go on, or wildcards, find nothing');
  perform _ok(jsonb_array_length(search_alumni('chitra', 2012, 'School of Law')->'rows') = 1 and jsonb_array_length(search_alumni('chitra', 2011)->'rows') = 0, 'batch year and school narrow a search');
  perform _ok(_try(format('select get_alumni_contact(%s)', a1)) like '%not authorised%', 'a volunteer cannot open contact details');
  perform _back();

  -- Other campuses come first, and a long result says there is more.
  insert into alumni (regd, name, campus) select 'M-' || g, 'Aaa Manymatch ' || g, mine from generate_series(1, 40) g;
  insert into alumni (regd, name, campus) values ('M-far', 'Zzz Manymatch', other);
  perform _as('volunteer1@homecoming.test');
  r := search_alumni('manymatch');
  perform _ok(jsonb_array_length(r->'rows') = 30 and (r->>'more')::boolean and r->'rows'->0->>2 = 'Zzz Manymatch', 'other campuses come first, 30 at most, and more is flagged');
  perform _back();

  perform _as('staff@homecoming.test');
  perform _ok(jsonb_array_length(search_alumni('faraway')->'rows') = 1, 'a staff account searches the list');
  perform _ok(_try(format('select get_alumni_contact(%s)', a1)) like '%not authorised%', 'staff cannot open contact details');
  perform _back();

  foreach e in array array['unlisted@homecoming.test', 'inactive@homecoming.test'] loop
    perform _as(e);
    perform _ok(_try('select get_alumni()') is not null and _try('select search_alumni(''faraway'')') is not null, e || ' gets nothing');
    perform _back();
  end loop;
  execute 'set local role anon';
  perform _ok(_try('select get_alumni()') like 'permission denied%' and _try('select search_alumni(''faraway'')') like 'permission denied%', 'a signed-out caller cannot run either');
  perform _back();

  perform _as('admin@homecoming.test');
  r := get_alumni_contact(a1);
  perform _ok(r->>'mobile' = '919876501234' and r->>'email' = 'Asha@Example.test', 'an admin opens contact details');
  r := audit_feed();
  perform _ok(exists (select 1 from jsonb_array_elements(r->'entries') x where x->>'kind' = 'contact_read' and x->>'subject' = 'Asha Example'),
              'opening it is in the audit log with the name');
  perform _back();
  delete from alumni;
  raise notice 'MIGRATION 30 CHECKS PASSED';
end $t$;

-- Migration 32: siblings, a fifth kind counted at the door like parents.
do $t$
declare
  r jsonb; one uuid := '00000000-0000-0000-0000-0000000000b1'; big uuid := '00000000-0000-0000-0000-0000000000b2';
  blr uuid := '00000000-0000-0000-0000-0000000000b3';
  d5 uuid := gen_random_uuid(); e1 jsonb; ev jsonb; n int;
begin
  perform _ok((select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns
               where table_name = 'party_state' and column_name like '%siblings') = 'security_siblings,entry_siblings,dinner_siblings,verification_siblings',
              'party_state carries siblings per stage, after the old columns');
  insert into parties (id, pass_code, qr_token, lead_name, batch_year, spouse, children, parents) values
    (one, 'GH26-M32A', 'tok-m32a', 'Sibling One', 2004, 'no', 0, 0),
    (big, 'GH26-M32B', 'tok-m32b', 'Sibling Big', 2005, 'no', 0, 1),
    (blr, 'GH26-M32C', 'tok-m32c', 'Sibling Blr', 2006, 'no', 0, 0);
  update event_settings set security_step = false, verification_step = false, campus_code = 'VSKP', campus_name = 'Visakhapatnam';
  n := 0;
  perform _ok(coalesce(_try($q$insert into scan_events (id, party_id, checkpoint, action, qty, n_alumnus, n_siblings, method, device_id, client_at, actor_id)
                      values (gen_random_uuid(), '$q$ || one || $q$', 'entry', 'pass', 1, 0, 0, 'qr', gen_random_uuid(), now(), (select id from staff_users limit 1))$q$), '') like '%scan_events_composition%',
              'a scan whose total is not the sum of its parts is refused by the table (' || coalesce(_try($q$insert into scan_events (id, party_id, checkpoint, action, qty, n_alumnus, n_siblings, method, device_id, client_at, actor_id)
                      values (gen_random_uuid(), '$q$ || one || $q$', 'entry', 'pass', 1, 0, 0, 'qr', gen_random_uuid(), now(), (select id from staff_users limit 1))$q$), 'no error') || ')');

  -- A volunteer
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(one, 'entry', 1, 0, 0, null, d5)));
  perform _ok(r->0->>'status' = 'accepted', 'the alumnus checks in with no siblings, as before');
  r := push_batch(jsonb_build_array(_evc(one, 'entry', 0, 0, 0, null, d5, 0, '{"siblings":1,"qty":1}')));
  perform _ok(r->0->>'reason' like 'A reason is required%', 'a volunteer adding a sibling without a reason is refused');
  r := push_batch(jsonb_build_array(_evc(one, 'entry', 0, 0, 0, null, d5, 0, '{"siblings":1,"qty":1,"reason":"no"}')));
  perform _ok(r->0->>'reason' like 'A reason is required%', 'a reason under 3 letters does not count');
  r := push_batch(jsonb_build_array(_evc(one, 'entry', 0, 0, 0, null, d5, 0, '{"siblings":2,"qty":2,"reason":"Guest brought family"}')));
  perform _ok(r->0->>'status' = 'accepted', 'a volunteer takes 2 siblings with a reason');
  r := push_batch(jsonb_build_array(_evc(one, 'entry', 0, 0, 0, null, d5, 0, '{"siblings":1,"qty":1,"reason":"Guest brought family"}')));
  perform _ok(r->0->>'status' = 'accepted', 'and a third (the limit is on the stage total, not per scan)');
  r := push_batch(jsonb_build_array(_evc(one, 'entry', 0, 0, 0, null, d5, 0, '{"siblings":1,"qty":1,"reason":"Guest brought family"}')));
  perform _ok(r->0->>'reason' like 'Only 3 siblings on this pass (an admin can add more)%', 'a fourth sibling is refused for a volunteer (' || coalesce(r->0->>'reason', 'none') || ')');
  r := push_batch(jsonb_build_array(_evc(one, 'entry', 0, 0, 0, null, d5, 0, '{"siblings":-1,"qty":-1}')));
  perform _ok(r->0->>'reason' like '%Invalid%', 'negative siblings are refused');
  -- siblings and parents are separate allowances: 3 siblings do not use up the 2 parents
  r := push_batch(jsonb_build_array(_evc(one, 'entry', 0, 0, 0, null, d5, 0, '{"parents":2,"qty":2,"reason":"Guest brought family"}')));
  perform _ok(r->0->>'status' = 'accepted', 'siblings do not use up the parents allowance');
  -- an older phone (no siblings key, heads only) still works and cannot add siblings
  r := push_batch(jsonb_build_array(_ev(big, 'entry', 1, null, d5)));
  perform _ok(r->0->>'status' = 'accepted' and (select n_siblings = 0 and n_alumnus = 1 from scan_events where party_id = big), 'a heads-only scan from an older phone is accepted and counts no siblings');
  -- a phone that sends the four older kinds but no siblings key
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 0, 0, 0, null, d5, 0, '{"parents":1,"qty":1}')));
  perform _ok(r->0->>'status' = 'accepted', 'a scan with the older kinds and no siblings key is accepted (the registered parent)');
  perform _back();
  perform _ok((select entry_siblings = 3 and entry_parents = 2 and entry_alumnus = 1 and headcount = 6 from party_state where party_id = one),
              'party_state counts siblings, and headcount includes them');
  perform _ok((select count(*) = 1 and bool_and(reason = 'Guest brought family') from scan_events where party_id = one and n_siblings = 2), 'the reason is kept on the scan');

  -- An admin: up to 50, no reason
  perform _as('admin@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 0, 0, 0, null, d5, 0, '{"siblings":30,"qty":30}')));
  perform _ok(r->0->>'status' = 'accepted', 'an admin adds siblings with no reason');
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 0, 0, 0, null, d5, 0, '{"siblings":21,"qty":21}')));
  perform _ok(r->0->>'reason' like 'Only 50 siblings on this pass (that is the most)%', 'an admin is stopped at 50 siblings (' || coalesce(r->0->>'reason', 'none') || ')');
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 0, 0, 0, null, d5, 0, '{"siblings":20,"qty":20}')));
  perform _ok(r->0->>'status' = 'accepted', 'an admin can fill up to exactly 50');
  perform _back();
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(big, 'entry', 0, 0, 0, null, d5, 0, '{"siblings":1,"qty":1,"reason":"Guest brought family"}')));
  perform _ok(r->0->>'reason' like 'Only 3 siblings on this pass%' or r->0->>'reason' like 'Only 50 siblings%',
              'what an admin counted does not widen a volunteer''s limit (' || coalesce(r->0->>'reason', 'none') || ')');
  perform _back();

  -- Later stages are capped by the stage before, siblings included
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(one, 'dinner', 1, 0, 0, null, d5, 0, '{"siblings":3,"parents":2,"qty":6}')));
  perform _ok(r->0->>'status' = 'accepted', 'dinner takes the siblings the event check-in counted, with no reason');
  r := push_batch(jsonb_build_array(_evc(one, 'dinner', 0, 0, 0, null, d5, 0, '{"siblings":1,"qty":1}')));
  perform _ok(r->0->>'reason' like 'Only 3 siblings through Event check-in%', 'dinner cannot count more siblings than the event check-in');
  perform _back();
  perform _as('admin@homecoming.test');
  e1 := _ev(one, 'entry', 0, null, d5, 0, jsonb_build_object('action', 'void', 'voidsEventId', (select id from scan_events where party_id = one and n_siblings = 2 and checkpoint = 'entry' and action = 'pass'), 'reason', 'oops', 'method', 'staff'));
  r := push_batch(jsonb_build_array(e1));
  perform _ok(r->0->>'reason' like 'Undo Dinner first%', 'siblings at the event check-in cannot be undone while dinner counts them');
  -- after the dinner scan is undone, the entry scan can go
  e1 := _ev(one, 'dinner', 0, null, d5, 0, jsonb_build_object('action', 'void', 'voidsEventId', (select id from scan_events where party_id = one and checkpoint = 'dinner' and action = 'pass'), 'reason', 'oops', 'method', 'staff'));
  r := push_batch(jsonb_build_array(e1));
  perform _ok(r->0->>'status' = 'accepted', 'dinner is undone');
  e1 := _ev(one, 'entry', 0, null, d5, 0, jsonb_build_object('action', 'void', 'voidsEventId', (select id from scan_events where party_id = one and n_siblings = 2 and checkpoint = 'entry' and action = 'pass'), 'reason', 'oops', 'method', 'staff'));
  r := push_batch(jsonb_build_array(e1));
  perform _ok(r->0->>'status' = 'accepted' and (select entry_siblings = 1 from party_state where party_id = one), 'then the entry scan is undone and its siblings stop counting');
  perform _back();

  -- Same rule where security is the first stage (BLR)
  update event_settings set security_step = true, campus_code = 'BLR', campus_name = 'Bengaluru';
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(_evc(blr, 'security', 1, 0, 0, null, d5, 0, '{"siblings":2,"qty":3,"reason":"Registered late"}')));
  perform _ok(r->0->>'status' = 'accepted', 'at security (BLR) a volunteer adds siblings with a reason');
  r := push_batch(jsonb_build_array(_evc(blr, 'entry', 1, 0, 0, null, d5, 0, '{"siblings":3,"qty":4}')));
  perform _ok(r->0->>'reason' like 'Only 2 siblings through Security%', 'event check-in cannot count more siblings than security');
  perform _back();
  update event_settings set security_step = false, campus_code = 'VSKP', campus_name = 'Visakhapatnam';

  -- What the phones and the audit log read
  perform _as('volunteer1@homecoming.test');
  r := get_snapshot();
  perform _ok(exists (select 1 from jsonb_array_elements(r->'events') x where x->>'siblings' = '2' and x->>'partyId' is null) or exists (select 1 from jsonb_array_elements(r->'events') x where (x->>'siblings')::int = 2),
              'get_snapshot gives each scan its siblings');
  perform _ok((select bool_and(x ? 'siblings') from jsonb_array_elements(r->'events') x), 'every scan in the snapshot carries a siblings count');
  perform _back();
  perform _as('admin@homecoming.test');
  perform _ok(exists (select 1 from jsonb_array_elements(audit_feed(200)->'entries') x where x->>'kind' = 'checkin' and x->'extra'->>'siblings' = '3'),
              'the audit feed says how many siblings came on a check-in');
  perform _back();
  perform _ok(has_function_privilege('authenticated', 'get_snapshot(bigint, bigint, int)', 'execute') and not has_function_privilege('anon', 'get_snapshot(bigint, bigint, int)', 'execute')
              and not has_function_privilege('anon', 'audit_feed(int, bigint, text)', 'execute'), 'rewritten functions keep their privileges');
  perform _ok(not has_table_privilege('authenticated', 'public.party_state', 'INSERT') and has_table_privilege('authenticated', 'public.party_state', 'SELECT')
              and not has_table_privilege('anon', 'public.party_state', 'SELECT'), 'party_state is still SELECT-only for signed-in users');
  perform _ok((select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = '_stage_totals'
              and has_function_privilege('authenticated', oid, 'execute')) = 0, 'the stage totals helper is still closed to signed-in users');
  raise notice 'MIGRATION 32 CHECKS PASSED';
end $t$;

-- Migration 32, on-spot registration: the party and its check-in (with siblings and a reason) arrive in one batch.
do $t$
declare r jsonb; sp uuid := '00000000-0000-0000-0000-0000000000b4'; d6 uuid := gen_random_uuid();
begin
  update event_settings set security_step = false, verification_step = false, campus_code = 'VSKP', campus_name = 'Visakhapatnam';
  perform _as('volunteer1@homecoming.test');
  r := push_batch(jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'type', 'party', 'payload', jsonb_build_object(
      'party', jsonb_build_object('id', sp, 'passCode', 'GH26-M32D', 'qrToken', 'tok-m32d', 'leadName', 'Spot Siblings', 'batchYear', 2010,
        'school', 'School of Science', 'course', 'B.Tech', 'spouse', 'no', 'children', 1, 'parents', 1, 'parking', 'none'),
      'contact', jsonb_build_object('mobile', '9000032001', 'email', null))),
    _evc(sp, 'entry', 1, 0, 1, null, d6, 0, '{"parents":1,"siblings":2,"qty":5,"reason":"Registered late"}')));
  perform _ok(r->0->>'status' = 'accepted' and r->1->>'status' = 'accepted', 'a volunteer registers an on-spot guest with 2 siblings and a reason, in one batch (' || r::text || ')');
  perform _back();
  perform _ok((select entry_siblings = 2 and entry_parents = 1 and headcount = 5 from party_state where party_id = sp), 'the registration check-in counts the siblings');
  raise notice 'MIGRATION 32 ON-SPOT CHECKS PASSED';
end $t$;
