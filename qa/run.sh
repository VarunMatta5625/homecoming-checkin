#!/usr/bin/env bash
# Usage: qa/run.sh qa/attack_2.sql  (fresh Docker DB with all migrations, then the attack file)
set -e
cd "$(dirname "$0")/.."
bash qa/attack_up.sh >/dev/null
docker exec -i gh26-attack psql -U postgres -v ON_ERROR_STOP=1 -q < qa/attack_pre.sql >/dev/null
for f in "$@"; do docker exec -i gh26-attack psql -U postgres -v ON_ERROR_STOP=1 < "$f" 2>&1 | grep -v '^CREATE\|^GRANT\|^DO$\|^$'; done
