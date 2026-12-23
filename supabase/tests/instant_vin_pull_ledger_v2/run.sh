#!/usr/bin/env bash
# Runs the proposed Instant VIN pull ledger v2 against a throwaway database on a
# scratch PostgreSQL 16 (dblink is needed for the race). Usage:
#   PGHOST=127.0.0.1 PGPORT=55441 PGUSER=postgres supabase/tests/instant_vin_pull_ledger_v2/run.sh
set -euo pipefail
cd "$(dirname "$0")"
: "${PGHOST:=127.0.0.1}" "${PGPORT:=55441}" "${PGUSER:=postgres}"
export PGHOST PGPORT PGUSER
DB="instant_vin_ledger_v2_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
psql -X -q -t -A -v ON_ERROR_STOP=1 -v pghost="$PGHOST" -v pgport="$PGPORT" -d "$DB" -f 00_stub.sql -f 10_behaviour.sql 2>&1 \
  | sed "s/^psql:[^ ]* NOTICE:  //" | grep -v -E "^$|^t$|skipping"
