#!/usr/bin/env bash
# Runs the proposed Instant VIN settings guard against a throwaway database on a
# scratch PostgreSQL 16. Never point it at a hosted database. Usage:
#   PGHOST=127.0.0.1 PGPORT=55443 PGUSER=postgres supabase/tests/instant_vin_settings_guard/run.sh
set -euo pipefail
cd "$(dirname "$0")"
DB="ivguard_$$"
cleanup() { dropdb --if-exists "$DB" >/dev/null 2>&1 || true; }
trap cleanup EXIT
createdb "$DB"
out=$(psql -X -q -t -A -v ON_ERROR_STOP=1 -d "$DB" -f ../instant_vin_admin_controls/00_stub.sql -f 10_behaviour.sql 2>&1 \
  | sed -E "s/^psql:[^ ]* (NOTICE|WARNING):  //" | grep -v -E "^$|^t$|^void$|skipping" || true)
echo "$out"
if echo "$out" | grep -q -E "FAIL|ERROR"; then exit 1; fi
echo "$out" | grep -c "^PASS" | sed 's/^/PASS count: /'
