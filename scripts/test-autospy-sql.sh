#!/usr/bin/env bash
# Applies the AutoSpy migrations over a stand-in of the shared tenant tables in
# a scratch Postgres database and runs their behaviour checks. Needs a local
# server: PGHOST/PGPORT/PGUSER as for psql. The database named by TEST_DB is
# dropped and recreated; never point this at a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-autospy_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
$P -d "$DB" -f supabase/tests/autospy/foundation_stub.sql
for f in supabase/migrations/*_autospy_*.sql; do
  $P -d "$DB" -f "$f"
  $P -d "$DB" -f "$f"
  echo "ok  $(basename "$f") applies twice"
done
for t in supabase/tests/autospy/[0-9]*.sql; do
  $P -d "$DB" -f "$t" 2>&1 | sed -n 's/^psql:.*NOTICE:  //p; s/^NOTICE:  //p; /ERROR/p'
done
