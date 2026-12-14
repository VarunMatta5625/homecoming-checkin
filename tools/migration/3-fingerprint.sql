-- READ-ONLY. Fingerprint of everything a copy must reproduce beyond 1-inventory.sql: every row of every table in the
-- campus schema, constraints, column grants and the schema's own grants.
set timezone = 'UTC';
set datestyle = 'ISO, MDY';
select jsonb_build_object(
  'content', (select jsonb_object_agg(tablename, (xpath('/row/m/text()', query_to_xml(format(
      'select md5(coalesce(string_agg(x::text, chr(10) order by x::text collate "C"), '''')) as m from public.%I x', tablename), false, true, '')))[1]::text)
    from pg_tables where schemaname = 'public'),
  'constraints', (select jsonb_object_agg(conrelid::regclass::text || '.' || conname, pg_get_constraintdef(oid))
    from pg_constraint where connamespace = 'public'::regnamespace and conrelid <> 0),
  'column_grants', (select md5(coalesce(string_agg(grantee || ' ' || table_name || '.' || column_name || ' ' || privilege_type, ',' order by grantee, table_name, column_name, privilege_type), ''))
    from information_schema.column_privileges where table_schema = 'public' and grantee in ('anon', 'authenticated', 'sheet_reader')),
  'schema_usage', (select jsonb_object_agg(r || ' ' || s, has_schema_privilege(r, s, 'usage'))
    from unnest(array['anon', 'authenticated']) r, unnest(array['public', 'sheet']) s where to_regnamespace(s) is not null)
);
