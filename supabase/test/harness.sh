#!/usr/bin/env bash
# Applies the migrations to a throwaway Postgres in Docker and runs the acceptance checks in checks.sql.
set -euo pipefail
cd "$(dirname "$0")/.."
NAME=gh26-sqltest
docker rm -f $NAME >/dev/null 2>&1 || true
docker run -d --name $NAME -e POSTGRES_PASSWORD=pw postgres:16 >/dev/null
trap 'docker rm -f $NAME >/dev/null 2>&1 || true' EXIT
until docker exec $NAME pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done
sleep 2
run() { docker exec -i $NAME psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
run < test/stub_auth.sql
for f in migrations/*.sql seed_dev.sql; do echo "== $f"; run < "$f"; done
echo "== checks"; run < test/checks.sql

# Fresh databases, built the way a real project is: setup_all.sql, then the campus file in a separate run. Then a reset
# and a second setup, to show reset_all.sql leaves nothing behind.
sdb() { local d=$1; shift; docker exec -i $NAME psql -U postgres -d "$d" -v ON_ERROR_STOP=1 -q "$@"; }
for c in blr hyd vskp; do
  docker exec $NAME psql -U postgres -q -c "create database campus_$c" >/dev/null
  sdb campus_$c < test/stub_auth.sql
  sdb campus_$c < setup_all.sql
  sdb campus_$c < campus/$c.sql
  out=$(sdb campus_$c -t -A -c "select (select count(*) from parties where deleted_at is null) || ',' || (select count(*) from party_contacts) || ',' || (select count(*) from staff_users where role = 'dev') || ',' || (select count(*) from staff_users where role = 'admin') || ',' || (select campus_code from event_settings) || ',' || (select security_step from event_settings) || ',' || (select count(*) from parties where lead_name !~ ('^' || upper(left('$c', 1))))" )
  echo "== campus $c: $out"
  case $c in blr) want='20,20,1,1,BLR,true,0';; hyd) want='20,20,1,1,HYD,false,0';; vskp) want='20,20,1,1,VSKP,false,0';; esac
  [ "$out" = "$want" ] || { echo "FAIL: campus $c expected $want"; exit 3; }
done
sdb campus_blr < reset_all.sql
left=$(sdb campus_blr -t -A -c "select count(*) from pg_tables where schemaname = 'public'")
[ "$left" = "0" ] || { echo "FAIL: reset left $left tables"; exit 3; }
sdb campus_blr < setup_all.sql
sdb campus_blr < campus/blr.sql
echo "== reset and setup again: ok"
