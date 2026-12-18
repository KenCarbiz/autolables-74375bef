#!/usr/bin/env bash
# Producer side of the artwork reference exchange against a scratch database only.
# Needs a PostgreSQL server reachable with the libpq environment (PGHOST, PGPORT,
# PGUSER, PGPASSWORD) and Node 22. Optional argument 16 or 17: assert the server
# major version. It creates and drops one database named alx_<pid> and touches
# nothing else; it never reads a hosted connection string.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
unset DATABASE_URL SUPABASE_DB_URL PGSERVICE PGSERVICEFILE
WANT="${1:-}"
case "$WANT" in ""|16|17) ;; *) echo "Use 16 or 17" >&2; exit 2;; esac
DB="alx_$$"
case "$DB" in alx_[0-9]*) ;; *) echo "refusing database name $DB" >&2; exit 2;; esac
M=supabase/migrations
T=supabase/tests/marketpass_artwork_exchange
LOG="$(mktemp)"
psql_admin(){ psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
P=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
cleanup(){ psql_admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1 || true; rm -f "$LOG"; }
trap cleanup EXIT
command -v psql >/dev/null || { echo "ERROR psql is not installed" >&2; exit 1; }
psql_admin -At -c "select 1" >/dev/null 2>&1 || { echo "ERROR no PostgreSQL server is reachable with the PG environment" >&2; exit 1; }
MAJOR=$(psql_admin -At -c "show server_version_num" | cut -c1-2)
[ -z "$WANT" ] || [ "$WANT" = "$MAJOR" ] || { echo "ERROR server major version is $MAJOR, wanted $WANT" >&2; exit 1; }
psql_admin -At -c "select version()"
psql_admin -c "CREATE DATABASE \"$DB\""

"${P[@]}" -f supabase/tests/marketpass_snapshot/00_stub.sql >/dev/null 2>&1
"${P[@]}" -f supabase/tests/marketpass_media_integration/00_prelude.sql
"${P[@]}" -f "$T/00_entitlements_stub.sql"

ALL=$(cd "$M" && ls 20261210*_marketpass_*.sql)
MINE=20261210119000_marketpass_artwork_exchange_candidate.sql
CHAIN=$(echo "$ALL" | grep -vx "$MINE")
[ -n "$CHAIN" ] && echo "$ALL" | grep -qx "$MINE" || { echo "ERROR migration selection is empty" >&2; exit 1; }
for f in $CHAIN; do "${P[@]}" -f "$M/$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
echo "ok  $(echo "$CHAIN" | wc -l) chain migrations applied in filename order"
"${P[@]}" -f "$M/$MINE" >/dev/null 2>"$LOG" || { echo "ERROR applying $MINE"; cat "$LOG"; exit 1; }
echo "ok  $MINE applied"

FP="SELECT md5(string_agg(x, '|' ORDER BY x)) FROM (
  SELECT 'f:' || p.oid::regprocedure::text || md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, '') AS x FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'mp\\_%'
  UNION ALL SELECT 'c:' || c.relname || c.relkind::text || coalesce(c.relacl::text, '') || c.relrowsecurity::text FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relname LIKE 'mp\\_%'
  UNION ALL SELECT 'a:' || a.attrelid::regclass::text || a.attname || a.atttypid::regtype::text || a.attnotnull::text || coalesce(pg_get_expr(d.adbin, d.adrelid), '') FROM pg_attribute a
   JOIN pg_class c ON c.oid = a.attrelid LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE c.relnamespace = 'public'::regnamespace AND c.relname LIKE 'mp\\_%' AND a.attnum > 0 AND NOT a.attisdropped
  UNION ALL SELECT 'k:' || conrelid::regclass::text || conname || pg_get_constraintdef(oid) FROM pg_constraint
   WHERE conrelid::regclass::text LIKE 'mp\\_%'
  UNION ALL SELECT 'i:' || indexrelid::regclass::text || pg_get_indexdef(indexrelid) FROM pg_index WHERE indrelid::regclass::text LIKE 'mp\\_%'
  UNION ALL SELECT 't:' || tgrelid::regclass::text || tgname || pg_get_triggerdef(oid) FROM pg_trigger WHERE tgname LIKE 'mp\\_%' AND NOT tgisinternal
  UNION ALL SELECT 'p:' || polrelid::regclass::text || polname FROM pg_policy WHERE polrelid::regclass::text LIKE 'mp\\_%') s"
