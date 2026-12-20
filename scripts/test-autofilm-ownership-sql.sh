#!/usr/bin/env bash
# Applies the AutoFilm ownership handoff migration over a stand-in of the
# vehicle history foundation in a scratch Postgres database and runs its
# behaviour checks. Needs a local server: PGHOST/PGPORT/PGUSER as for psql.
# The database named by TEST_DB is dropped and recreated; never point this at
# a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-autofilm_ownership_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
$P -d "$DB" -f supabase/tests/autofilm_ownership/foundation_stub.sql
$P -d "$DB" -f supabase/migrations/20261207200000_autofilm_delivery_ownership.sql
# Idempotent: a second apply changes nothing and does not fail.
$P -d "$DB" -f supabase/migrations/20261207200000_autofilm_delivery_ownership.sql
echo "ok  migration applies twice"
$P -d "$DB" -f supabase/tests/autofilm_ownership/10_behaviour.sql 2>&1 | sed -n 's/^psql:.*NOTICE:  //p; s/^NOTICE:  //p'
$P -d "$DB" -f supabase/migrations/20261208200000_autofilm_ownership_multi_rooftop.sql
$P -d "$DB" -f supabase/migrations/20261208200000_autofilm_ownership_multi_rooftop.sql
echo "ok  multi-rooftop migration applies twice"
$P -d "$DB" -f supabase/tests/autofilm_ownership/20_multi_rooftop.sql 2>&1 | sed -n 's/^psql:.*NOTICE:  //p; s/^NOTICE:  //p'
