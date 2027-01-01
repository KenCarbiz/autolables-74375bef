#!/usr/bin/env bash
# The four native MarketPASS delivery reads (proposed migration) on a scratch database, then the delivery
# authority fed by them. Needs Node 22 and a PostgreSQL server reachable with the libpq environment. Optional
# argument 16 or 17 asserts the server major version. Creates and drops one database named alx_nat_<pid>;
# never reads a hosted connection string.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
unset DATABASE_URL SUPABASE_DB_URL PGSERVICE PGSERVICEFILE
WANT="${1:-}"
case "$WANT" in ""|16|17) ;; *) echo "Use 16 or 17" >&2; exit 2;; esac
DB="alx_nat_$$"
M=supabase/migrations
X=supabase/tests/marketpass_artwork_exchange
T=supabase/tests/marketpass_native_delivery
MINE=supabase/proposed/20270101120000_marketpass_native_delivery_reads
PROPOSED="supabase/proposed/20261215180000_marketpass_artwork_library.sql supabase/proposed/20261215185000_marketpass_provider_reconciliation.sql supabase/proposed/20261215200000_marketpass_camera_design_authority.sql supabase/proposed/20261215210000_marketpass_admin_generation_projection.sql supabase/proposed/20261215220000_marketpass_photographic_design_authority.sql supabase/proposed/20261215225000_marketpass_approval_policy.sql supabase/proposed/20261215230000_marketpass_destination_activation.sql supabase/proposed/20261215240000_marketpass_plate_production_authority.sql supabase/proposed/20261215250000_marketpass_charge_settlement.sql supabase/proposed/20261216260000_marketpass_review_separation.sql supabase/proposed/20261216270000_marketpass_reviewer_provisioning.sql supabase/proposed/20261217100000_marketpass_generation_policy_hardening.sql supabase/proposed/20261217110000_marketpass_photo_design_subject_guard.sql"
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
echo "ok  $(echo "$CHAIN" | grep -c .) prerequisite migrations applied in order"
if "${P[@]}" -f "$MINE.sql" >/dev/null 2>"$LOG"; then echo "ERROR applied without its proposed prerequisites"; exit 1; fi
grep -q 'requires 20261215180000, 20261215225000 and 20261217100000' "$LOG" || { echo "ERROR wrong refusal"; cat "$LOG"; exit 1; }
echo "ok  refuses to apply without its proposed prerequisites"
for f in $PROPOSED; do "${P[@]}" -f "$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
# Every public mp_ object, so a change to anything that already existed is seen too.
FP="SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (
 SELECT 'f:'||p.oid::regprocedure::text||md5(pg_get_functiondef(p.oid))||coalesce(p.proacl::text,'') AS x FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'mp\\_%'
 UNION ALL SELECT 'c:'||c.relname||c.relkind::text||coalesce(c.relacl::text,'')||c.relrowsecurity::text FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname LIKE 'mp\\_%'
 UNION ALL SELECT 'a:'||a.attrelid::regclass::text||a.attname||a.atttypid::regtype::text||a.attnotnull::text||coalesce(pg_get_expr(d.adbin,d.adrelid),'') FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
  LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE c.relnamespace='public'::regnamespace AND c.relname LIKE 'mp\\_%' AND a.attnum>0 AND NOT a.attisdropped
 UNION ALL SELECT 'k:'||conrelid::regclass::text||conname||pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid::regclass::text LIKE 'mp\\_%'
 UNION ALL SELECT 't:'||tgrelid::regclass::text||tgname||pg_get_triggerdef(oid)||tgenabled::text FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text LIKE 'mp\\_%') s"
CLEAN=$("${P[@]}" -At -c "$FP")
"${P[@]}" -f "$MINE.sql" >/dev/null 2>"$LOG" || { echo "ERROR applying $MINE.sql"; cat "$LOG"; exit 1; }
BEFORE=$("${P[@]}" -At -c "$FP")
for round in 1 2; do "${P[@]}" -f "$MINE.sql" >/dev/null 2>"$LOG" || { echo "ERROR replaying $MINE.sql"; cat "$LOG"; exit 1; }; done
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$CLEAN" ] && [ "$CLEAN" != "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR replaying the migration changed the schema"; exit 1; }
echo "ok  migration applied and replayed twice with an unchanged fingerprint"
"${P[@]}" -f "$MINE.rollback.sql" >/dev/null 2>"$LOG" || { echo "ERROR rolling back"; cat "$LOG"; exit 1; }
"${P[@]}" -f "$MINE.rollback.sql" >/dev/null 2>"$LOG" || { echo "ERROR replaying the rollback"; cat "$LOG"; exit 1; }
[ "$("${P[@]}" -At -c "$FP")" = "$CLEAN" ] || { echo "ERROR rollback did not restore the schema"; exit 1; }
"${P[@]}" -f "$MINE.sql" >/dev/null 2>"$LOG" || { echo "ERROR re-applying $MINE.sql"; cat "$LOG"; exit 1; }
echo "ok  rollback restores the exact prior schema and the migration applies again"
LAYOUTS=$(node -p "JSON.parse(require('fs').readFileSync('services/marketpass-media-storage/marketpass-layout-registry-v1.json')).layouts.map(l=>l.id).join()")
[ "$("${P[@]}" -At -c "SELECT string_agg(m[1],',' ORDER BY m[1]) FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid),'''([0-9]{2}-[a-z]+)''','g') m WHERE c.conrelid='public.mp_marketpass_layout_policy'::regclass")" = "$LAYOUTS" ] || { echo "ERROR the layout constraint is not the registry"; exit 1; }
echo "ok  the layout constraint is exactly the eight registered identifiers"
"${P[@]}" -f "$T/05_fixture.sql" >/dev/null 2>"$LOG" || { echo "ERROR 05_fixture.sql"; cat "$LOG"; exit 1; }
for t in 10_reads 20_records 30_privileges; do
 OUT=$("${P[@]}" -f "$T/$t.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR $t.sql failed"; exit 1; }
 echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR $t.sql"; exit 1; }
 N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
 [ "$N" -gt 0 ] || { echo "ERROR $t.sql made no assertions"; exit 1; }
 echo "ok  $t.sql: $N assertions"
done
ALX_DB="$DB" node services/marketpass-media-storage/test-native-delivery-integration.mjs
if "${P[@]}" -f "$MINE.rollback.sql" >/dev/null 2>"$LOG"; then echo "ERROR rollback dropped recorded provenance"; exit 1; fi
grep -q 'rollback refused' "$LOG" || { echo "ERROR rollback failed for the wrong reason"; cat "$LOG"; exit 1; }
echo "ok  rollback refuses once records exist"
echo "marketpass native delivery reads passed on $(psql_admin -At -c 'show server_version')"
