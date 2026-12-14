#!/usr/bin/env bash
# The repository's own database acceptance checks, run against a schema made by 4-transform.sql from a fresh database
# with fake data. Usage: bash 8-checks.sh <repo supabase dir> <sheet_copy migration>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); sb=$1; n=gh26-checks
docker rm -f -v $n >/dev/null 2>&1 || true
docker run -d --name $n -e POSTGRES_PASSWORD=pw postgres:17 >/dev/null
trap 'docker rm -f -v $n >/dev/null 2>&1 || true; rm -f "$here/build-checks.err"' EXIT
until docker exec $n pg_isready -h 127.0.0.1 >/dev/null 2>&1; do sleep 1; done
run() { docker exec -i $n psql -U postgres -X -q -v ON_ERROR_STOP=1 "$@"; }
run -c 'create database plain' -c 'create database moved' -c 'create role service_role nologin'
for db in plain moved; do
  run -d $db < "$sb/test/stub_auth.sql" >/dev/null
  # Laid out as on Supabase: citext in public, pgcrypto in extensions.
  run -d $db -c 'create schema extensions' -c 'create extension citext schema public' -c 'create extension pgcrypto schema extensions' -c 'grant usage on schema extensions to anon, authenticated' -c "alter database $db set search_path = public, extensions" >/dev/null
  for f in "$sb"/migrations/*.sql "$2" "$sb/seed_dev.sql"; do run -d $db < "$f" >/dev/null 2>"$here/build-checks.err" || { echo "FAILED $f"; tail -5 "$here/build-checks.err"; exit 1; }; done
done
run -d moved -v campus=blr -v lockkey=2 < "$here/4-transform.sql" >/dev/null
run -d moved -c 'alter database moved set search_path = blr, extensions'
# For this test only: let the signed-out role into the schema, so the checks reach each function's own refusal (the
# second lock). That the signed-out role is not let in at all is checked by 7-compare.mjs and below.
run -d moved -t -A -c "select 'signed-out role may use the campus schema: ' || has_schema_privilege('anon', 'blr', 'usage')"
run -d moved -c 'grant usage on schema blr to anon'
echo "plain database (as today):"
report() { local log; log=$(cat); { echo "$log" | grep -E -A8 'ERROR|FAIL:' | head -16; echo "$log" | grep -E 'ALL CHECKS' | head -3; echo "$log" | grep 'PASS:' | tail -1; } || true; echo "passed: $(echo "$log" | grep -c 'PASS:')"; }
{ run -d plain < "$sb/test/checks.sql" 2>&1 || true; } | report
echo "campus schema:"
{ C=blr perl -pe 's/\bpublic\b(?=\.|\x27)/$ENV{C}/g; s/schema public\b/schema $ENV{C}/g' "$sb/test/checks.sql" | run -d moved 2>&1 || true; } | report
