#!/usr/bin/env bash
# Runs the proposed handover RPC against a throwaway database on a scratch
# PostgreSQL. Usage: PGHOST=/tmp/pgh PGPORT=55432 supabase/tests/install_proof_review/run.sh
set -euo pipefail
cd "$(dirname "$0")"
DB="proofreview_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
psql -X -q -t -A -v ON_ERROR_STOP=1 -d "$DB" -f 00_stub.sql -f 10_behaviour.sql 2>&1 | sed "s/^psql:[^ ]* NOTICE:  //" | grep -v "^$"
