#!/usr/bin/env bash
# Applies the evidence-integrity migration (twice) to a scratch Postgres
# database and runs its behaviour tests. The database named by TEST_DB is
# dropped and recreated; never point this at a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-evidence_integrity_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t"
M=supabase/migrations/20261206230000_evidence_integrity.sql
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" 2>/dev/null
$P -d "$DB" -f supabase/tests/evidence_integrity/00_stub.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
$P -d "$DB" -f supabase/tests/evidence_integrity/10_behaviour.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
M2=supabase/migrations/20261207040000_evidence_guard_generated_columns.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M2"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M2"
$P -d "$DB" -f supabase/tests/evidence_integrity/20_generated_columns.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
