#!/usr/bin/env bash
# Builds the three campus schemas from the newest verified backups, then rehearses loading them into a local stand-in
# for the hub. Touches no live project. Needs Docker. Output: build/<campus>.dump and build/target-<campus>-*.json
#   bash 6-build.sh        (add KEEP=1 to leave the stand-in running as container gh26-target)
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd); out="$here/build"; rm -rf "$out"; mkdir -p "$out"
wait_for() { until docker exec $1 pg_isready -h 127.0.0.1 >/dev/null 2>&1; do sleep 1; done; }
drop() { docker rm -f -v "$1" >/dev/null 2>&1 || true; }
trap 'drop gh26-work; [ -n "${KEEP:-}" ] || drop gh26-target' EXIT

key=0
for C in VSKP BLR HYD; do
  c=$(echo $C | tr A-Z a-z); key=$((key + 1))
  src=""
  for d in "$here"/backups/$C-*; do [ -f "$d/result.txt" ] && ! grep -q DIFFERENT "$d/result.txt" && src=$d; done
  [ -n "$src" ] || { echo "No verified backup for $C"; exit 1; }
  echo "== $C from ${src##*/}"
  echo "${src##*/}" >> "$out/sources.txt"
  drop gh26-work
  docker run -d --name gh26-work -e POSTGRES_PASSWORD=pw postgres:17 >/dev/null; wait_for gh26-work
  w() { docker exec -i gh26-work "$@"; }
  w psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$here/restore-prepare.sql"
  docker cp "$src/campus.dump" gh26-work:/tmp/campus.dump
  w bash -c 'pg_restore -l /tmp/campus.dump | grep -v " SCHEMA - public " > /tmp/list && pg_restore -U postgres -d postgres --exit-on-error -L /tmp/list /tmp/campus.dump'
  w psql -U postgres -X -q -v campus=$c -v lockkey=$key < "$here/4-transform.sql" >/dev/null
  w pg_dump -U postgres -Fc -n $c -n sheet_$c postgres > "$out/$c.dump"
done
drop gh26-work

echo "== loading all three into a stand-in for the hub"
drop gh26-target
docker run -d --name gh26-target -e POSTGRES_PASSWORD=pw postgres:17 >/dev/null; wait_for gh26-target
t() { docker exec -i gh26-target "$@"; }
t psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$here/target-prepare.sql"
t psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$here/5-load-prepare.sql"
for c in vskp blr hyd; do
  docker cp "$out/$c.dump" gh26-target:/tmp/$c.dump
  # Default privileges belong to Supabase's own roles and cannot be set by "postgres": leave them out.
  t bash -c "pg_restore -l /tmp/$c.dump | grep -v ' DEFAULT ACL ' > /tmp/$c.list && PGPASSWORD=pw pg_restore -h 127.0.0.1 -U postgres_hub -d postgres --no-owner --single-transaction --exit-on-error -L /tmp/$c.list /tmp/$c.dump"
done
t psql -U postgres -X -t -A -c "select 'target size: ' || pg_size_pretty(pg_database_size('postgres'))"

echo "== comparing each campus schema with its live backup"
i=0
for c in vskp blr hyd; do
  i=$((i + 1)); src="$here/backups/$(sed -n ${i}p "$out/sources.txt")"
  bash "$here/7-verify.sh" $c "$src" "$out" docker exec -i gh26-target psql -U postgres
done
