#!/usr/bin/env bash
# Applies the install-proof fail-closed migration to a scratch Postgres
# database and runs its behaviour tests. The database named by TEST_DB is
# dropped and recreated; never point this at a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-install_proof_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
$P -d "$DB" -f supabase/tests/install_proof/00_stub.sql
$P -d "$DB" -f supabase/migrations/20261206200000_install_proof_fail_closed.sql
$P -d "$DB" -f supabase/migrations/20261206200000_install_proof_fail_closed.sql
$P -d "$DB" -f supabase/tests/install_proof/10_behaviour.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
