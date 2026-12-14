#!/usr/bin/env bash
# Replaces the alumni list in the hub's campus schemas with one CSV. THIS CHANGES THE LIVE PROJECT.
#   bash load_hub.sh alumni_platform.csv             the new list, into vskp and hyd
#   bash load_hub.sh alumni_platform.csv vskp blr hyd    name the campuses to include blr (the real event record)
#   bash load_hub.sh alumni_all.csv                  switch vskp and hyd back to the earlier list
# Touches only <campus>.alumni, all in one transaction: either all change or none.
# Asks for the hub's Session pooler connection string and database password. Needs Docker.
set -euo pipefail
csv=${1:?Give the CSV file}
[[ -f $csv ]] || { echo "No such file: $csv"; exit 1; }
shift
campuses=${*:-vskp hyd}
for c in $campuses; do [[ $c == vskp || $c == blr || $c == hyd ]] || { echo "Unknown campus: $c"; exit 1; }; done
echo "Replacing the alumni list of: $campuses"
want=${HUB_USER:-postgres.<HUB_PROJECT_REF>}    # HUB_USER and DOCKER_NET exist for the local test only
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

{
  echo "set statement_timeout = 0;"
  for c in $campuses; do
    # Not "restart identity": a phone still holding the old list must not get someone else's contact for an old id.
    echo "truncate $c.alumni;"
    echo "copy $c.alumni (regd,name,campus,batch_year,school,course,department,mobile,email) from stdin with (format csv, header match);"
    cat "$csv"
    echo '\.'
  done
  for c in $campuses; do echo "select '$c' as campus, count(*) as alumni from $c.alumni;"; done
} | docker run --rm -i --network "$net" -e PGPASSWORD -e PGHOST -e PGPORT -e PGUSER -e PGDATABASE -e PGSSLMODE \
      postgres:17 psql -X -q -v ON_ERROR_STOP=1 --single-transaction -f -
echo "DONE. $(date)"
