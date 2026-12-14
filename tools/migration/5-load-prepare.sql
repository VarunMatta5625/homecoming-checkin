-- First thing run on the target, before the campus schemas are restored. Safe to run again.
create extension if not exists citext schema extensions;
do $$ declare c text; begin
  foreach c in array array['vskp', 'blr', 'hyd'] loop
    if not exists (select 1 from pg_roles where rolname = 'sheet_reader_' || c) then execute format('create role %I nologin', 'sheet_reader_' || c); end if;
  end loop;
end $$;
