#!/usr/bin/env bash
# The app's own data layer against PostgREST over a fresh local copy of the merged database. Touches no live project.
#   bash 9-e2e.sh <app folder>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); app=$1
KEEP=1 bash "$here/6-build.sh"
cleanup() { rm -f "$app/src/backend/zz-e2e.test.ts"; docker rm -f -v gh26-rest gh26-target >/dev/null 2>&1 || true; docker network rm gh26net >/dev/null 2>&1 || true; }
trap cleanup EXIT
docker network create gh26net >/dev/null 2>&1 || true
docker network connect gh26net gh26-target
docker rm -f gh26-rest >/dev/null 2>&1 || true
docker run -d --name gh26-rest --network gh26net -p 127.0.0.1:3939:3000 \
  -e PGRST_DB_URI=postgres://authenticator:pw@gh26-target:5432/postgres -e PGRST_DB_SCHEMAS=public,vskp,blr,hyd \
  -e PGRST_DB_EXTRA_SEARCH_PATH=public,extensions -e PGRST_DB_ANON_ROLE=anon -e PGRST_DB_MAX_ROWS=1000 \
  -e PGRST_JWT_SECRET=local-test-secret-local-test-secret-123 postgrest/postgrest >/dev/null
until curl -s -o /dev/null http://127.0.0.1:3939/; do sleep 1; done
sleep 2
E2E=$(docker exec -i gh26-target psql -U postgres -X -q -t -A -v ON_ERROR_STOP=1 < "$here/9-picks.sql"); export E2E
cd "$app"
cp "$here/e2e.test.ts" src/backend/zz-e2e.test.ts
echo "== app against the merged copy"
npx vitest run src/backend/zz-e2e.test.ts
