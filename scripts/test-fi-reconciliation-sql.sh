#!/usr/bin/env bash
# Applies the evidence-integrity and F&I reconciliation migrations to a
# scratch Postgres database (the latter twice) and runs its behaviour tests.
# The database named by TEST_DB is dropped and recreated; never point this at
# a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-fi_reconciliation_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t"
M=supabase/migrations/20261207000000_fi_price_reconciliation.sql
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" 2>/dev/null
$P -d "$DB" -f supabase/tests/fi_reconciliation/00_stub.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f supabase/migrations/20261206230000_evidence_integrity.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
$P -d "$DB" -f supabase/tests/fi_reconciliation/10_behaviour.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
G=supabase/migrations/20261207020000_fi_price_gate.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$G"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$G"
$P -d "$DB" -f supabase/tests/fi_reconciliation/20_gate.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
