#!/usr/bin/env bash
# Applies the integrity-evidence function (twice) to a scratch Postgres database
# and runs its behaviour tests. The database named by TEST_DB is dropped and
# recreated; never point this at a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-integrity_evidence_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t"
M="${MIGRATION:-supabase/migrations/20261230120000_integrity_evidence_counts.sql}"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" 2>/dev/null
$P -d "$DB" -f supabase/tests/integrity_evidence/00_stub.sql
$P -d "$DB" -f "$M"
$P -d "$DB" -f "$M"
$P -d "$DB" -f supabase/tests/integrity_evidence/10_behaviour.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
