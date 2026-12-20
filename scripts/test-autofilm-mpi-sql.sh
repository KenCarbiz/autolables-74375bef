#!/usr/bin/env bash
# Applies the AutoFilm MPI inbound migration (twice, to prove it is
# idempotent) on top of the inventory-instance isolation migration in a
# scratch Postgres database, then runs its behaviour tests. The database named
# by TEST_DB is dropped and recreated; never point this at a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-autofilm_mpi_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t"
M=supabase/migrations/20261207060000_autofilm_mpi_inbound.sql
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" 2>/dev/null
$P -d "$DB" -f supabase/tests/vehicle_instance_isolation/00_stub.sql
$P -d "$DB" -f supabase/tests/autofilm_mpi/00_stub.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f supabase/migrations/20261206210000_vehicle_instance_evidence_isolation.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
$P -d "$DB" -f supabase/tests/autofilm_mpi/10_behaviour.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
