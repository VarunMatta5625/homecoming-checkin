#!/usr/bin/env bash
# Runs 11-load-hub.sh against an empty local stand-in for the hub, including its refusals. Touches no live project.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); n=gh26-hub-sim
before=$(ls "$here/loads" 2>/dev/null)
cleanup() {
  docker rm -f -v $n >/dev/null 2>&1; docker network rm gh26sim >/dev/null 2>&1
  # Remove only the load records this run made: they describe the stand-in and hold copies of real data.
  for d in "$here"/loads/*/; do [ -d "$d" ] && ! grep -qx "$(basename "$d")" <<<"$before" && rm -rf "$d"; done
}
trap cleanup EXIT
docker network create gh26sim >/dev/null 2>&1
docker rm -f -v $n >/dev/null 2>&1
docker run -d --name $n --network gh26sim -e POSTGRES_PASSWORD=pw postgres:17 >/dev/null
until docker exec $n pg_isready -h 127.0.0.1 >/dev/null 2>&1; do sleep 1; done
docker exec -i $n psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$here/target-prepare.sql"
load() { printf 'postgresql://postgres_hub@%s:5432/postgres\npw\n' $n | HUB_USER=postgres_hub DOCKER_NET=gh26sim PGSSLMODE=disable bash "$here/11-load-hub.sh" "$@" 2>&1 | grep -E '^(==|Already|Scans|  now|  at load|Nothing|--discard|LOADED|NOT VERIFIED|Next|VSKP|BLR|HYD|psql|ERROR|marker)' | grep -vE '^== (VSKP|BLR|HYD) from'; echo "-- exit ${PIPESTATUS[1]}"; }
sql() { docker exec -i $n psql -U postgres -X -q -t -A -c "$1"; }

echo "### 1. first load"; load
echo "### 2. second load without --reload must refuse"; sleep 1; load
echo "### 3. reload with nothing changed must work"; sleep 1; load --reload
sql "select nextval('vskp.event_seq')" >/dev/null
echo "### 4. reload after a hub change must refuse"; sleep 1; load --reload
echo "marker still there: $(sql "select last_value from vskp.event_seq")"
echo "### 5. reload with --discard-hub-changes must work"; sleep 1; load --reload --discard-hub-changes
echo "### 6. a load that fails half way must change nothing"
sql "set client_min_messages = warning; drop schema hyd cascade; drop schema sheet_hyd cascade; drop schema blr cascade; drop schema sheet_blr cascade; drop schema vskp cascade; drop schema sheet_vskp cascade; create schema sheet_hyd" >/dev/null
sleep 1; load
echo "campus schemas after the failed load: $(sql "select count(*) from pg_namespace where nspname in ('vskp','blr','hyd')")"
