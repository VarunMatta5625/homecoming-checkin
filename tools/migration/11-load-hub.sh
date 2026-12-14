#!/usr/bin/env bash
# Loads the three campus schemas into the hub project. THIS CHANGES A LIVE PROJECT: run it only on the day agreed.
#   bash 11-load-hub.sh                                    first load; refuses if a campus schema is already there
#   bash 11-load-hub.sh --reload                           replaces them; refuses if scans or guests changed on the hub
#   bash 11-load-hub.sh --reload --discard-hub-changes     replaces them anyway (trial scans); the old copy is saved first
# Take fresh backups (2-backup.sh) first: it loads the newest verified backup of each campus.
# Asks for the hub's Session pooler connection string and database password. Needs Docker.
# All three load in one transaction: either everything arrives or nothing changes.
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
reload="" discard=""
for a in "$@"; do case $a in --reload) reload=1 ;; --discard-hub-changes) discard=1 ;; *) echo "Unknown option $a"; exit 1 ;; esac; done
want=${HUB_USER:-postgres.<HUB_PROJECT_REF>}    # HUB_USER and DOCKER_NET exist for the local dry run only
net=${DOCKER_NET:-bridge}
docker info >/dev/null 2>&1 || { echo "Start Docker Desktop first."; exit 1; }
read -r -p "Session pooler connection string of the HUB: " url
re='^postgres(ql)?://([^:@]+)(:[^@]*)?@([^:/]+):([0-9]+)/([^?]+)'
[[ $url =~ $re ]] || { echo "That does not look like a connection string."; exit 1; }
user=${BASH_REMATCH[2]} host=${BASH_REMATCH[4]} port=${BASH_REMATCH[5]} db=${BASH_REMATCH[6]}
[[ $user == "$want" ]] || { echo "That is not the hub's session pooler (the user should be $want)."; exit 1; }
[[ $port == 6543 ]] && { echo "That is the Transaction pooler. Use the Session pooler (port 5432)."; exit 1; }
read -r -s -p "Database password: " PGPASSWORD; echo
export PGPASSWORD PGHOST="$host" PGPORT="$port" PGUSER="$user" PGDATABASE="$db" PGSSLMODE="${PGSSLMODE:-require}"

hub() { docker run --rm -i --network "$net" -e PGPASSWORD -e PGHOST -e PGPORT -e PGUSER -e PGDATABASE -e PGSSLMODE postgres:17 "$@"; }
ask() { hub psql -X -q -t -A -v ON_ERROR_STOP=1 -c "$1" </dev/null; }

echo "== looking at the hub"
there=$(ask "select string_agg(nspname, ' ' order by nspname) from pg_namespace where nspname in ('vskp','blr','hyd')")
public=$(ask "select count(*) from pg_class where relnamespace = 'public'::regnamespace")
[[ $public == 0 ]] || { echo "The hub's public schema is not empty. Stopping: this is not the project that was inventoried."; exit 1; }
if [[ -n $there && -z $reload ]]; then echo "Already on the hub: $there. Use --reload to replace. Nothing changed."; exit 1; fi

echo "== building and rehearsing from the newest backups"
bash "$here/6-build.sh" </dev/null

stamp=$(date +%Y%m%d-%H%M%S); out="$here/loads/$stamp"; mkdir -p "$out"; cp "$here/build/sources.txt" "$out/"
# Where the scan and guest counters stand. They only move when a scan or guest is written.
# Always listed in the same order, so two readings compare as text.
marks() { for c in blr hyd vskp; do if [[ " $there " == *" $c "* ]]; then echo "$c $(ask "select (select last_value from $c.event_seq) || ' ' || (select last_value from $c.change_seq)")"; fi; done; }

if [[ -n $there ]]; then
  echo "== saving what is on the hub now"
  args=""; for c in $there; do args="$args -n $c -n sheet_$c"; done
  hub pg_dump -Fc $args </dev/null > "$out/replaced.dump"
  last=""
  for d in "$here"/loads/*/; do if [[ -f "$d/marks.txt" ]]; then last=$d; fi; done
  if [[ -z $last ]] || [[ "$(marks)" != "$(cat "$last/marks.txt")" ]]; then
    echo "Scans or guests on the hub changed since it was loaded (or there is no record of the load):"
    echo "  now:     $(marks | tr '\n' ';')"
    echo "  at load: $([[ -n $last ]] && tr '\n' ';' < "$last/marks.txt" || echo unknown)"
    if [[ -z $discard ]]; then echo "Nothing changed. A copy of the hub's schemas is in $out/replaced.dump"; exit 4; fi
    echo "--discard-hub-changes given: replacing. The old copy stays in $out/replaced.dump"
  fi
fi

echo "== loading (one transaction)"
{
  echo "set client_min_messages = warning;"
  for c in $there; do echo "drop schema if exists $c cascade; drop schema if exists sheet_$c cascade;"; done
  cat "$here/5-load-prepare.sql"
  for c in vskp blr hyd; do
    # Default privileges are left out: the "postgres" role may not set them all, and without them new objects are no more open.
    docker run --rm -i -v "$here/build:/b:ro" postgres:17 bash -c "pg_restore -l /b/$c.dump | grep -v ' DEFAULT ACL ' > /tmp/l && pg_restore --no-owner -L /tmp/l -f - /b/$c.dump" </dev/null
  done
} > "$out/load.sql"
hub psql -X -q -v ON_ERROR_STOP=1 --single-transaction -f - < "$out/load.sql" >/dev/null
rm -f "$out/load.sql"
there="vskp blr hyd"; marks > "$out/marks.txt"

echo "== comparing the hub with each campus backup"
i=0; bad=0
for c in vskp blr hyd; do
  i=$((i + 1)); src="$here/backups/$(sed -n ${i}p "$out/sources.txt")"
  bash "$here/7-verify.sh" $c "$src" "$out" docker run --rm -i --network "$net" -e PGPASSWORD -e PGHOST -e PGPORT -e PGUSER -e PGDATABASE -e PGSSLMODE postgres:17 psql || bad=1
done
unset PGPASSWORD
[[ $bad == 0 ]] || { echo "NOT VERIFIED. Do not expose the schemas. Send me the lines above."; exit 2; }
echo "LOADED AND VERIFIED. $(date)"
echo "Next, in the hub dashboard, Project Settings, Data API: exposed schemas vskp, blr, hyd; extra search path includes extensions; max rows 1000."
