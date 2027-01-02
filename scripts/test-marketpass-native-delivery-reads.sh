#!/usr/bin/env bash
# Native MarketPASS delivery evidence and reads (two proposed migrations) on a scratch database, then the delivery
# authority and the signed exchange fed by them. Needs Node 22, Python 3 and a PostgreSQL server reachable with the
# libpq environment. Optional argument 16 or 17 asserts the server major version. Creates and drops one database named alx_nat_<pid>;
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
EVIDENCE=supabase/proposed/20270101110000_marketpass_native_delivery_evidence
READS=supabase/proposed/20270101120000_marketpass_native_delivery_reads
ADMIN=supabase/proposed/20270102110000_marketpass_admin_system
A=supabase/tests/marketpass_admin_system
PROPOSED="supabase/proposed/20261215180000_marketpass_artwork_library.sql supabase/proposed/20261215185000_marketpass_provider_reconciliation.sql supabase/proposed/20261215200000_marketpass_camera_design_authority.sql supabase/proposed/20261215210000_marketpass_admin_generation_projection.sql supabase/proposed/20261215220000_marketpass_photographic_design_authority.sql supabase/proposed/20261215225000_marketpass_approval_policy.sql supabase/proposed/20261215230000_marketpass_destination_activation.sql supabase/proposed/20261215240000_marketpass_plate_production_authority.sql supabase/proposed/20261215250000_marketpass_charge_settlement.sql supabase/proposed/20261216260000_marketpass_review_separation.sql supabase/proposed/20261216270000_marketpass_reviewer_provisioning.sql supabase/proposed/20261217100000_marketpass_generation_policy_hardening.sql supabase/proposed/20261217110000_marketpass_photo_design_subject_guard.sql"
LOG="$(mktemp)"
psql_admin(){ psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
P=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
cleanup(){ for d in "$DB" "${DB}_adm" "${DB}_pre"; do psql_admin -c "DROP DATABASE IF EXISTS \"$d\" WITH (FORCE)" >/dev/null 2>&1 || true; done; rm -f "$LOG"; }
trap cleanup EXIT
MAJOR=$(psql_admin -At -c "show server_version_num" | cut -c1-2)
[ -z "$WANT" ] || [ "$WANT" = "$MAJOR" ] || { echo "ERROR server major version is $MAJOR, wanted $WANT" >&2; exit 1; }
psql_admin -c "CREATE DATABASE \"$DB\""
"${P[@]}" -f supabase/tests/marketpass_snapshot/00_stub.sql >/dev/null 2>&1
"${P[@]}" -f supabase/tests/marketpass_media_integration/00_prelude.sql >/dev/null
"${P[@]}" -f "$X/00_entitlements_stub.sql" >/dev/null
# The three vehicle truth tables exactly as their migration creates them, on a stub of auth.users.
{ echo "CREATE TABLE IF NOT EXISTS auth.users(id uuid PRIMARY KEY);"; for t in vehicle_source_records vehicle_facts vehicle_fact_conflicts; do sed -n "/^CREATE TABLE IF NOT EXISTS public.$t (/,/^);/p" "$M/20260727120000_vehicle_truth_layer.sql"; done; } | "${P[@]}" >/dev/null
CHAIN="$(cd "$M" && ls 20261210*_marketpass_*.sql)
$(cd "$M" && ls 20261211*_marketpass_*.sql | awk '$0 >= "20261211100000" && $0 < "20261211110000"')
20261212213000_marketpass_binding_receipt.sql
20261214100000_marketpass_generation_jobs_disabled.sql
20261214110000_marketpass_generation_lifecycle.sql
20261215100000_marketpass_consolidated_authority.sql"
for f in $CHAIN; do "${P[@]}" -f "$M/$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
echo "ok  $(echo "$CHAIN" | grep -c .) prerequisite migrations applied in order"
for f in "$EVIDENCE" "$READS"; do
 if "${P[@]}" -f "$f.sql" >/dev/null 2>"$LOG"; then echo "ERROR $f applied without its prerequisites"; exit 1; fi
 grep -qE 'requires (the vehicle truth layer|20270101110000)' "$LOG" || { echo "ERROR wrong refusal"; cat "$LOG"; exit 1; }
done
echo "ok  both migrations refuse to apply without their prerequisites"
if "${P[@]}" -f "$ADMIN.sql" >/dev/null 2>"$LOG"; then echo "ERROR the admin system applied without its prerequisites"; exit 1; fi
grep -q 'requires 20270101120000' "$LOG" || { echo "ERROR wrong refusal"; cat "$LOG"; exit 1; }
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
apply(){ for f in "$EVIDENCE" "$READS"; do "${P[@]}" -f "$f.sql" >/dev/null 2>"$LOG" || { echo "ERROR applying $f.sql"; cat "$LOG"; exit 1; }; done; }
apply
BEFORE=$("${P[@]}" -At -c "$FP")
apply; apply
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$CLEAN" ] && [ "$CLEAN" != "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR replaying the migrations changed the schema"; exit 1; }
echo "ok  both migrations applied and replayed twice with an unchanged fingerprint"
if "${P[@]}" -f "$EVIDENCE.rollback.sql" >/dev/null 2>"$LOG"; then echo "ERROR evidence rolled back under the reads"; exit 1; fi
grep -q 'roll back 20270101120000 first' "$LOG" || { echo "ERROR wrong refusal"; cat "$LOG"; exit 1; }
for round in 1 2; do for f in "$READS" "$EVIDENCE"; do "${P[@]}" -f "$f.rollback.sql" >/dev/null 2>"$LOG" || { echo "ERROR rolling back $f"; cat "$LOG"; exit 1; }; done; done
[ "$("${P[@]}" -At -c "$FP")" = "$CLEAN" ] || { echo "ERROR rollback did not restore the schema"; exit 1; }
apply
[ "$("${P[@]}" -At -c "$FP")" = "$BEFORE" ] || { echo "ERROR re-applying gave another schema"; exit 1; }
echo "ok  rolled back in order (twice) to the exact prior schema, and re-applied to the same fingerprint"
ADMIN_BEFORE="$BEFORE"
admin(){ "${P[@]}" -f "$ADMIN.sql" >/dev/null 2>"$LOG" || { echo "ERROR applying $ADMIN.sql"; cat "$LOG"; exit 1; }; }
admin; WITH=$("${P[@]}" -At -c "$FP"); admin; admin
[ "$WITH" != "$ADMIN_BEFORE" ] && [ "$("${P[@]}" -At -c "$FP")" = "$WITH" ] || { echo "ERROR replaying the admin system changed the schema"; exit 1; }
for round in 1 2; do "${P[@]}" -f "$ADMIN.rollback.sql" >/dev/null 2>"$LOG" || { echo "ERROR rolling back the admin system"; cat "$LOG"; exit 1; }; done
[ "$("${P[@]}" -At -c "$FP")" = "$ADMIN_BEFORE" ] || { echo "ERROR the admin system rollback did not restore the schema"; exit 1; }
admin
[ "$("${P[@]}" -At -c "$FP")" = "$WITH" ] || { echo "ERROR re-applying the admin system gave another schema"; exit 1; }
echo "ok  admin system applied, replayed, rolled back to the exact prior schema and re-applied"
LAYOUTS=$(node -p "JSON.parse(require('fs').readFileSync('services/marketpass-media-storage/marketpass-layout-registry-v1.json')).layouts.map(l=>l.id).join()")
for t in mp_marketpass_layout_policy mp_artwork_delivery_approvals; do
 [ "$("${P[@]}" -At -c "SELECT string_agg(m[1],',' ORDER BY m[1]) FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid),'''([0-9]{2}-[a-z]+)''','g') m WHERE c.conrelid='public.$t'::regclass")" = "$LAYOUTS" ] || { echo "ERROR the $t layouts are not the registry"; exit 1; }
