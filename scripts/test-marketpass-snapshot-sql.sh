#!/usr/bin/env bash
# Applies the MarketPASS snapshot migrations to scratch Postgres databases and
# runs their behaviour checks. Needs a local server: PGHOST/PGPORT/PGUSER as for
# psql. The databases named below are dropped and recreated; never point this
# at a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-marketpass_snapshot_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t"
M=supabase/migrations
# 1. Original stand-in harness for the first three migrations, unchanged.
$P -d postgres -c "DROP DATABASE IF EXISTS ${DB}_scratch" -c "CREATE DATABASE ${DB}_scratch"
$P -d "${DB}_scratch" -f supabase/tests/marketpass_snapshot/10_scratch.sql | grep -q 'assertions passed'
echo "ok  10_scratch stand-in assertions"
# 2. Full chain over the vehicle history foundation with hosted default grants.
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
$P -d "$DB" -f supabase/tests/marketpass_snapshot/00_stub.sql
for f in 20261210110000_marketpass_snapshot_repository 20261210111000_marketpass_snapshot_lifecycle \
         20261210112000_marketpass_snapshot_publication 20261210113000_marketpass_media_catalog \
         20261210114000_marketpass_custody_binding; do
  $P -d "$DB" -f "$M/$f.sql"
done
echo "ok  five migrations apply over the foundation"
$P -d "$DB" -f "$M/20261210114000_marketpass_custody_binding.sql"
echo "ok  custody binding migration applies twice"
$P -d "$DB" -f supabase/tests/marketpass_snapshot/20_custody_binding.sql 2>&1 | sed -n 's/^psql:.*NOTICE:  //p; s/^NOTICE:  //p; /ERROR/p'
$P -d "$DB" -f supabase/tests/marketpass_snapshot/30_media_catalog.sql 2>&1 | sed -n 's/^psql:.*NOTICE:  //p; s/^NOTICE:  //p; /ERROR/p'
bash supabase/tests/marketpass_snapshot/40_concurrency.sh "$DB"
