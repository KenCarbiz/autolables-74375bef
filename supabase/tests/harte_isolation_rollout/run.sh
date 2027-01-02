#!/usr/bin/env bash
# Runs the Harte isolation rollout runbook (supabase/proposed/ops) against a
# throwaway database: isolation stub + migration 20261206210000 + the
# reviewed enforce switch from 20261207050000.
# Usage: PGHOST=/tmp/pgh PGPORT=55432 supabase/tests/harte_isolation_rollout/run.sh
set -euo pipefail
cd "$(dirname "$0")"
DB="harte_rollout_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
ENF=$(mktemp)
awk '/^CREATE OR REPLACE FUNCTION public.vehicle_instance_isolation_enforce/{p=1} p{print} p&&/^END; \$\$;/{exit}' \
  ../../migrations/20261207050000_get_ready_ownership_deadlines.sql > "$ENF"
P="psql -X -q -t -A -v ON_ERROR_STOP=1 -d $DB"
$P -f ../vehicle_instance_isolation/00_stub.sql -f 05_stub.sql >/dev/null
PGOPTIONS='-c client_min_messages=warning' $P -f ../../migrations/20261206210000_vehicle_instance_evidence_isolation.sql >/dev/null
$P -f 06_get_ready_hook.sql -f "$ENF" >/dev/null
rm -f "$ENF"
PGOPTIONS='-c client_min_messages=notice' $P -f 10_behaviour.sql 2>&1 | grep -E "ok  |FAILED|ERROR" | sed "s/^psql:[^ ]* NOTICE:  //"
