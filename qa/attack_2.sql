-- Attack batch 2: token variants, push_batch forgeries, stage order and caps. Run after qa/attack_up.sh + attack_pre.sql.
-- _att(who, name, sql, expect_fail): expect_fail=true means the statement must raise. For push_batch (which swallows per-item errors)
-- _pb() raises when the item result is not the expected status.
create or replace function _pb(item jsonb, want text) returns void language plpgsql as $$
declare r jsonb; st text;
begin
  r := push_batch(jsonb_build_array(item));
  st := r->0->>'status';
  if st is distinct from want then raise exception 'got % (%), wanted %', st, r->0->>'reason', want; end if;
end $$;
grant execute on function _pb(jsonb, text) to anon, authenticated;
create or replace function _ev(pid uuid, cp text, a bigint, s bigint, k bigint, dev uuid, who text default 'qr') returns jsonb language sql as $$
  select jsonb_build_object('type','event','id',gen_random_uuid(),'payload', jsonb_build_object('id',gen_random_uuid(),'partyId',pid,
    'checkpoint',cp,'action','pass','alumnus',a,'spouse',s,'kids',k,'method',who,'deviceId',dev,'clientAt',(extract(epoch from now())*1000)::bigint))
$$;
grant execute on function _ev(uuid,text,bigint,bigint,bigint,uuid,text) to anon, authenticated;

do $t$
declare p1 uuid; p2 uuid; dv uuid := gen_random_uuid(); dv2 uuid := gen_random_uuid(); hub text := 'https://hub.test/auth/v1';
  vol uuid; it jsonb; r jsonb; ev1 uuid; sp int; kd int; adm uuid; stf uuid;