BEFORE=$("${P[@]}" -At -c "$FP")
for round in 1 2; do "${P[@]}" -f "$M/$MINE" >/dev/null 2>"$LOG" || { echo "ERROR replaying $MINE"; cat "$LOG"; exit 1; }; done
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR replaying $MINE twice changed the schema ($BEFORE -> $AFTER)"; exit 1; }
echo "ok  replaying $MINE twice leaves the schema fingerprint unchanged ($AFTER)"

"${P[@]}" -f "$T/01_fixture.sql" >/dev/null
for t in 10_nonce 20_grants 30_authority 40_privileges 50_reference; do
  OUT=$("${P[@]}" -f "$T/$t.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR $t.sql failed"; exit 1; }
  echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR $t.sql"; exit 1; }
  N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
  [ "$N" -gt 0 ] || { echo "ERROR $t.sql made no assertions"; exit 1; }
  echo "ok  $t.sql: $N assertions"
done
bash "$T/11_nonce_concurrency.sh" "$DB"

ALX_DB="$DB" node services/marketpass-media-storage/test-artwork-exchange-integration.mjs

# Runtime authority follow-on (20261211100000-20261211104999): rooftop climate
# authority and the server authority reads. Applied on top of the exchange world;
# it replaces the test-only climate stand-in with the real record lookup.
RUNTIME=$(cd "$M" && ls 20261211*_marketpass_*.sql | awk '$0 >= "20261211100000" && $0 < "20261211105000"')
[ "$(echo "$RUNTIME" | grep -c .)" -ge 2 ] || { echo "ERROR runtime authority migrations missing" >&2; exit 1; }
for f in $RUNTIME; do "${P[@]}" -f "$M/$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
BEFORE=$("${P[@]}" -At -c "$FP")
for round in 1 2; do for f in $RUNTIME; do "${P[@]}" -f "$M/$f" >/dev/null 2>"$LOG" || { echo "ERROR replaying $f"; cat "$LOG"; exit 1; }; done; done
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR replaying the runtime authority migrations twice changed the schema ($BEFORE -> $AFTER)"; exit 1; }
echo "ok  $(echo $RUNTIME | wc -w) runtime authority migrations applied and replayed twice with an unchanged fingerprint"
for t in 60_climate_authority 70_server_authority 75_destination_authority; do
  OUT=$("${P[@]}" -f "$T/$t.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR $t.sql failed"; exit 1; }
  echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR $t.sql"; exit 1; }
  N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
  [ "$N" -gt 0 ] || { echo "ERROR $t.sql made no assertions"; exit 1; }
  echo "ok  $t.sql: $N assertions"
done
ALX_DB="$DB" node services/marketpass-media-storage/test-server-authority-integration.mjs
ALX_DB="$DB" node services/marketpass-media-storage/test-destination-byte-integration.mjs

# Administration follow-on (20261211105000-20261211109999): image families, the
# Super Admin command center, artwork governance and Dealer Image Studio
# persistence, applied on top of the runtime authority world.
ADMIN=$(cd "$M" && ls 20261211*_marketpass_*.sql | awk '$0 >= "20261211105000" && $0 < "20261211110000"')
[ "$(echo "$ADMIN" | grep -c .)" -ge 4 ] || { echo "ERROR administration migrations missing" >&2; exit 1; }
[ -f "$M/20261212213000_marketpass_binding_receipt.sql" ] || { echo "ERROR binding receipt migration missing" >&2; exit 1; }
ADMIN="$ADMIN 20261212213000_marketpass_binding_receipt.sql"
for f in $ADMIN; do "${P[@]}" -f "$M/$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
BEFORE=$("${P[@]}" -At -c "$FP")
for round in 1 2; do for f in $ADMIN; do "${P[@]}" -f "$M/$f" >/dev/null 2>"$LOG" || { echo "ERROR replaying $f"; cat "$LOG"; exit 1; }; done; done
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR replaying the administration migrations twice changed the schema ($BEFORE -> $AFTER)"; exit 1; }
echo "ok  $(echo $ADMIN | wc -w) administration migrations applied and replayed twice with an unchanged fingerprint"
for t in 80_command_center 85_artwork_governance 87_governance_exchange 90_dealer_studio 95_compositions; do
  OUT=$("${P[@]}" -f "$T/$t.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR $t.sql failed"; exit 1; }
  echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR $t.sql"; exit 1; }
  N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
  [ "$N" -gt 0 ] || { echo "ERROR $t.sql made no assertions"; exit 1; }
  echo "ok  $t.sql: $N assertions"
