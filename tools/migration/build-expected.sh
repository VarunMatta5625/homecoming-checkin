#!/usr/bin/env bash
# Builds a throwaway database from the repository migrations and writes the inventory it should produce.
# Usage: build-expected.sh <repo supabase dir> <sheet_copy migration> <output json> [migration number to skip]
set -euo pipefail
sb=$1; sheet=$2; out=$3; skip=${4:-none}; here=$(cd "$(dirname "$0")" && pwd); n=gh26-expected
docker rm -f $n >/dev/null 2>&1 || true
docker run -d --name $n -e POSTGRES_PASSWORD=pw postgres:16 >/dev/null
trap 'docker rm -f $n >/dev/null 2>&1 || true' EXIT
until docker exec $n pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done; sleep 3
run() { docker exec -i $n psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
run < "$sb/test/stub_auth.sql" >/dev/null
for f in "$sb"/migrations/*.sql; do case $(basename "$f") in *0000"$skip"_*) continue;; esac; run < "$f" >/dev/null; done
run < "$sheet" >/dev/null
run -t -A < "$here/1-inventory.sql" > "$out"
