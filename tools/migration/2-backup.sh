#!/usr/bin/env bash
# Backs up one campus database and proves the copy restores. Only reads from the live project.
#   bash 2-backup.sh BLR      (also VSKP, HYD)
# Asks for the project's Session pooler connection string (dashboard, Connect; leave [YOUR-PASSWORD] as it is) and then
# the database password, which is not shown, saved or passed on a command line.
# The backup holds real personal data. It stays in backups/ beside this script, readable by you only. Needs Docker.
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
case "${1:-}" in
  VSKP) ref=<OLD_VSKP_REF> ;;
  BLR)  ref=<OLD_BLR_REF> ;;
  HYD)  ref=<OLD_HYD_REF> ;;
  *) echo "Usage: bash 2-backup.sh VSKP|BLR|HYD"; exit 1 ;;
esac
docker info >/dev/null 2>&1 || { echo "Start Docker Desktop first."; exit 1; }
read -r -p "Session pooler connection string of $1: " url
re='^postgres(ql)?://([^:@]+)(:[^@]*)?@([^:/]+):([0-9]+)/([^?]+)'
[[ $url =~ $re ]] || { echo "That does not look like a connection string."; exit 1; }
user=${BASH_REMATCH[2]} host=${BASH_REMATCH[4]} port=${BASH_REMATCH[5]} db=${BASH_REMATCH[6]}
[[ $user == "postgres.$ref" ]] || { echo "That string is not $1's session pooler (the user should be postgres.$ref)."; exit 1; }
[[ $port == 6543 ]] && { echo "That is the Transaction pooler. Use the Session pooler (port 5432)."; exit 1; }
read -r -s -p "Database password: " PGPASSWORD; echo
export PGPASSWORD PGHOST="$host" PGPORT="$port" PGUSER="$user" PGDATABASE="$db" PGSSLMODE="${PGSSLMODE:-require}"

out="$here/backups/$1-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$out"
live() { docker run --rm -i -e PGPASSWORD -e PGHOST -e PGPORT -e PGUSER -e PGDATABASE -e PGSSLMODE postgres:17 "$@"; }
# default_transaction_read_only: the reading sessions cannot write even by mistake.
readsql() { { echo "set session characteristics as transaction read only;"; cat "$1"; } | live psql -X -q -t -A -v ON_ERROR_STOP=1; }

echo "1/4 reading the live project"
readsql "$here/1-inventory.sql" > "$out/live-inventory.json"
readsql "$here/3-fingerprint.sql" > "$out/live-fingerprint.json"
echo "2/4 dumping"
live pg_dump -Fc -n public -n sheet > "$out/campus.dump"
# The dump takes its own snapshot. Reading again tells a bad copy apart from a database that changed in the meantime.
readsql "$here/3-fingerprint.sql" > "$out/live-fingerprint-after.json"
unset PGPASSWORD
if ! cmp -s <(grep '^{' "$out/live-fingerprint.json") <(grep '^{' "$out/live-fingerprint-after.json"); then
  echo "$1: something wrote to the database during the backup (an open phone does). Close the app on phones and run it again."
  exit 3
fi

echo "3/4 restoring into a throwaway local database"
n=gh26-restore-check
# -v also removes the container's data volume: it holds a copy of real personal data.
docker rm -f -v $n >/dev/null 2>&1 || true
docker run -d --name $n -e POSTGRES_PASSWORD=pw postgres:17 >/dev/null
trap 'docker rm -f -v $n >/dev/null 2>&1 || true' EXIT
until docker exec $n pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; do sleep 1; done
copy() { docker exec -i $n "$@"; }
sql() { copy psql -U postgres -X -q -v ON_ERROR_STOP=1 "$@"; }
sql < "$here/restore-prepare.sql"
docker cp "$out/campus.dump" $n:/tmp/campus.dump
# The local database already has a "public" schema, so leave that one entry out of the restore.
copy bash -c 'pg_restore -l /tmp/campus.dump | grep -v " SCHEMA - public " > /tmp/list && pg_restore -U postgres -d postgres --exit-on-error -L /tmp/list /tmp/campus.dump'
sql -t -A < "$here/1-inventory.sql" > "$out/copy-inventory.json"
sql -t -A < "$here/3-fingerprint.sql" > "$out/copy-fingerprint.json"

echo "4/4 comparing"
j() { grep '^{' "$out/$1.json"; }
sql -A -F ' ' -P footer=off -v live_inv="$(j live-inventory)" -v live_fp="$(j live-fingerprint)" -v copy_inv="$(j copy-inventory)" -v copy_fp="$(j copy-fingerprint)" < "$here/compare.sql" | tee "$out/result.txt"
if grep -q DIFFERENT "$out/result.txt"; then echo "$1: NOT VERIFIED. Send me $out/result.txt"; exit 2; fi
echo "$1: VERIFIED. Backup in $out"