done
echo "ok  both layout constraints are exactly the eight registered identifiers"
# The database and the Python evidence importer hash one document to one digest.
python3 - "$LOG" <<'PY'
# Only the hashing function is taken from the module: importing it would need Pillow, which this job does not install.
import ast, hashlib, json, sys
tree = ast.parse(open("scripts/marketpass-media/oem_configuration_evidence.py").read())
tree.body = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "canonical_digest"]
assert len(tree.body) == 1
exec(compile(tree, "oem_configuration_evidence.py", "exec"))
docs = [{"schema": "mp-generation-configuration-v1", "identity": {"oem": "infiniti", "model_year": 2027, "model": "QX60", "trim": 'A "q" \\ / b', "roof_paint_code": None, "B": 1, "a": True, "aa": 2, "Z": []},
         "visible_equipment": ["z", "a", "~ !#%"]}, {"b": {"bb": 1, "a": -3}, "a": [], "ab": {}}, {"long-key": 1, "k": 0, "_": "", "K": "k"}]
open(sys.argv[1], "w").write("".join("SELECT public.mp_artwork_configuration_digest($j$%s$j$)='%s';\n" % (json.dumps(d), canonical_digest(d)) for d in docs))
PY
[ "$("${P[@]}" -At -f "$LOG" | sort | uniq -c | tr -s ' ')" = " 3 t" ] || { echo "ERROR the database and Python digests differ"; exit 1; }
echo "ok  three configuration documents hash the same in PostgreSQL and in oem_configuration_evidence.py"
"${P[@]}" -f "$T/05_fixture.sql" >/dev/null 2>"$LOG" || { echo "ERROR 05_fixture.sql"; cat "$LOG"; exit 1; }
# test-native-delivery-*-integration.mjs pin the refusal each change produces without 20270102110000, so they run on a copy
# with it rolled back. With it applied a revoked photograph is refused one step earlier ("unmatched", not "registry");
# test-admin-system-integration.mjs certifies that and delivery itself.
psql_admin -c "CREATE DATABASE \"${DB}_pre\" TEMPLATE \"$DB\""
psql -X -q -v ON_ERROR_STOP=1 -d "${DB}_pre" -f "$ADMIN.rollback.sql" >/dev/null 2>"$LOG" || { echo "ERROR rolling back the admin system over fixture data"; cat "$LOG"; exit 1; }
for t in 10_reads 20_records 25_generation_job 30_privileges 40_admin_readiness; do
 OUT=$("${P[@]}" -f "$T/$t.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR $t.sql failed"; exit 1; }
 echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR $t.sql"; exit 1; }
 N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
 [ "$N" -gt 0 ] || { echo "ERROR $t.sql made no assertions"; exit 1; }
 echo "ok  $t.sql: $N assertions"
