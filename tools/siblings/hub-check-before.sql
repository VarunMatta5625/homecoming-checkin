-- Read-only. Run on the hub BEFORE the siblings scripts, and paste the result back.
select n.nspname as schema, p.proname as name, md5(pg_get_functiondef(p.oid)) as md5
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('vskp', 'hyd') and p.proname in ('_push_event', '_stage_totals', 'get_snapshot', 'audit_feed')
union all
select n.nspname, 'party_state (view)', md5(pg_get_viewdef(c.oid))
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('vskp', 'hyd') and c.relname = 'party_state'
union all
select table_schema, 'scan_events_composition (check)', md5(pg_get_constraintdef(con.oid))
from information_schema.tables t join pg_constraint con on con.conrelid = (quote_ident(t.table_schema) || '.' || quote_ident(t.table_name))::regclass
where t.table_schema in ('vskp', 'hyd') and t.table_name = 'scan_events' and con.conname = 'scan_events_composition'
order by 1, 2;