done
# Consolidated authority on the generation lifecycle: the dealer preference
# guard, camera calibration copied from the Super Admin profile, OEM-specific
# Inventory plates and independent Customer Room settings.
GEN="20261214100000_marketpass_generation_jobs_disabled.sql 20261214110000_marketpass_generation_lifecycle.sql"
CONS=20261215100000_marketpass_consolidated_authority.sql
for f in $GEN $CONS; do "${P[@]}" -f "$M/$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
BEFORE=$("${P[@]}" -At -c "$FP")
for round in 1 2; do "${P[@]}" -f "$M/$CONS" >/dev/null 2>"$LOG" || { echo "ERROR replaying $CONS"; cat "$LOG"; exit 1; }; done
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR replaying $CONS twice changed the schema ($BEFORE -> $AFTER)"; exit 1; }
echo "ok  $CONS applied on the generation lifecycle and replayed twice with an unchanged fingerprint"
OUT=$("${P[@]}" -f "$T/99_consolidated_authority.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR 99_consolidated_authority.sql failed"; exit 1; }
echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR 99_consolidated_authority.sql"; exit 1; }
N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
[ "$N" -gt 0 ] || { echo "ERROR 99_consolidated_authority.sql made no assertions"; exit 1; }
echo "ok  99_consolidated_authority.sql: $N assertions"

# Proposed OEM authority: scratch only, after the original authority suite.
OEM_PROP=supabase/proposed/20261215130000_marketpass_oem_background_authority.sql
"${P[@]}" -f "$OEM_PROP" >/dev/null 2>"$LOG" || { echo "ERROR applying proposed OEM authority"; cat "$LOG"; exit 1; }
BEFORE=$("${P[@]}" -At -c "$FP")
"${P[@]}" -f "$OEM_PROP" >/dev/null 2>"$LOG" || { echo "ERROR replaying proposed OEM authority"; cat "$LOG"; exit 1; }
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR OEM authority replay changed schema"; exit 1; }
OUT=$("${P[@]}" -f "$T/100_marketpass_oem_authority.sql" 2>&1) || { echo "$OUT"; echo "ERROR MarketPASS OEM authority"; exit 1; }
echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; exit 1; }
N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
[ "$N" -ge 60 ] || { echo "$OUT"; echo "ERROR missing OEM authority assertions"; exit 1; }
echo "ok  MarketPASS OEM authority: $N assertions"

# Camera lineage proposed migration follows OEM authority in scratch only.
CAMERA_PROP=supabase/proposed/20261215140000_marketpass_camera_lineage.sql
"${P[@]}" -f "$CAMERA_PROP" >/dev/null 2>"$LOG" || { echo "ERROR applying proposed camera lineage"; cat "$LOG"; exit 1; }
BEFORE=$("${P[@]}" -At -c "$FP")
"${P[@]}" -f "$CAMERA_PROP" >/dev/null 2>"$LOG" || { echo "ERROR replaying proposed camera lineage"; cat "$LOG"; exit 1; }
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR camera lineage replay changed schema"; exit 1; }
OUT=$("${P[@]}" -f "$T/101_marketpass_camera_lineage.sql" 2>&1) || { echo "$OUT"; echo "ERROR MarketPASS camera lineage"; exit 1; }
echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; exit 1; }
N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
[ "$N" -ge 18 ] || { echo "$OUT"; echo "ERROR missing camera lineage assertions"; exit 1; }
echo "ok  MarketPASS camera lineage: $N assertions"


