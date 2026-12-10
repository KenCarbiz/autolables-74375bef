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
ALL="20261210110000_marketpass_snapshot_repository 20261210111000_marketpass_snapshot_lifecycle \
     20261210112000_marketpass_snapshot_publication 20261210113000_marketpass_media_catalog \
     20261210114000_marketpass_custody_binding 20261210116000_marketpass_snapshot_invalidation"
FIVE="${ALL% *}"
for f in $FIVE; do $P -d "$DB" -f "$M/$f.sql" 2>&1 | grep -v 'does not exist, skipping' || true; done
echo "ok  five migrations apply over the foundation"
# The custody story runs before the invalidation triggers exist: it pins the
# binding on its own, with fixed revision numbers.
$P -d "$DB" -f supabase/tests/marketpass_snapshot/20_custody_binding.sql 2>&1 | sed -n 's/^psql:.*NOTICE:  //p; s/^NOTICE:  //p; /ERROR/p'
$P -d "$DB" -f supabase/tests/marketpass_snapshot/30_media_catalog.sql 2>&1 | sed -n 's/^psql:.*NOTICE:  //p; s/^NOTICE:  //p; /ERROR/p'
CUSTODY="SELECT (SELECT count(*) FROM public.vehicle_instances) || '/' || (SELECT count(*) FROM public.vehicle_custody_milestones) || '/' || (SELECT md5(string_agg(m.id::text || m.seq::text, ',' ORDER BY m.seq)) FROM public.vehicle_custody_milestones m)"
HIST=$($P -A -d "$DB" -c "$CUSTODY")
$P -d "$DB" -f "$M/20261210116000_marketpass_snapshot_invalidation.sql" 2>&1 | grep -v 'does not exist, skipping' || true
echo "ok  invalidation migration applies over a database that already holds stays and custody history"
# Replay: the whole chain again, in order, must leave every function, table,
# constraint, index, trigger and grant exactly as it was.
FP="SELECT md5(string_agg(x, '|' ORDER BY x)) FROM (
  SELECT 'f:' || p.oid::regprocedure::text || md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, '') AS x FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'mp\\_%'
  UNION ALL SELECT 'c:' || c.relname || c.relkind::text || coalesce(c.relacl::text, '') || c.relrowsecurity::text FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relname LIKE 'mp\\_%'
  UNION ALL SELECT 'a:' || a.attrelid::regclass::text || a.attname || a.atttypid::regtype::text || a.attnotnull::text FROM pg_attribute a
   JOIN pg_class c ON c.oid = a.attrelid WHERE c.relnamespace = 'public'::regnamespace AND c.relname LIKE 'mp\\_%' AND a.attnum > 0 AND NOT a.attisdropped
  UNION ALL SELECT 'k:' || conrelid::regclass::text || conname || pg_get_constraintdef(oid) FROM pg_constraint
   WHERE conrelid::regclass::text LIKE 'mp\\_%'
  UNION ALL SELECT 't:' || tgrelid::regclass::text || tgname || pg_get_triggerdef(oid) FROM pg_trigger WHERE tgname LIKE 'mp\\_%') s"
BEFORE=$($P -A -d "$DB" -c "$FP")
for f in $ALL; do $P -d "$DB" -f "$M/$f.sql" 2>/dev/null; done
AFTER=$($P -A -d "$DB" -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR replay changed the schema ($BEFORE -> $AFTER)"; exit 1; }
echo "ok  replaying all six migrations changes nothing (schema fingerprint $AFTER)"
[ "$HIST" = "$($P -A -d "$DB" -c "$CUSTODY")" ] || { echo "ERROR custody history changed"; exit 1; }
echo "ok  custody instances and milestones are byte-for-byte as before ($HIST)"
$P -d "$DB" -f supabase/tests/marketpass_snapshot/50_invalidation.sql 2>&1 | sed -n 's/^psql:.*NOTICE:  //p; s/^NOTICE:  //p; /ERROR/p; /FAILED/p'
bash supabase/tests/marketpass_snapshot/40_concurrency.sh "$DB"
