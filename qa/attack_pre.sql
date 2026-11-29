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
create function _try(sql text) returns text language plpgsql as $$ begin execute sql; return null; exception when others then return sqlerrm; end $$;
-- result log
create table _res (n serial, who text, attack text, outcome text);
grant all on _res to anon, authenticated; grant usage on sequence _res_n_seq to anon, authenticated;
create function _att(who text, attack text, sql text, expect_fail boolean default true) returns void language plpgsql as $$
declare e text; rows_n bigint;
begin
  e := _try(sql);
  insert into _res(who, attack, outcome) values (who, attack, case when e is null and expect_fail then '!! BREACH (succeeded)' when e is null then 'ok' when not expect_fail then '!! UNEXPECTED FAIL: ' || left(e, 90) else 'blocked: ' || left(e, 70) end);
end $$;
grant execute on function _att(text,text,text,boolean), _try(text) to anon, authenticated;
insert into auth.users (email, email_confirmed_at) values ('adm@x.test', now()), ('stf@x.test', now()), ('vol@x.test', now()), ('dev@x.test', now()), ('nobody@x.test', now());
insert into staff_users (email, display_name, role, active) values ('adm@x.test','Adm','admin',true), ('stf@x.test','Stf','staff',true), ('vol@x.test','Vol','volunteer',true), ('dev@x.test','Dev','dev',true);
