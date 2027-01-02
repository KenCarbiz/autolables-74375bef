#!/usr/bin/env bash
# TEST ONLY. The MarketPASS administration screens over the real route handler and the real SQL functions on a
# throwaway database with synthetic records, captured as screenshots. Sign-in and the session verifier are stand-ins.
# Nothing here is imported by the app.
#   pg_virtualenv -v 16 bash scripts/marketpass-admin-harness/run.sh <output-dir>
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
unset DATABASE_URL SUPABASE_DB_URL PGSERVICE PGSERVICEFILE
OUT="${1:?give an output directory}"
H=scripts/marketpass-admin-harness
DB="alx_shots_$$"
M=supabase/migrations
X=supabase/tests/marketpass_artwork_exchange
LOG="$(mktemp)"
BUILD="$(mktemp -d)"
P=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
cleanup(){ psql -X -q -d postgres -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1 || true; rm -rf "$LOG" "$BUILD"; }
trap cleanup EXIT
psql -X -q -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE \"$DB\""
"${P[@]}" -f supabase/tests/marketpass_snapshot/00_stub.sql >/dev/null 2>&1
"${P[@]}" -f supabase/tests/marketpass_media_integration/00_prelude.sql >/dev/null
"${P[@]}" -f "$X/00_entitlements_stub.sql" >/dev/null
{ echo "CREATE TABLE IF NOT EXISTS auth.users(id uuid PRIMARY KEY);"; for t in vehicle_source_records vehicle_facts vehicle_fact_conflicts; do sed -n "/^CREATE TABLE IF NOT EXISTS public.$t (/,/^);/p" "$M/20260727120000_vehicle_truth_layer.sql"; done; } | "${P[@]}" >/dev/null
CHAIN="$(cd "$M" && ls 20261210*_marketpass_*.sql)
$(cd "$M" && ls 20261211*_marketpass_*.sql | awk '$0 >= "20261211100000" && $0 < "20261211110000"')
20261212213000_marketpass_binding_receipt.sql
20261214100000_marketpass_generation_jobs_disabled.sql
20261214110000_marketpass_generation_lifecycle.sql
20261215100000_marketpass_consolidated_authority.sql"
apply(){ "${P[@]}" -f "$1" >/dev/null 2>"$LOG" || { echo "ERROR applying $1"; cat "$LOG"; exit 1; }; }
for f in $CHAIN; do apply "$M/$f"; done
# The proposed files, in the order test-marketpass-native-delivery-reads.sh applies them.
for f in 20261215180000_marketpass_artwork_library 20261215185000_marketpass_provider_reconciliation 20261215200000_marketpass_camera_design_authority 20261215210000_marketpass_admin_generation_projection 20261215220000_marketpass_photographic_design_authority 20261215225000_marketpass_approval_policy 20261215230000_marketpass_destination_activation 20261215240000_marketpass_plate_production_authority 20261215250000_marketpass_charge_settlement 20261216260000_marketpass_review_separation 20261216270000_marketpass_reviewer_provisioning 20261217100000_marketpass_generation_policy_hardening 20261217110000_marketpass_photo_design_subject_guard 20270101110000_marketpass_native_delivery_evidence 20270101120000_marketpass_native_delivery_reads 20270102110000_marketpass_admin_system; do apply "supabase/proposed/$f.sql"; done
apply supabase/tests/marketpass_native_delivery/05_fixture.sql
apply "$H/seed_generation.sql"
npx vite build --config "$H/vite.config.mjs" --outDir "$BUILD" --emptyOutDir >"$LOG" 2>&1 || { cat "$LOG"; exit 1; }
ALX_DB="$DB" HARNESS_DIST="$BUILD" HARNESS_OUT="$OUT" node "$H/shots.mjs"
