#!/usr/bin/env bash
# Applies the Get Ready policy/holds migrations (each twice, to prove a second run
# does not fail) on top of the isolation and ownership migrations in a scratch
# Postgres database, then runs its behaviour tests. The database named by
# TEST_DB is dropped and recreated; never point this at a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-get_ready_policy_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t"
M="${MIGRATION:-supabase/migrations/20261207070000_get_ready_policy_holds.sql}"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" 2>/dev/null
$P -d "$DB" -f supabase/tests/vehicle_instance_isolation/00_stub.sql
$P -d "$DB" -f supabase/tests/get_ready_tasks/00_stub.sql
$P -d "$DB" -f supabase/tests/get_ready_policy/00_stub.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f supabase/migrations/20261206210000_vehicle_instance_evidence_isolation.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f supabase/migrations/20261207050000_get_ready_ownership_deadlines.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
M2="${MIGRATION2:-supabase/migrations/20261207080000_get_ready_unassigned_recipients.sql}"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M2"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M2"
$P -d "$DB" -f supabase/tests/get_ready_policy/10_behaviour.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
