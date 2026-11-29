set -e
cd "/Users/varunmatta/Downloads/home is cmg/application/supabase"
docker rm -f gh26-attack >/dev/null 2>&1 || true
docker run -d --name gh26-attack -e POSTGRES_PASSWORD=pw postgres:16 >/dev/null
until docker exec gh26-attack pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done
sleep 2
run() { docker exec -i gh26-attack psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
run < test/stub_auth.sql
for f in migrations/*.sql seed_dev.sql; do run < "$f" >/dev/null; done
echo ready