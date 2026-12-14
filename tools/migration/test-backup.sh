#!/usr/bin/env bash
# Tries 2-backup.sh against a local stand-in for a campus project (fake data). Usage: test-backup.sh <repo supabase dir> <sheet migration>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); sb=$1; n=gh26-fake-live; ref=<OLD_BLR_REF>; work=$(mktemp -d)
docker rm -f -v $n >/dev/null 2>&1 || true
docker run -d --name $n -e POSTGRES_PASSWORD=pw -p 55432:5432 postgres:17 >/dev/null
trap 'docker rm -f -v $n >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
until docker exec $n pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; do sleep 1; done
sql() { docker exec -i $n psql -U postgres -X -q -v ON_ERROR_STOP=1 "$@" >/dev/null; }
sql < "$sb/test/stub_auth.sql"
sql -c 'create schema extensions' -c 'create extension citext schema public' -c 'create extension pgcrypto schema extensions'
sql < "$sb/setup_all.sql"; sql < "$sb/campus/blr.sql"; sql < "$2"
sql -c "create role \"postgres.$ref\" login superuser password 'pw'"
cp "$here"/*.sql "$here/2-backup.sh" "$work/"
printf '%s\n%s\n' "postgresql://postgres.$ref:[YOUR-PASSWORD]@host.docker.internal:55432/postgres" pw | PGSSLMODE=disable bash "$work/2-backup.sh" BLR || status=$?
if [ -n "${KEEP:-}" ]; then cp -R "$work/backups/." "$KEEP/"; fi
exit ${status:-0}