# Independent Customer Room composition approval registry, scratch only.
CR_PROP=supabase/proposed/20261215150000_customer_room_native_approval_registry.sql
"${P[@]}" -f "$CR_PROP" >/dev/null 2>"$LOG" || { echo "ERROR applying proposed CR registry"; cat "$LOG"; exit 1; }
BEFORE=$("${P[@]}" -At -c "$FP")
"${P[@]}" -f "$CR_PROP" >/dev/null 2>"$LOG" || { echo "ERROR replaying proposed CR registry"; cat "$LOG"; exit 1; }
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR CR registry replay changed schema"; exit 1; }
OUT=$("${P[@]}" -f "$T/102_customer_room_native_approval_registry.sql" 2>&1) || { echo "$OUT"; echo "ERROR CR native registry"; exit 1; }
echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; exit 1; }
N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
[ "$N" -ge 100 ] || { echo "$OUT"; echo "ERROR missing CR registry assertions"; exit 1; }
echo "ok  Customer Room native registry: $N assertions"


# Native Customer Room custody and grant authority, scratch only.
CR_AUTH=supabase/proposed/20261215160000_customer_room_native_exchange_authority.sql
"${P[@]}" -f "$CR_AUTH" >/dev/null 2>"$LOG" || { echo "ERROR applying native CR authority"; cat "$LOG"; exit 1; }
BEFORE=$("${P[@]}" -At -c "$FP")
"${P[@]}" -f "$CR_AUTH" >/dev/null 2>"$LOG" || { echo "ERROR replaying native CR authority"; cat "$LOG"; exit 1; }
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR native CR authority replay changed schema"; exit 1; }
OUT=$("${P[@]}" -f "$T/103_customer_room_native_exchange_authority.sql" 2>&1) || { echo "$OUT"; echo "ERROR CR native exchange authority"; exit 1; }
echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; exit 1; }
N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
[ "$N" -ge 42 ] || { echo "$OUT"; echo "ERROR missing CR native authority assertions"; exit 1; }
echo "ok  Customer Room native custody authority: $N assertions"

# Native Customer Room object metadata lookup; no real storage.
CR_OBJ=supabase/proposed/20261215170000_customer_room_native_object_lookup.sql
"${P[@]}" -f "$CR_OBJ" >/dev/null 2>"$LOG" || { echo "ERROR applying native CR object lookup"; cat "$LOG"; exit 1; }
BEFORE=$("${P[@]}" -At -c "$FP")
"${P[@]}" -f "$CR_OBJ" >/dev/null 2>"$LOG" || { echo "ERROR replaying native CR object lookup"; cat "$LOG"; exit 1; }
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR native CR object lookup replay changed schema"; exit 1; }
OUT=$("${P[@]}" -f "$T/104_customer_room_native_object_lookup.sql" 2>&1) || { echo "$OUT"; echo "ERROR CR native object lookup"; exit 1; }
echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; exit 1; }
N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
[ "$N" -ge 14 ] || { echo "$OUT"; echo "ERROR missing CR native object lookup assertions"; exit 1; }
echo "ok  Customer Room native object lookup: $N assertions"




# Manual artwork intake: the proposed staging migration (supabase/proposed),
# applied through the disposable wrapper, rolled back, re-applied and replayed.
PROP=supabase/proposed/20261213210000_marketpass_manual_artwork_intake
"${P[@]}" -f "$T/96_manual_background_candidate.sql" >/dev/null 2>"$LOG" || { echo "ERROR applying manual background fixture"; cat "$LOG"; exit 1; }
"${P[@]}" -f "$PROP.rollback.sql" >/dev/null 2>"$LOG" || { echo "ERROR rolling back the manual intake migration"; cat "$LOG"; exit 1; }
[ "$("${P[@]}" -At -c "select to_regclass('public.mp_manual_bg_admission') is null and to_regprocedure('public.mp_manual_bg_admit(uuid,uuid,uuid,text,bigint)') is null")" = t ] || { echo "ERROR rollback left manual intake objects"; exit 1; }
"${P[@]}" -f "$T/96_manual_background_candidate.sql" >/dev/null 2>"$LOG" || { echo "ERROR re-applying manual background fixture"; cat "$LOG"; exit 1; }
BEFORE=$("${P[@]}" -At -c "$FP")
for round in 1 2; do "${P[@]}" -f "$T/96_manual_background_candidate.sql" >/dev/null 2>"$LOG" || { echo "ERROR replaying manual intake migration"; cat "$LOG"; exit 1; }; done
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR replaying the manual intake migration changed the schema ($BEFORE -> $AFTER)"; exit 1; }
grep -qiE '^\s*(begin|commit)\s*;' "$PROP.sql" && { echo "ERROR the Lovable-applied file must not contain BEGIN/COMMIT"; exit 1; }
grep -qi 'sandbox_exec' "$PROP.sql" && { echo "ERROR the Lovable-applied file must not name the sandbox role"; exit 1; }
echo "ok  manual intake migration applied, rolled back, re-applied and replayed twice with an unchanged fingerprint"
for t in 97_manual_background 98_manual_background_reopen; do
  OUT=$("${P[@]}" -f "$T/$t.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR $t.sql failed"; exit 1; }
  echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR $t.sql"; exit 1; }
  N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
  [ "$N" -gt 0 ] || { echo "ERROR $t.sql made no assertions"; exit 1; }
  echo "ok  $t.sql: $N assertions"
