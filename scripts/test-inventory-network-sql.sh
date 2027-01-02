#!/usr/bin/env bash
# Applies the Files.com connector migrations to a scratch Postgres database and
# runs the inventory-network behaviour tests. Needs a local server:
#   PGHOST/PGPORT/PGUSER as for psql. The database named by TEST_DB is dropped
#   and recreated; never point this at a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-inventory_network_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
$P -d "$DB" -f supabase/tests/inventory_network/00_supabase_stub.sql
$P -d "$DB" -f drizzle/migrations/0004_filescom_inventory_connector.sql
$P -d "$DB" -f drizzle/migrations/0006_multistore_inventory_network.sql
$P -d "$DB" -f drizzle/migrations/0007_marketcheck_pilot_coordinator.sql
$P -d "$DB" -f drizzle/migrations/0008_marketcheck_bulk_feeds.sql
$P -d "$DB" -f drizzle/migrations/0087_scheduler_invocation_secret.sql
$P -d "$DB" -f supabase/tests/inventory_network/10_behaviour.sql
$P -d "$DB" -f supabase/tests/inventory_network/20_pilot_coordinator.sql
$P -d "$DB" -f supabase/tests/inventory_network/30_bulk_feeds.sql
$P -d "$DB" -f drizzle/migrations/0010_store_mapping_review.sql
$P -d "$DB" -f supabase/tests/inventory_network/40_mapping_review.sql
$P -d "$DB" -f drizzle/migrations/0012_snapshot_shrink_guard.sql
$P -d "$DB" -f supabase/tests/inventory_network/50_shrink_guard.sql
$P -d "$DB" -f drizzle/migrations/0014_inventory_duplicate_reconciliation.sql
$P -d "$DB" -f supabase/tests/inventory_network/60_dedupe_stub.sql
$P -d "$DB" -f supabase/tests/inventory_network/61_dedupe.sql
$P -d "$DB" -f drizzle/migrations/0016_feed_completeness_hold.sql
$P -d "$DB" -f drizzle/migrations/0021_held_feed_recovery_agreement.sql
$P -d "$DB" -f drizzle/migrations/0022_held_feed_unchanged_confirms.sql
$P -d "$DB" -f drizzle/migrations/0023_held_feed_ignore_retirement_review.sql
$P -d "$DB" -f supabase/tests/inventory_network/70_completeness_hold.sql
$P -d "$DB" -f supabase/tests/inventory_network/71_held_auto_confirm.sql
$P -d "$DB" -f supabase/tests/inventory_network/55_feed_completeness.sql
$P -d "$DB" -f supabase/tests/inventory_network/79_estimator_stub.sql
$P -d "$DB" -f drizzle/migrations/0009_passport_payment_estimator.sql
$P -d "$DB" -f supabase/proposed/20261108000000_canonical_store_registry.sql
$P -d "$DB" -f supabase/tests/inventory_network/80_canonical_store_registry.sql
$P -d "$DB" -f supabase/proposed/20261110000000_store_scope_primary_precedence.sql
$P -d "$DB" -f supabase/tests/inventory_network/90_store_scope.sql
$P -d "$DB" -f supabase/proposed/20261110000000_store_scope_primary_precedence.rollback.sql
$P -d "$DB" -f supabase/proposed/20261110000000_store_scope_primary_precedence.sql
$P -d "$DB" -f supabase/proposed/20261111000000_provider_dealer_mapping.sql
$P -d "$DB" -f supabase/tests/inventory_network/91_provider_dealer_mapping.sql
bash supabase/tests/inventory_network/92_mapping_concurrency.sh "$DB"
$P -d "$DB" -f supabase/tests/inventory_network/93_child_store_canary.sql
TICK=supabase/proposed/20270102000000_files_inventory_worker_tick_controls
TICK_SRC="SELECT md5(prosrc) FROM pg_proc WHERE proname = 'files_inventory_worker_tick'"
TICK_0087=$(psql -qtA -d "$DB" -c "$TICK_SRC")
# The open transaction hides scheduler_post, as if 0087 were not applied; it is never committed.
if OUT=$($P -d "$DB" -c "BEGIN; ALTER FUNCTION public.scheduler_post(text, jsonb, integer) RENAME TO scheduler_post_absent" -f "$TICK.sql" 2>&1); then
  echo "FAILED: the tick change installed without scheduler_post"; exit 1
fi
case "$OUT" in *"apply drizzle migration 0087 first"*) ;; *) echo "FAILED: unexpected refusal: $OUT"; exit 1;; esac
[ "$(psql -qtA -d "$DB" -c "$TICK_SRC")" = "$TICK_0087" ] || { echo "FAILED: a refused install changed the tick"; exit 1; }
echo "ok  the tick change refuses to install without migration 0087 and changes nothing"
$P -d "$DB" -f "$TICK.sql"
$P -d "$DB" -f supabase/tests/inventory_network/94_worker_schedule.sql
$P -d "$DB" -f "$TICK.rollback.sql"
[ "$(psql -qtA -d "$DB" -c "$TICK_SRC")" = "$TICK_0087" ] || { echo "FAILED: the rollback did not restore the 0087 tick"; exit 1; }
echo "ok  the rollback restores the 0087 tick"
$P -d "$DB" -f "$TICK.sql"
$P -d "$DB" -f supabase/proposed/20261111000000_provider_dealer_mapping.rollback.sql
$P -d "$DB" -f supabase/proposed/20261111000000_provider_dealer_mapping.sql
$P -d "$DB" -f supabase/proposed/20261112000000_group_inventory_view.sql
$P -d "$DB" -f supabase/tests/inventory_network/95_group_inventory_view.sql
$P -d "$DB" -f supabase/proposed/20261112000000_group_inventory_view.rollback.sql
$P -d "$DB" -f supabase/proposed/20261112000000_group_inventory_view.sql
