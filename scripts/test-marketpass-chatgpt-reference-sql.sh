#!/usr/bin/env bash
# Reference SQL for ChatGPT adoption (ChatGPT owns both): OEM steering calibration authority (C10) and Customer Room
# per-layout camera profiles (C9). Scratch database only.
# Optional argument 16 or 17 asserts the server major version. Creates and drops one database named alx_steer_<pid>.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
unset DATABASE_URL SUPABASE_DB_URL PGSERVICE PGSERVICEFILE
WANT="${1:-}"
case "$WANT" in ""|16|17) ;; *) echo "Use 16 or 17" >&2; exit 2;; esac
DB="alx_ref_$$"
M=supabase/migrations
X=supabase/tests/marketpass_artwork_exchange
REF=supabase/proposed/chatgpt-reference/20261218100000_marketpass_oem_steering_calibration.reference.sql
CRREF=supabase/proposed/chatgpt-reference/20261218110000_marketpass_customer_room_camera_profiles.reference.sql
PROPOSED="supabase/proposed/20261215180000_marketpass_artwork_library.sql supabase/proposed/20261215185000_marketpass_provider_reconciliation.sql supabase/proposed/20261215200000_marketpass_camera_design_authority.sql supabase/proposed/20261215210000_marketpass_admin_generation_projection.sql supabase/proposed/20261215220000_marketpass_photographic_design_authority.sql supabase/proposed/20261215225000_marketpass_approval_policy.sql supabase/proposed/20261215230000_marketpass_destination_activation.sql supabase/proposed/20261215240000_marketpass_plate_production_authority.sql supabase/proposed/20261215250000_marketpass_charge_settlement.sql supabase/proposed/20261216260000_marketpass_review_separation.sql supabase/proposed/20261216270000_marketpass_reviewer_provisioning.sql"
LOG="$(mktemp)"
psql_admin(){ psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
P=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
cleanup(){ psql_admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1 || true; rm -f "$LOG"; }
trap cleanup EXIT
MAJOR=$(psql_admin -At -c "show server_version_num" | cut -c1-2)
[ -z "$WANT" ] || [ "$WANT" = "$MAJOR" ] || { echo "ERROR server major version is $MAJOR, wanted $WANT" >&2; exit 1; }
psql_admin -c "CREATE DATABASE \"$DB\""
"${P[@]}" -f supabase/tests/marketpass_snapshot/00_stub.sql >/dev/null 2>&1
"${P[@]}" -f supabase/tests/marketpass_media_integration/00_prelude.sql >/dev/null
"${P[@]}" -f "$X/00_entitlements_stub.sql" >/dev/null
CHAIN="$(cd "$M" && ls 20261210*_marketpass_*.sql)
$(cd "$M" && ls 20261211*_marketpass_*.sql | awk '$0 >= "20261211100000" && $0 < "20261211110000"')
20261212213000_marketpass_binding_receipt.sql
20261214100000_marketpass_generation_jobs_disabled.sql
20261214110000_marketpass_generation_lifecycle.sql
20261215100000_marketpass_consolidated_authority.sql"
for f in $CHAIN; do "${P[@]}" -f "$M/$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
if "${P[@]}" -f "$REF" >/dev/null 2>"$LOG"; then echo "ERROR reference applied without 20261216270000"; exit 1; fi
grep -q "requires 20261211105100, 20261214100000 and 20261216270000" "$LOG" || { cat "$LOG"; echo "ERROR wrong refusal"; exit 1; }
echo "ok  reference refuses to apply without its prerequisites"
if "${P[@]}" -f "$CRREF" >/dev/null 2>"$LOG"; then echo "ERROR Customer Room reference applied without 20261215220000"; exit 1; fi
grep -q "requires 20261211105500 and 20261215220000" "$LOG" || { cat "$LOG"; echo "ERROR wrong refusal"; exit 1; }
echo "ok  Customer Room reference refuses to apply without its prerequisites"
for f in $PROPOSED; do "${P[@]}" -f "$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
for round in 1 2 3; do for f in "$REF" "$CRREF"; do "${P[@]}" -f "$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f (round $round)"; cat "$LOG"; exit 1; }; done; done
echo "ok  both references applied and replayed"
OUT=$("${P[@]}" -f supabase/tests/marketpass_steering_reference/10_reference.sql 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR 10_reference.sql failed"; exit 1; }
echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR 10_reference.sql"; exit 1; }
N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
[ "$N" -gt 0 ] || { echo "ERROR 10_reference.sql made no assertions"; exit 1; }
echo "ok  steering 10_reference.sql: $N assertions"
OUT=$("${P[@]}" -f supabase/tests/marketpass_customer_room_reference/10_reference.sql 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR customer room 10_reference.sql failed"; exit 1; }
echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR customer room 10_reference.sql"; exit 1; }
N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
[ "$N" -gt 0 ] || { echo "ERROR customer room 10_reference.sql made no assertions"; exit 1; }
echo "ok  customer room 10_reference.sql: $N assertions"
echo "marketpass ChatGPT reference SQL (C9, C10) passed on $(psql_admin -At -c 'show server_version')"
