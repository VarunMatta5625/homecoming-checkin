#!/usr/bin/env bash
# Guest import: every row the phone's checker accepts from fuzzed files must be accepted by admin_import_guests. Usage: qa/guests_run.sh [seed]
set -e
cd "$(dirname "$0")/.."
OUT=${TMPDIR:-/tmp}/guests_$$.sql
GUESTS_OUT=$OUT DIFF_SEED=${1:-5} npx vitest run src/test/diffGen.test.ts >/dev/null
head -1 "$OUT"
bash qa/attack_up.sh >/dev/null
docker exec -i gh26-attack psql -U postgres -v ON_ERROR_STOP=1 -q < qa/attack_pre.sql >/dev/null
{
cat <<'SQL'
begin;
create table _gi (f int, err text);
grant all on _gi to authenticated;
create function _dgi(f int, rows jsonb) returns void language plpgsql as $$
begin perform admin_import_guests('fuzz ' || f, rows, false);
exception when others then insert into _gi values (f, sqlerrm); end $$;
grant execute on function _dgi(int,jsonb) to authenticated;
select _as_token((select id from auth.users where email='adm@x.test'),'adm@x.test','https://hub.test/auth/v1',true); select whoami();
SQL
cat "$OUT"
echo "reset role;"
echo "select count(*) as imported from parties where import_batch_id is not null;"
echo "select * from _gi limit 10;"
echo "select count(*) as server_refusals from _gi;"
echo "commit;"
} | docker exec -i gh26-attack psql -U postgres -v ON_ERROR_STOP=1 | grep -E "^ +[0-9]+ *$|f \||^ *[0-9]+ \||rows\)" 
rm -f "$OUT"
