#!/usr/bin/env bash
# MarketPASS central artwork library (proposed migration) on a scratch database.
# Needs a PostgreSQL server reachable with the libpq environment. Optional
# argument 16 or 17 asserts the server major version. Creates and drops one
# database named alx_lib_<pid>; never reads a hosted connection string.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
unset DATABASE_URL SUPABASE_DB_URL PGSERVICE PGSERVICEFILE
WANT="${1:-}"
case "$WANT" in ""|16|17) ;; *) echo "Use 16 or 17" >&2; exit 2;; esac
DB="alx_lib_$$"
M=supabase/migrations
X=supabase/tests/marketpass_artwork_exchange
T=supabase/tests/marketpass_artwork_library
PROPOSED="supabase/proposed/20261215180000_marketpass_artwork_library.sql supabase/proposed/20261215185000_marketpass_provider_reconciliation.sql supabase/proposed/20261215200000_marketpass_camera_design_authority.sql supabase/proposed/20261215210000_marketpass_admin_generation_projection.sql supabase/proposed/20261215220000_marketpass_photographic_design_authority.sql supabase/proposed/20261215225000_marketpass_approval_policy.sql supabase/proposed/20261215230000_marketpass_destination_activation.sql supabase/proposed/20261215240000_marketpass_plate_production_authority.sql supabase/proposed/20261215250000_marketpass_charge_settlement.sql supabase/proposed/20261216260000_marketpass_review_separation.sql supabase/proposed/20261216270000_marketpass_reviewer_provisioning.sql supabase/proposed/20261217110000_marketpass_photo_design_subject_guard.sql"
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
for f in $PROPOSED; do "${P[@]}" -f "$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
FP="SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (
 SELECT 'f:'||p.oid::regprocedure::text||md5(pg_get_functiondef(p.oid))||coalesce(p.proacl::text,'') AS x FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND (p.proname LIKE 'mp\\_library%' OR p.proname LIKE 'mp\\_generation\\_%provider%' OR p.proname LIKE 'mp\\_admin\\_generation%' OR p.proname LIKE 'mp\\_%camera\\_%' OR p.proname LIKE 'mp\\_%geometry%' OR p.proname LIKE 'mp\\_photo%' OR p.proname LIKE 'mp\\_%destination%' OR p.proname LIKE 'mp\\_generation\\_spec\\_admissible%' OR p.proname LIKE 'mp\\_inventory%' OR p.proname LIKE 'mp\\_resolve%' OR p.proname LIKE 'mp\\_climate%' OR p.proname LIKE 'mp\\_%plate%' OR p.proname LIKE 'mp\\_%owner%' OR p.proname LIKE 'mp\\_%approval%' OR p.proname LIKE 'mp\\_require\\_certifier' OR p.proname LIKE 'mp\\_qc\\_%' OR p.proname LIKE 'mp\\_%reviewer%' OR p.proname LIKE 'mp\\_generation\\_review%' OR p.proname LIKE 'mp\\_artwork\\_%' OR p.proname LIKE 'mp\\_business\\_%' OR p.proname LIKE 'mp\\_provision\\_%' OR p.proname LIKE 'mp\\_revoke\\_%')
 UNION ALL SELECT 'c:'||c.relname||c.relkind::text||coalesce(c.relacl::text,'')||c.relrowsecurity::text FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND (c.relname LIKE 'mp\\_library%' OR c.relname LIKE 'mp\\_generation\\_provider%' OR c.relname LIKE 'mp\\_camera\\_design%' OR c.relname LIKE 'mp\\_photo%' OR c.relname LIKE 'mp\\_generation\\_destination%' OR c.relname LIKE 'mp\\_plate%' OR c.relname LIKE 'mp\\_generation\\_charge%' OR c.relname LIKE 'mp\\_platform%' OR c.relname LIKE 'mp\\_approval%' OR c.relname LIKE 'mp\\_qc\\_%' OR c.relname LIKE 'mp\\_artwork\\_%' OR c.relname LIKE 'mp\\_reviewer\\_%')
 UNION ALL SELECT 'k:'||conrelid::regclass::text||conname||pg_get_constraintdef(oid) FROM pg_constraint WHERE (conrelid::regclass::text LIKE 'mp\\_library%' OR conrelid::regclass::text LIKE 'mp\\_generation\\_provider%' OR conrelid::regclass::text LIKE 'mp\\_reviewer\\_%')
 UNION ALL SELECT 'i:'||indexrelid::regclass::text||pg_get_indexdef(indexrelid) FROM pg_index WHERE (indrelid::regclass::text LIKE 'mp\\_library%' OR indrelid::regclass::text LIKE 'mp\\_generation\\_provider%' OR indrelid::regclass::text LIKE 'mp\\_reviewer\\_%')
 UNION ALL SELECT 't:'||tgrelid::regclass::text||tgname||pg_get_triggerdef(oid)||tgenabled::text FROM pg_trigger WHERE (tgname LIKE 'mp\\_library%' OR tgname LIKE 'mp\\_generation\\_provider%' OR tgname LIKE 'mp\\_camera\\_%' OR tgname LIKE 'mp\\_rooftop\\_%' OR tgname LIKE 'mp\\_qc\\_%' OR tgname LIKE 'mp\\_artwork\\_%' OR tgname LIKE 'mp\\_reviewer\\_%')) s"
