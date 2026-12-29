#!/usr/bin/env bash
# Applies the PROPOSED lot-label replacement migration (twice, to prove it is
# idempotent) in a scratch Postgres database, runs its behaviour tests, then
# applies the rollback. The database named by TEST_DB is dropped and recreated;
# never point this at a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-lot_label_replacement_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t"
M=supabase/proposed/20261217000000_lot_label_replacement_tasks.sql
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" 2>/dev/null
$P -d "$DB" -f supabase/tests/lot_label_replacement/00_stub.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
$P -d "$DB" -f supabase/tests/lot_label_replacement/10_behaviour.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
$P -d "$DB" -f supabase/proposed/20261217000000_lot_label_replacement_tasks.rollback.sql
$P -d "$DB" -c "SELECT CASE WHEN to_regclass('public.lot_label_replacement_tasks') IS NULL THEN 'PASS rollback removes the table' ELSE 'FAIL rollback' END"