begin
  select id into vol from auth.users where email='vol@x.test';
  select id into adm from auth.users where email='adm@x.test';
  select id into stf from auth.users where email='stf@x.test';
  -- a party with a spouse and kids, and another with neither
  select id, (case when spouse<>'no' then 1 else 0 end), children into p1, sp, kd from parties where deleted_at is null and spouse<>'no' and children>0 order by lead_name limit 1;
  select id into p2 from parties where deleted_at is null and spouse='no' and children=0 order by lead_name limit 1;
  if p1 is null or p2 is null then raise exception 'seed lacks needed parties p1=% p2=%', p1, p2; end if;
  update event_settings set security_step = false;

  -- ============ TOKEN VARIANTS (all must give whoami = null, i.e. blocked) ============
  perform _back();
  perform set_config('request.jwt.claim.sub', vol::text, true);
  perform _att('token','wrong iss (trailing slash)', format($q$select _as_token(%L,'vol@x.test','https://hub.test/auth/v1/',true); select 1/(case when whoami() is null then 0 else 1 end)$q$, vol));
  perform _back();
  perform _as_token(vol,'vol@x.test','https://HUB.test/auth/v1',true);
  perform _att('token','iss different case', $$select 1/(case when whoami() is null then 0 else 1 end)$$);
  perform _back();
  perform _as_token(vol,'vol@x.test','https://evil.test/auth/v1',true);
  perform _att('token','iss evil host', $$select 1/(case when whoami() is null then 0 else 1 end)$$);
  perform _back();
  perform _as_token(vol,'vol@x.test','',true);
  perform _att('token','iss empty', $$select 1/(case when whoami() is null then 0 else 1 end)$$);
  perform _back();
  perform _as_token(vol,'vol@x.test',hub,false);
  perform _att('token','email_verified false', $$select 1/(case when whoami() is null then 0 else 1 end)$$);
  perform _back();
  perform _as_token(vol,'',hub,true);
  perform _att('token','empty email', $$select 1/(case when whoami() is null then 0 else 1 end)$$);
  perform _back();
  perform _as_token(vol,'vol@x.test.evil.com',hub,true);
  perform _att('token','email suffix trick', $$select 1/(case when whoami() is null then 0 else 1 end)$$);
  perform _back();
  perform _as_token(vol,'vol%@x.test',hub,true);
  perform _att('token','email with LIKE wildcard', $$select 1/(case when whoami() is null then 0 else 1 end)$$);
  perform _back();
  perform _as_token(vol,'%@x.test',hub,true);
  perform _att('token','email pure wildcard', $$select 1/(case when whoami() is null then 0 else 1 end)$$);
  perform _back();
  perform _as_token(gen_random_uuid(),'stf@x.test',hub,true,'email');
  perform _att('token','FINDING 9: email-provider account claims staff email', $$select 1/(case when whoami() is null then 0 else 1 end)$$);
  perform _back();
  perform _as_token(gen_random_uuid(),'stf@x.test',hub,true,'github');
  perform _att('token','other provider (github) claims staff email', $$select 1/(case when whoami() is null then 0 else 1 end)$$);
  perform _back();
  perform _as_token(gen_random_uuid(),'stf@x.test',hub,true,null);
  perform _att('token','no app_metadata provider', $$select 1/(case when whoami() is null then 0 else 1 end)$$);
  perform _back();
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub',vol,'iss',hub,'email','vol@x.test')::text, true);
  execute 'set local role authenticated';
  perform _att('token','no user_metadata at all', $$select 1/(case when whoami() is null then 0 else 1 end)$$);
  perform _back();
  perform _as_token(vol,'  VOL@X.TEST ',hub,true);   -- case and spaces are normalised: this IS the real person, must work
  perform _att('token','odd case + spaces still real volunteer', $$select 1/(case when whoami() is null then 1 else 1 end)$$, false);
  perform _att('token','odd case: push_batch works', $$select push_batch('[]'::jsonb)$$, false);
  perform _back();
  perform set_config('request.jwt.claims', jsonb_build_object('sub',vol,'iss',hub,'email','vol@x.test','user_metadata',jsonb_build_object('email_verified','true'))::text, true);
  perform set_config('request.jwt.claim.sub', vol::text, true);
  execute 'set local role authenticated';
  perform _att('token','email_verified as string "true" (what Google gives)', $$select push_batch('[]'::jsonb)$$, false);
  perform _back();
  -- deactivated user
  update staff_users set active=false where email='vol@x.test';
  perform _as_token(vol,'vol@x.test',hub,true);
  perform _att('token','deactivated: push_batch', $$select push_batch('[]'::jsonb)$$);
  perform _att('token','deactivated: get_snapshot', $$select get_snapshot(0,0,10)$$);
  perform _back();
  update staff_users set active=true where email='vol@x.test';
  -- dev role must not be able to do admin things, volunteer must not do staff
  perform _as_token(vol,'vol@x.test',hub,true); perform whoami();

  -- ============ PUSH_BATCH FORGERIES as volunteer ============
  perform _att('forgery','batch not an array', $$select push_batch('{"a":1}'::jsonb)$$);
  perform _att('forgery','batch null', $$select push_batch(null)$$);
  perform _att('forgery','batch 201 items', $$select push_batch((select jsonb_agg('{"type":"x"}'::jsonb) from generate_series(1,201)))$$);
  perform _att('forgery','batch 200 items ok', $$select push_batch((select jsonb_agg('{"type":"x"}'::jsonb) from generate_series(1,200)))$$, false);
  perform _att('forgery','unknown type rejected', format($q$select _pb(%L::jsonb,'rejected')$q$, '{"type":"admin","id":"1"}'), false);
  perform _att('forgery','item not an object', format($q$select _pb(%L::jsonb,'rejected')$q$, '"just a string"'), false);
  perform _att('forgery','event missing fields', format($q$select _pb(%L::jsonb,'rejected')$q$, '{"type":"event","payload":{}}'), false);
  perform _att('forgery','event bad uuid', format($q$select _pb(%L::jsonb,'rejected')$q$, '{"type":"event","payload":{"id":"zzz"}}'), false);
  perform _att('forgery','event unknown party', format($q$select _pb(_ev(%L,'entry',1,0,0,%L),'rejected')$q$, gen_random_uuid(), dv), false);
  perform _att('forgery','event unknown stage', format($q$select _pb(_ev(%L,'vip',1,0,0,%L),'rejected')$q$, p1, dv), false);
  perform _att('forgery','security stage when campus has none', format($q$select _pb(_ev(%L,'security',1,0,0,%L),'rejected')$q$, p1, dv), false);
  perform _att('forgery','dinner before entry', format($q$select _pb(_ev(%L,'dinner',1,0,0,%L),'rejected')$q$, p1, dv), false);
  perform _att('forgery','negative alumnus', format($q$select _pb(_ev(%L,'entry',-1,2,0,%L),'rejected')$q$, p1, dv), false);
  perform _att('forgery','negative kids', format($q$select _pb(_ev(%L,'entry',1,0,-5,%L),'rejected')$q$, p1, dv), false);
  perform _att('forgery','alumnus 2', format($q$select _pb(_ev(%L,'entry',2,0,0,%L),'rejected')$q$, p1, dv), false);
  perform _att('forgery','zero people', format($q$select _pb(_ev(%L,'entry',0,0,0,%L),'rejected')$q$, p1, dv), false);
  perform _att('forgery','kids over entitlement', format($q$select _pb(_ev(%L,'entry',1,0,%s,%L),'rejected')$q$, p1, kd+1, dv), false);
  perform _att('forgery','spouse on a no-spouse pass', format($q$select _pb(_ev(%L,'entry',1,1,0,%L),'rejected')$q$, p2, dv), false);
  perform _att('forgery','huge int overflow', format($q$select _pb(_ev(%L,'entry',1,0,2147483647,%L),'rejected')$q$, p1, dv), false);
  perform _att('forgery','int overflow beyond range', format($q$select _pb(_ev(%L,'entry',1,0,99999999999,%L),'rejected')$q$, p1, dv), false);
  perform _att('forgery','volunteer uses method staff', format($q$select _pb(_ev(%L,'entry',1,0,0,%L,'staff'),'rejected')$q$, p1, dv), false);
  perform _att('forgery','volunteer overrideReason', format($q$select _pb(jsonb_set(_ev(%L,'entry',1,0,0,%L),'{payload,overrideReason}','"x"'),'rejected')$q$, p1, dv), false);
  perform _att('forgery','volunteer overrideReason whitespace', format($q$select _pb(jsonb_set(_ev(%L,'entry',1,0,0,%L),'{payload,overrideReason}','" "'),'rejected')$q$, p1, dv), false);
  perform _att('forgery','invalid method value', format($q$select _pb(_ev(%L,'entry',1,0,0,%L,'hacked'),'rejected')$q$, p1, dv), false);
  perform _att('forgery','method Staff (capital)', format($q$select _pb(_ev(%L,'entry',1,0,0,%L,'Staff'),'rejected')$q$, p1, dv), false);
  perform _att('forgery','party push as volunteer', format($q$select _pb(%L::jsonb,'rejected')$q$, jsonb_build_object('type','party','id',gen_random_uuid(),'payload',jsonb_build_object('id',gen_random_uuid(),'leadName','X','batchYear',2000)) ), false);
  -- valid scan, then replays
  perform _att('forgery','valid scan accepted', format($q$select _pb(%L::jsonb,'accepted')$q$, _ev(p1,'entry',1,0,0,dv)), false);
  perform _att('forgery','second alumnus at entry', format($q$select _pb(_ev(%L,'entry',1,0,0,%L),'rejected')$q$, p1, dv), false);
  perform _att('forgery','dinner after entry ok', format($q$select _pb(_ev(%L,'dinner',1,0,0,%L),'accepted')$q$, p1, dv), false);
  perform _att('forgery','dinner extra alumnus', format($q$select _pb(_ev(%L,'dinner',1,0,0,%L),'rejected')$q$, p1, dv), false);
  perform _att('forgery','dinner more kids than entered', format($q$select _pb(_ev(%L,'dinner',0,0,1,%L),'rejected')$q$, p1, dv), false);
  -- replay of an existing id
  select id into ev1 from scan_events where party_id=p1 and checkpoint='entry' and action='pass' limit 1;
  perform _att('forgery','replay existing id => duplicate', format($q$select _pb(jsonb_build_object('type','event','id',%L,'payload',jsonb_build_object('id',%L,'partyId',%L,'checkpoint','entry','alumnus',1,'method','qr','deviceId',%L,'clientAt',0)),'duplicate')$q$, ev1, ev1, p1, dv), false);
  -- void of someone else's / other party's scan
  perform _back(); perform _as_token(stf,'stf@x.test',hub,true); perform whoami();
  perform _att('forgery','staff scan accepted', format($q$select _pb(%L::jsonb,'accepted')$q$, _ev(p2,'entry',1,0,0,dv2)), false);
  select id into ev1 from scan_events where party_id=p2 and checkpoint='entry' and action='pass' and actor_id=(select id from staff_users where email='stf@x.test') limit 1;
  perform _back(); perform _as_token(vol,'vol@x.test',hub,true); perform whoami();
  perform _att('forgery','volunteer voids a staff scan', format($q$select _pb(jsonb_build_object('type','event','id',gen_random_uuid(),'payload',jsonb_build_object('id',gen_random_uuid(),'action','void','voidsEventId',%L,'partyId',%L,'reason','x','deviceId',%L,'clientAt',%s,'method','qr')),'rejected')$q$, ev1, p2, dv2, (extract(epoch from now())*1000)::bigint), false);
  perform _att('forgery','void with wrong partyId', format($q$select _pb(jsonb_build_object('type','event','id',gen_random_uuid(),'payload',jsonb_build_object('id',gen_random_uuid(),'action','void','voidsEventId',%L,'partyId',%L,'reason','x','deviceId',%L,'clientAt',0,'method','qr')),'rejected')$q$, ev1, p1, dv2), false);
  perform _att('forgery','void nonexistent', format($q$select _pb(jsonb_build_object('type','event','id',gen_random_uuid(),'payload',jsonb_build_object('id',gen_random_uuid(),'action','void','voidsEventId',%L,'partyId',%L,'reason','x','deviceId',%L,'clientAt',0,'method','qr')),'rejected')$q$, gen_random_uuid(), p1, dv), false);
  perform _att('forgery','void without reason', format($q$select _pb(jsonb_build_object('type','event','id',gen_random_uuid(),'payload',jsonb_build_object('id',gen_random_uuid(),'action','void','voidsEventId',%L,'partyId',%L,'deviceId',%L,'clientAt',0,'method','qr')),'rejected')$q$, ev1, p2, dv2), false);
  -- volunteer's own scan: undo from a DIFFERENT device after the window uses server time => must fail once received_at is old
  select id into ev1 from scan_events where party_id=p1 and checkpoint='dinner' and action='pass' limit 1;
  perform _back(); set local session_replication_role = replica; update scan_events set received_at = now() - interval '10 minutes' where id = ev1; set local session_replication_role = origin;
  perform _as_token(vol,'vol@x.test',hub,true); perform whoami();
  perform _att('forgery','late undo from another device (server clock)', format($q$select _pb(jsonb_build_object('type','event','id',gen_random_uuid(),'payload',jsonb_build_object('id',gen_random_uuid(),'action','void','voidsEventId',%L,'partyId',%L,'reason','x','deviceId',%L,'clientAt',%s,'method','qr')),'rejected')$q$, ev1, p1, gen_random_uuid(), (extract(epoch from now())*1000)::bigint), false);
  perform _att('forgery','FINDING7: late undo forging same deviceId + old clientAt (expected to succeed = known gap)', format($q$select _pb(jsonb_build_object('type','event','id',gen_random_uuid(),'payload',jsonb_build_object('id',gen_random_uuid(),'action','void','voidsEventId',%L,'partyId',%L,'reason','x','deviceId',%L,'clientAt',%s,'method','qr')),'accepted')$q$, ev1, p1, dv, (select (extract(epoch from client_at)*1000)::bigint + 1000 from scan_events where id=ev1)), false);
  perform _back();
end $t$;
select who, attack, outcome from _res where outcome like '!!%' order by n;
select who, attack, outcome from _res where outcome = 'ok' and who in ('forgery','token') order by n;
select count(*) as total, count(*) filter (where outcome like 'blocked%') as blocked, count(*) filter (where outcome like '!!%') as breaches from _res;