done
# The administration suite starts from its own copy of the fixture database: its records would change the others.
psql_admin -c "CREATE DATABASE \"${DB}_adm\" TEMPLATE \"$DB\""
for t in 10_scope 20_inheritance 30_artwork; do
 OUT=$(psql -X -q -v ON_ERROR_STOP=1 -d "${DB}_adm" -f "$A/$t.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR $t.sql failed"; exit 1; }
 echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR $t.sql"; exit 1; }
 N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
 [ "$N" -gt 0 ] || { echo "ERROR $t.sql made no assertions"; exit 1; }
 echo "ok  admin $t.sql: $N assertions"
done
ALX_DB="${DB}_adm" node services/marketpass-media-storage/test-admin-system-integration.mjs
ALX_DB="${DB}_pre" node services/marketpass-media-storage/test-native-delivery-integration.mjs
# The driver the host is given in production. CI: npm install --prefix /tmp/alx-driver postgres@3.4.9. Absent is a failure, not a skip.
ALX_DB="${DB}_pre" ALX_POSTGRES_DRIVER="${ALX_POSTGRES_DRIVER:-/tmp/alx-driver/node_modules/postgres/src/index.js}" node services/marketpass-media-storage/test-native-delivery-host-integration.mjs
"${P[@]}" -f "$ADMIN.rollback.sql" >/dev/null 2>"$LOG" || { echo "ERROR rolling back the admin system"; cat "$LOG"; exit 1; }
"${P[@]}" -f "$READS.rollback.sql" >/dev/null 2>"$LOG" || { echo "ERROR rolling back the reads"; cat "$LOG"; exit 1; }
if "${P[@]}" -f "$EVIDENCE.rollback.sql" >/dev/null 2>"$LOG"; then echo "ERROR rollback dropped recorded evidence"; exit 1; fi
grep -q 'rollback refused' "$LOG" || { echo "ERROR rollback failed for the wrong reason"; cat "$LOG"; exit 1; }
echo "ok  the evidence rollback refuses once records exist"
echo "marketpass native delivery reads passed on $(psql_admin -At -c 'show server_version')"
