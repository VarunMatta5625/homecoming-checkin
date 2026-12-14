-- READ-ONLY inventory. Run in the SQL editor of the HUB and of each campus project. Changes nothing.
-- Returns one row, one column. No names, emails, mobiles, QR tokens or passwords are in the result.
with
tab as (
  select n.nspname s, c.relname t, c.oid, c.relrowsecurity rls
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r','p') and n.nspname in ('public','sheet')
),
q(sql_text, key) as (values
  ('select to_jsonb(e) as j from public.event_settings e', 'settings'),
  ('select jsonb_agg(jsonb_build_object(''who'', left(md5(lower(email::text)),10), ''role'', role, ''active'', active) order by lower(email::text)) as j from public.staff_users', 'staff'),
  ('select jsonb_build_object(''by_source'', (select jsonb_agg(x) from (select source, deleted_at is not null as removed, count(*) n from public.parties group by 1,2 order by 1,2) x), ''codes_md5'', md5(coalesce(string_agg(id::text||pass_code||qr_token, '','' order by id),'''')), ''max_change_seq'', max(change_seq)) as j from public.parties', 'parties'),
  ('select jsonb_build_object(''n'', count(*), ''ids_md5'', md5(coalesce(string_agg(id::text, '','' order by id),'''')), ''max_seq'', max(seq), ''by_stage'', (select jsonb_agg(x) from (select checkpoint, action, count(*) n, sum(qty) qty from public.scan_events group by 1,2 order by 1,2) x)) as j from public.scan_events', 'scans'),
  ('select jsonb_build_object(''n'', count(*), ''md5_with_ids'', md5(coalesce(string_agg(id::text||regd||name||coalesce(campus,'''')||coalesce(mobile,'''')||coalesce(email,''''), '','' order by id),''''))) as j from public.alumni', 'alumni'),
  ('select jsonb_agg(jsonb_build_object(''code'', code, ''kind'', kind, ''active'', active) order by code) as j from public.counters', 'counters')
),
need(key, rel) as (values ('settings','public.event_settings'), ('staff','public.staff_users'), ('parties','public.parties'),
  ('scans','public.scan_events'), ('alumni','public.alumni'), ('counters','public.counters')),
data as (
  select jsonb_object_agg(q.key,
    case when to_regclass(need.rel) is not null
      then (xpath('/row/j/text()', query_to_xml(q.sql_text, false, true, '')))[1]::text::jsonb end) j
  from q join need using (key)
),
fn as (
  select p.oid, n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' as name, p.prosrc, p.prosecdef, p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public','sheet')
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
)
select jsonb_build_object(
  'server', jsonb_build_object('version', current_setting('server_version'), 'bytes', pg_database_size(current_database()), 'at', now()),
  'extensions', (select jsonb_agg(e.extname||' '||e.extversion||' in '||n.nspname order by e.extname) from pg_extension e join pg_namespace n on n.oid = e.extnamespace),
  'schemas', (select jsonb_agg(nspname order by nspname) from pg_namespace where nspname !~ '^pg_' and nspname <> 'information_schema'),
  'roles', (select jsonb_agg(jsonb_build_object('role', rolname, 'login', rolcanlogin) order by rolname) from pg_roles where rolname !~ '^(pg_|supabase_)'),
  'role_settings', (select jsonb_agg(jsonb_build_object('role', r.rolname, 'set', s.setconfig)) from pg_db_role_setting s join pg_roles r on r.oid = s.setrole where r.rolname in ('authenticator','authenticated','anon','sheet_reader')),
  'tables', (select jsonb_object_agg(s||'.'||t, jsonb_build_object('rows', (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', s, t), false, true, '')))[1]::text::bigint, 'rls', rls,
      'columns_md5', (select md5(string_agg(a.attname||':'||format_type(a.atttypid, a.atttypmod)||':'||a.attnotnull::text, ',' order by a.attname)) from pg_attribute a where a.attrelid = tab.oid and a.attnum > 0 and not a.attisdropped))) from tab),
  'functions', (select jsonb_object_agg(name, jsonb_build_object('md5', md5(replace(prosrc, chr(13), '')), 'definer', prosecdef, 'config', proconfig,
      'anon', has_function_privilege('anon', oid, 'execute'), 'signed_in', has_function_privilege('authenticated', oid, 'execute'))) from fn),
  'views', (select jsonb_object_agg(schemaname||'.'||viewname, md5(definition)) from pg_views where schemaname in ('public','sheet')),
  'policies', (select jsonb_object_agg(schemaname||'.'||tablename||'.'||policyname, md5(coalesce(qual,'')||coalesce(with_check,'')||cmd||roles::text)) from pg_policies where schemaname in ('public','sheet','storage')),
  'triggers', (select jsonb_agg(c.oid::regclass::text||'.'||t.tgname||' '||t.tgenabled::text order by 1) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where not t.tgisinternal and n.nspname in ('public','sheet','auth')),
  'grants', (select jsonb_object_agg(k, v) from (select grantee||' '||table_schema||'.'||table_name as k, string_agg(privilege_type, ',' order by privilege_type) as v from information_schema.role_table_grants where grantee in ('anon','authenticated','sheet_reader') and table_schema in ('public','sheet') group by 1) g),
  'indexes', (select jsonb_object_agg(schemaname||'.'||indexname, md5(indexdef)) from pg_indexes where schemaname in ('public','sheet')),
  'enums', (select jsonb_object_agg(typname, labels) from (select t.typname, jsonb_agg(e.enumlabel order by e.enumsortorder) labels from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'public' group by 1) x),
  'sequences', (select jsonb_object_agg(schemaname||'.'||sequencename, last_value) from pg_sequences where schemaname = 'public'),
  'publications', (select jsonb_agg(pubname||':'||schemaname||'.'||tablename) from pg_publication_tables),
  'auth_users', case when to_regclass('auth.users') is not null then (xpath('/row/j/text()', query_to_xml(
      'select jsonb_agg(x) as j from (select coalesce(to_jsonb(u)->''raw_app_meta_data''->>''provider'', ''?'') as provider, count(*) as n from auth.users u group by 1 order by 1) x', false, true, '')))[1]::text::jsonb end,
  'storage_objects', case when to_regclass('storage.objects') is not null then (xpath('/row/c/text()', query_to_xml('select count(*) as c from storage.objects', false, true, '')))[1]::text::bigint end,
  'cron_jobs', case when to_regclass('cron.job') is not null then (xpath('/row/c/text()', query_to_xml('select count(*) as c from cron.job', false, true, '')))[1]::text::bigint end,
  'vault_secrets', case when to_regclass('vault.secrets') is not null then (xpath('/row/c/text()', query_to_xml('select count(*) as c from vault.secrets', false, true, '')))[1]::text::bigint end,
  'data', (select j from data)
) as inventory;
