#!/usr/bin/env bash
# Local check that probe_campus.sql reads the right thing: all migrations -> all done; migrations 1-16 -> 17..19 not done.
set -e
cd "$(dirname "$0")/../../supabase"
for mode in all upto16; do
  docker rm -f gh26-probe >/dev/null 2>&1 || true
  docker run -d --name gh26-probe -e POSTGRES_PASSWORD=pw postgres:16 >/dev/null
  until docker exec gh26-probe pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done; sleep 2
  run() { docker exec -i gh26-probe psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
  run < test/stub_auth.sql
  for f in migrations/*.sql; do
    n=$(basename "$f" | cut -c13-14)
    if [ "$mode" = upto16 ] && [ "$n" -gt 16 ]; then continue; fi
    run < "$f" >/dev/null
  done
  echo "== $mode"; docker exec -i gh26-probe psql -U postgres -x < ../qa/prod/probe_campus.sql
  docker exec -i gh26-probe psql -U postgres -c "select 1" >/dev/null
done
docker rm -f gh26-probe >/dev/null
