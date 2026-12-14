-- Turns a restored copy of one campus (schemas public and sheet) into that campus's schemas for the merged project.
-- Runs only on a throwaway local database, never on a live project.
--   psql -v campus=blr -v lockkey=2 -f 4-transform.sql
\set ON_ERROR_STOP on
select set_config('mig.campus', :'campus', false), set_config('mig.lockkey', :'lockkey', false) \gset mig_

-- citext is used by the tables; it must stay behind when "public" is renamed.
alter extension citext set schema extensions;
drop function if exists public.spike_whoami();   -- leftover of the 29 Nov sign-in test, on Hyderabad only

alter schema public rename to :campus;
alter schema sheet rename to sheet_:campus;
alter role sheet_reader rename to sheet_reader_:campus;
create schema public;

do $t$
declare
  c text := current_setting('mig.campus');
  k int := current_setting('mig.lockkey')::int;
  f record; def text;
begin
  perform set_config('search_path', c || ', extensions', true);
  for f in select p.oid, p.oid::regprocedure::text as sig, p.prosrc, n.nspname
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in (c, 'sheet_' || c)
  loop
    -- Names inside function bodies are looked up when they run, so every function says where to look.
    execute format('alter function %s set search_path = %I, extensions', f.sig, c);
    -- The write lock is one per database. Each campus gets its own, so campuses do not queue behind each other.
    if f.prosrc like '%pg_advisory_xact_lock(1)%' then
      def := replace(pg_get_functiondef(f.oid), 'pg_advisory_xact_lock(1)', format('pg_advisory_xact_lock(%s)', k));
      execute def;
    end if;
  end loop;

  -- "public" let everyone use it. A campus schema does not.
  execute format('revoke all on schema %I from public, anon', c);
  execute format('grant usage on schema %I to authenticated, service_role, supabase_auth_admin', c);

  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname in (c, 'sheet_' || c) and (p.proconfig is null or p.prosrc ~ 'pg_advisory_xact_lock\(1\)' and k <> 1 or p.prosrc ~* '\mpublic\.')) then
    raise exception 'a function in % still has no search_path, the shared lock, or names "public"', c;
  end if;
end $t$;
