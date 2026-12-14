-- Stand-ins for what Supabase provides, so a campus dump restores into a plain local Postgres.
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','service_role','authenticator','dashboard_user','supabase_admin','supabase_auth_admin','supabase_storage_admin','supabase_realtime_admin',
    'supabase_replication_admin','supabase_read_only_user','supabase_etl_admin','pgbouncer','sheet_reader'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
  end loop;
end $$;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_app_meta_data jsonb);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema extensions;
create extension citext schema public;
create extension pgcrypto schema extensions;
grant usage on schema public, auth, extensions to anon, authenticated;
