#!/usr/bin/env bash
# Differential test: the phone's stage and undo rules against the real push_batch. Usage: qa/diff_run.sh [seed] [scenarios]
set -e
cd "$(dirname "$0")/.."
OUT=${TMPDIR:-/tmp}/diff_$$.sql
DIFF_OUT=$OUT DIFF_SEED=${1:-42} DIFF_N=${2:-400} npx vitest run src/test/diffGen.test.ts >/dev/null
bash qa/attack_up.sh >/dev/null
docker exec -i gh26-attack psql -U postgres -v ON_ERROR_STOP=1 -q < qa/attack_pre.sql >/dev/null
{
cat <<'SQL'
create table _diff (sc int, step int, op text, want text, got text);
create table _expect (party uuid, sa int, ss int, sk int, ea int, es int, ek int, da int, ds int, dk int);
grant all on _expect to authenticated;
grant all on _diff to authenticated;
create function _dpb(sc int, step int, op text, item jsonb, want text) returns void language plpgsql as $$
declare r jsonb; st text;
begin
  r := push_batch(jsonb_build_array(item)); st := r->0->>'status';
  if st is distinct from want then insert into _diff values (sc, step, op, want, st || ': ' || coalesce(r->0->>'reason','')); end if;
end $$;
grant execute on function _dpb(int,int,text,jsonb,text) to authenticated;
SQL
echo "begin;"
cat "$OUT"
echo "reset role;"
echo "select count(*) as scenarios_ops from scan_events;"
echo "select * from _diff order by sc, step limit 30;"
echo "select count(*) as totals_checked, count(*) filter (where (v.security_alumnus,v.security_spouse,v.security_kids,v.entry_alumnus,v.entry_spouse,v.entry_kids,v.dinner_alumnus,v.dinner_spouse,v.dinner_kids) is distinct from (e.sa,e.ss,e.sk,e.ea,e.es,e.ek,e.da,e.ds,e.dk)) as total_mismatches from _expect e join party_state v on v.party_id = e.party;"
echo "select count(*) as mismatches from _diff;"
echo "commit;"
} | docker exec -i gh26-attack psql -U postgres -v ON_ERROR_STOP=1
rm -f "$OUT"