BEFORE=$("${P[@]}" -At -c "$FP")
for round in 1 2; do for f in $PROPOSED; do "${P[@]}" -f "$f" >/dev/null 2>"$LOG" || { echo "ERROR replaying $f"; cat "$LOG"; exit 1; }; done; done
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR replaying the library changed the schema ($BEFORE -> $AFTER)"; exit 1; }
echo "ok  $(echo $PROPOSED | wc -w) proposed migrations applied and replayed twice with an unchanged fingerprint"
if [ "${MP_WITH_POLICY_HARDENING:-}" = 1 ]; then
 "${P[@]}" -f supabase/proposed/20261217100000_marketpass_generation_policy_hardening.sql >/dev/null 2>"$LOG" || { echo "ERROR applying the policy hardening"; cat "$LOG"; exit 1; }
 echo "ok  policy hardening applied on top of the library (suites below run with it)"
fi
"${P[@]}" -f "$T/05_fixture.sql" >/dev/null 2>"$LOG" || { echo "ERROR 05_fixture.sql"; cat "$LOG"; exit 1; }
for t in 10_library 20_provider_reconciliation 30_storage_integrity 40_admin_projection 50_camera_design_authority 60_photographic_design_authority 70_authority_payloads_e2e 80_destination_activation 90_plate_production 95_single_owner_policy 96_review_separation 97_reviewer_provisioning 98_photo_design_subject_guard; do
 if [ "${MP_WITH_POLICY_HARDENING:-}" = 1 ] && [ "$t" = 95_single_owner_policy ]; then
  # Documented conflict: suite 95 writes thirty-day authorizations, which the seven-day policy stores frozen.
  OUT=$("${P[@]}" -f "$T/$t.sql" 2>&1) && { echo "ERROR $t.sql passed although the seven-day policy should freeze its thirty-day authorization"; exit 1; }
  echo "$OUT" | grep -q "FAILED the owner's \$40 vehicle budget is active" || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR $t.sql failed for another reason"; exit 1; }
  echo "ok  $t.sql conflicts with the policy hardening only on its thirty-day authorization (ChatGPT integration item)"
  SIX=$(mktemp)
  sed "s/interval '30 days'/interval '6 days'/g; s/interval ''30 days''/interval ''6 days''/g" "$T/$t.sql" >"$SIX"
  grep -q "30 days" "$SIX" && { rm -f "$SIX"; echo "ERROR the six-day copy of $t.sql still holds a thirty-day interval"; exit 1; }
  EXP=$(grep -o "PERFORM pg_temp.ok(" "$T/$t.sql" | wc -l)
  OUT=$("${P[@]}" -f "$SIX" 2>&1) || { rm -f "$SIX"; echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR six-day copy of $t.sql failed under the hardening"; exit 1; }
  rm -f "$SIX"
  echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR six-day copy of $t.sql"; exit 1; }
  N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
  [ "$N" -eq "$EXP" ] || { echo "ERROR six-day copy of $t.sql ran $N of $EXP assertions"; exit 1; }
  echo "ok  $t.sql with six-day authorizations: all $N assertions pass under the policy hardening"
  continue
 fi
 OUT=$("${P[@]}" -f "$T/$t.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR $t.sql failed"; exit 1; }
 echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR $t.sql"; exit 1; }
 N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
 [ "$N" -gt 0 ] || { echo "ERROR $t.sql made no assertions"; exit 1; }
 echo "ok  $t.sql: $N assertions"
done
bash "$T/21_charge_concurrency.sh" "$DB"
bash "$T/22_stop_vs_record_race.sh" "$DB"
[ "$("${P[@]}" -At -c "select mode from public.mp_generation_control")" = disabled ] || { echo "ERROR generation left out of disabled mode"; exit 1; }
echo "marketpass artwork library passed on $(psql_admin -At -c 'show server_version')"
