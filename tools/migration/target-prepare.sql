-- A local stand-in for the hub project: "postgres" is not a superuser there, so it is not one here.
create role anon nologin; create role authenticated nologin; create role service_role nologin;
create role supabase_auth_admin nologin; create role authenticator login password 'pw' noinherit;
grant anon, authenticated, service_role to authenticator;
create role postgres_hub login createrole nosuperuser password 'pw';
grant anon, authenticated, service_role, supabase_auth_admin to postgres_hub with admin option;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_app_meta_data jsonb);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), auth.jwt() ->> 'sub')::uuid $$;
create schema extensions;
create extension pgcrypto schema extensions;
grant usage on schema auth, extensions to anon, authenticated, service_role, postgres_hub;
grant create on database postgres to postgres_hub;
grant create on schema extensions to postgres_hub;
grant select on auth.users to postgres_hub;
