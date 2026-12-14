-- WIPES EVERYTHING THE APP CREATED in the public schema (tables, views, functions, types, sequences) AND ALL ITS DATA.
-- Use it only to start a project over: run this, then setup_all.sql, then supabase/campus/<campus>.sql (each in its own paste).
-- Not touched: the auth schema (Google sign-ins stay), extensions, Supabase's own schemas. The sign-up hook function is
-- dropped with the rest and recreated by setup_all.sql; until then nobody can sign up.
drop schema if exists sheet cascade;   -- the Google Sheet copy (migration 27); its login, sheet_reader, stays

do $$
declare r record;
begin
  for r in select format('%I.%I', schemaname, viewname) as n from pg_views where schemaname = 'public' loop
    execute 'drop view if exists ' || r.n || ' cascade';
  end loop;
  for r in select format('%I.%I', schemaname, tablename) as n from pg_tables where schemaname = 'public' loop
    execute 'drop table if exists ' || r.n || ' cascade';
  end loop;
  for r in select p.oid::regprocedure::text as n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
           where s.nspname = 'public' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
    execute 'drop function if exists ' || r.n || ' cascade';
  end loop;
  for r in select format('%I.%I', n.nspname, t.typname) as n from pg_type t join pg_namespace n on n.oid = t.typnamespace
           where n.nspname = 'public' and t.typtype = 'e' loop
    execute 'drop type if exists ' || r.n || ' cascade';
  end loop;
  for r in select format('%I.%I', schemaname, sequencename) as n from pg_sequences where schemaname = 'public' loop
    execute 'drop sequence if exists ' || r.n || ' cascade';
  end loop;
end $$;