done
ALX_DB="$DB" node services/marketpass-media-storage/test-manual-artwork-intake-integration.mjs
node --test services/marketpass-media-storage/test-staging-intake-project-identity.mjs
ALX_DB="$DB" node services/marketpass-media-storage/test-staging-intake-edge-integration.mjs
if command -v deno >/dev/null; then ALX_DB="$DB" deno run --quiet --allow-all --no-config --node-modules-dir=none services/marketpass-media-storage/test-staging-intake-edge-integration.mjs; else echo "SKIPPED deno run of the staging edge test (deno not installed)"; fi
"${P[@]}" -f "$PROP.rollback.sql" >/dev/null 2>"$LOG" && { echo "ERROR rollback ran over admitted uploads"; exit 1; }
grep -q 'rollback refused' "$LOG" || { echo "ERROR rollback failed for the wrong reason"; cat "$LOG"; exit 1; }
echo "ok  rollback refuses once uploads are admitted"
# Hosted rollback must refuse without changing schema or evidence, even if the
# SQL client continues after the expected exception. Only the scratch DB is used.
ROLLBACK_HOLD=supabase/proposed/20261215_marketpass_staging/ROLLBACK-ALL-THREE.sql
rollback_data_fingerprint(){
  "${P[@]}" -At <<'SQL' | sha256sum
SELECT format('SELECT %L || '':'' || md5(coalesce(string_agg(to_jsonb(t)::text, chr(10) ORDER BY to_jsonb(t)::text), '''')) FROM %I.%I AS t',
              c.relname,n.nspname,c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind='r' AND left(c.relname,3)='mp_'
ORDER BY c.relname
\gexec
SQL
}
check_rollback_hold(){
  local schema_before schema_after data_before data_after
  schema_before=$("${P[@]}" -At -c "$FP")
  data_before=$(rollback_data_fingerprint)
  # Deliberately continue after errors to catch any trailing destructive SQL.
  psql -X -q -v ON_ERROR_STOP=0 -v VERBOSITY=verbose -d "$DB" -f "$ROLLBACK_HOLD" >"$LOG" 2>&1 || { cat "$LOG"; exit 1; }
  grep -q '55000: rollback refused: MarketPASS hosted evidence preservation hold' "$LOG" || { echo "ERROR hosted rollback did not refuse as expected"; cat "$LOG"; exit 1; }
  [ "$(grep -c 'ERROR:' "$LOG")" = 1 ] || { echo "ERROR unexpected rollback errors"; cat "$LOG"; exit 1; }
  schema_after=$("${P[@]}" -At -c "$FP")
  data_after=$(rollback_data_fingerprint)
  [ -n "$schema_before" ] && [ "$schema_before" = "$schema_after" ] && [ "$data_before" = "$data_after" ] || { echo "ERROR hosted rollback modified schema or evidence"; exit 1; }
}
[ "$("${P[@]}" -At -c 'select count(*) from public.mp_generation_jobs')" = 0 ] || { echo "ERROR rollback fixture must have no generation jobs"; exit 1; }
check_rollback_hold
# The prior three-count guard did not protect standalone exclusion evidence.
"${P[@]}" -c "INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES(repeat('e',64),'historical','scratch rollback preservation fixture') ON CONFLICT DO NOTHING"
check_rollback_hold
echo "ok  hosted rollback refuses before and after standalone evidence; schema and data fingerprints unchanged"
echo "marketpass artwork exchange passed on $(psql_admin -At -c 'show server_version')"
