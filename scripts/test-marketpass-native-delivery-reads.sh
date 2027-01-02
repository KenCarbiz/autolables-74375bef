#!/usr/bin/env bash
# Native MarketPASS delivery evidence, reads and runtime role (three proposed migrations and one owner-run file) on a
# scratch database, then the delivery authority, the signed exchange, the host and its credential fed by them. Needs Node 22, Python 3 and a PostgreSQL server reachable with the
# libpq environment. Optional argument 16 or 17 asserts the server major version. Optional second argument names the path:
#   production   (the default, and what CI runs) the scratch database is first built to what AutoLabels production holds
#                today, which is the MarketPASS chain through 20261211105600 without 20261211104000. Then exactly the
#                fifteen files native delivery needs are applied in release order, then the runtime role. Five other files
#                stay out: 20261211104000, 20261212213000, 20261215210000, 20261215250000 and 20261217110000.
#   development  the whole development chain, those five included. Kept for comparison; it is not the release.
# The store scope migration and its owner-run file are proved independent of those, then applied for the suites.
# Creates and drops three databases named alx_nat_<pid>*
# and the three roles below (roles belong to the whole server, so it refuses to start where one already exists);
# never reads a hosted connection string.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
unset DATABASE_URL SUPABASE_DB_URL PGSERVICE PGSERVICEFILE
WANT="${1:-}"
case "$WANT" in ""|16|17) ;; *) echo "Use 16 or 17" >&2; exit 2;; esac
ROUTE="${2:-production}"
case "$ROUTE" in production|development) ;; *) echo "Use production or development" >&2; exit 2;; esac
DB="alx_nat_$$"
M=supabase/migrations
X=supabase/tests/marketpass_artwork_exchange
T=supabase/tests/marketpass_native_delivery
EVIDENCE=supabase/proposed/20270101110000_marketpass_native_delivery_evidence
READS=supabase/proposed/20270101120000_marketpass_native_delivery_reads
SANDBOX=supabase/proposed/20270101120000_marketpass_native_delivery.sandbox
ROLES=supabase/proposed/20270102110000_marketpass_native_delivery_runtime_role
SCOPE=supabase/proposed/20270102120000_marketpass_store_scope
OWNER="alx_nat_owner_$$"
PROPOSED="supabase/proposed/20261215180000_marketpass_artwork_library.sql supabase/proposed/20261215185000_marketpass_provider_reconciliation.sql supabase/proposed/20261215200000_marketpass_camera_design_authority.sql supabase/proposed/20261215210000_marketpass_admin_generation_projection.sql supabase/proposed/20261215220000_marketpass_photographic_design_authority.sql supabase/proposed/20261215225000_marketpass_approval_policy.sql supabase/proposed/20261215230000_marketpass_destination_activation.sql supabase/proposed/20261215240000_marketpass_plate_production_authority.sql supabase/proposed/20261215250000_marketpass_charge_settlement.sql supabase/proposed/20261216260000_marketpass_review_separation.sql supabase/proposed/20261216270000_marketpass_reviewer_provisioning.sql supabase/proposed/20261217100000_marketpass_generation_policy_hardening.sql supabase/proposed/20261217110000_marketpass_photo_design_subject_guard.sql"
LEFT_OUT="20261211104000 20261212213000 20261215210000 20261215250000 20261217110000"
keep(){ if [ "$ROUTE" = production ]; then grep -vE "(^|/)(${LEFT_OUT// /|})_"; else cat; fi; }
PROPOSED="$(tr ' ' '\n' <<<"$PROPOSED" | keep)"
LOG="$(mktemp)"
psql_admin(){ psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
P=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
[ "$(psql_admin -At -c "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'mp\_native\_delivery\_%'")" = 0 ] || { echo "ERROR this server already has a native delivery role; use a scratch server" >&2; exit 1; }
cleanup(){
 for d in "$DB" "${DB}_o" "${DB}_s"; do psql_admin -c "DROP DATABASE IF EXISTS \"$d\" WITH (FORCE)" >/dev/null 2>&1 || true; done
 for r in mp_native_delivery_login mp_native_delivery_runtime "$OWNER"; do psql_admin -c "DROP ROLE IF EXISTS \"$r\"" >/dev/null 2>&1 || echo "WARNING role $r was left behind" >&2; done
 rm -f "$LOG"
}
trap cleanup EXIT
# Lovable's migration tool refuses a file that names its read role or Vault, opens its own transaction or drops a table.
for f in "$EVIDENCE" "$READS" "$ROLES" "$SCOPE"; do
 if sed 's/--.*//' "$f.sql" | grep -niE '(^|[^a-z_])(begin|commit|rollback)[[:space:]]*;|drop[[:space:]]+table|vault' || grep -ni 'sandbox_exec' "$f.sql"; then echo "ERROR Lovable's migration tool would refuse $f.sql"; exit 1; fi
 if grep -niE 'password[[:space:]]+(%L|'"'"')' "$f.sql"; then echo "ERROR $f.sql sets a password"; exit 1; fi
done
echo "ok  the four migrations hold nothing Lovable's tool refuses, and no password"
MAJOR=$(psql_admin -At -c "show server_version_num" | cut -c1-2)
[ -z "$WANT" ] || [ "$WANT" = "$MAJOR" ] || { echo "ERROR server major version is $MAJOR, wanted $WANT" >&2; exit 1; }
psql_admin -c "CREATE DATABASE \"$DB\""
"${P[@]}" -f supabase/tests/marketpass_snapshot/00_stub.sql >/dev/null 2>&1
"${P[@]}" -f supabase/tests/marketpass_media_integration/00_prelude.sql >/dev/null
"${P[@]}" -f "$X/00_entitlements_stub.sql" >/dev/null
# The three vehicle truth tables exactly as their migration creates them, on a stub of auth.users.
{ echo "CREATE TABLE IF NOT EXISTS auth.users(id uuid PRIMARY KEY);"; for t in vehicle_source_records vehicle_facts vehicle_fact_conflicts; do sed -n "/^CREATE TABLE IF NOT EXISTS public.$t (/,/^);/p" "$M/20260727120000_vehicle_truth_layer.sql"; done; } | "${P[@]}" >/dev/null
BUILT="$( { cd "$M" && ls 20261210*_marketpass_*.sql; ls 20261211*_marketpass_*.sql | awk '$0 >= "20261211100000" && $0 < "20261211110000"'; echo 20261212213000_marketpass_binding_receipt.sql; } | keep)"
FIRST="20261214100000_marketpass_generation_jobs_disabled.sql
20261214110000_marketpass_generation_lifecycle.sql
20261215100000_marketpass_consolidated_authority.sql"
chain(){ for f in "$@"; do "${P[@]}" -f "$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done; }
chain $(sed "s|^|$M/|" <<<"$BUILT")
echo "ok  $ROUTE path: $(grep -c . <<<"$BUILT") files applied in order, through $(tail -1 <<<"$BUILT" | cut -c1-14)"
if [ "$ROUTE" = production ]; then
 # The shape production was read to have on 2 January 2027: 45 tables and 141 functions whose names start mp_.
 SHAPE=$("${P[@]}" -At -c "SELECT (SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p') AND relname LIKE 'mp\\_%' AND relname NOT LIKE 'mp\\_test\\_%')||' tables, '||(SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'mp\\_%')||' functions'")
 [ "$SHAPE" = "45 tables, 141 functions" ] || { echo "ERROR this is not the shape production has: $SHAPE"; exit 1; }
 echo "ok  the scratch database has production's $SHAPE"
fi
for f in "$EVIDENCE" "$READS" "$ROLES"; do
 if "${P[@]}" -f "$f.sql" >/dev/null 2>"$LOG"; then echo "ERROR $f applied without its prerequisites"; exit 1; fi
 grep -qE 'requires (the vehicle truth layer|20270101110000|20270101120000)' "$LOG" || { echo "ERROR wrong refusal"; cat "$LOG"; exit 1; }
done
echo "ok  all three migrations refuse to apply without their prerequisites"
chain $(sed "s|^|$M/|" <<<"$FIRST") $PROPOSED
N=$(( $(grep -c . <<<"$FIRST") + $(grep -c . <<<"$PROPOSED") ))
[ "$ROUTE" = development ] || [ "$N" = 13 ] || { echo "ERROR $N prerequisites, not thirteen"; exit 1; }
echo "ok  then $N prerequisites of this release, each in order"
# The same four files and their rollbacks as the hosted owner runs them: CREATEROLE and BYPASSRLS, not a superuser. In a copy.
psql_admin -c "CREATE ROLE \"$OWNER\" NOLOGIN CREATEROLE CREATEDB BYPASSRLS" -c "CREATE DATABASE \"${DB}_o\" TEMPLATE \"$DB\"" -c "ALTER DATABASE \"${DB}_o\" OWNER TO \"$OWNER\""
O=(psql -X -q -v ON_ERROR_STOP=1 -d "${DB}_o")
"${O[@]}" >/dev/null <<SQL
DO \$\$ DECLARE o record; BEGIN
 FOR o IN SELECT CASE WHEN c.relkind='S' THEN 'SEQUENCE ' ELSE 'TABLE ' END||c.oid::regclass AS name FROM pg_class c WHERE c.relkind IN ('r','v','S') AND c.relnamespace IN ('public'::regnamespace,'auth'::regnamespace)
   AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype IN ('a','i')) LOOP EXECUTE 'ALTER '||o.name||' OWNER TO "$OWNER"'; END LOOP;
 FOR o IN SELECT p.oid::regprocedure AS name FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace,'auth'::regnamespace) AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e') LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO "$OWNER"',o.name); END LOOP;
END \$\$;
GRANT USAGE,CREATE ON SCHEMA auth TO "$OWNER";
SQL
as_owner(){ for f in "$@"; do { echo "SET SESSION AUTHORIZATION \"$OWNER\";"; cat "$f"; } | "${O[@]}" >/dev/null 2>"$LOG" || { echo "ERROR as the hosted owner: $f"; cat "$LOG"; exit 1; }; done; }
as_owner "$EVIDENCE.sql" "$READS.sql" "$SANDBOX.sql" "$ROLES.sql" "$ROLES.sql"
[ "$("${O[@]}" -At -c "SELECT count(*) FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE a.grantee='mp_native_delivery_runtime'::regrole")" = 17 ] || { echo "ERROR the hosted owner's role is not complete"; exit 1; }
as_owner "$ROLES.rollback.sql" "$READS.rollback.sql" "$EVIDENCE.rollback.sql"
psql_admin -c "DROP DATABASE \"${DB}_o\" WITH (FORCE)"
[ "$(psql_admin -At -c "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'mp\_native\_delivery\_%'")" = 0 ] || { echo "ERROR the rollback left a role"; exit 1; }
echo "ok  applied, replayed and rolled back by an owner who is not a superuser"
# Every public mp_ object, so a change to anything that already existed is seen too.
FP="SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (
 SELECT 'f:'||p.oid::regprocedure::text||md5(pg_get_functiondef(p.oid))||coalesce(p.proacl::text,'') AS x FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'mp\\_%'
 UNION ALL SELECT 'c:'||c.relname||c.relkind::text||coalesce(c.relacl::text,'')||c.relrowsecurity::text FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname LIKE 'mp\\_%'
 UNION ALL SELECT 'a:'||a.attrelid::regclass::text||a.attname||a.atttypid::regtype::text||a.attnotnull::text||coalesce(pg_get_expr(d.adbin,d.adrelid),'') FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
  LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE c.relnamespace='public'::regnamespace AND c.relname LIKE 'mp\\_%' AND a.attnum>0 AND NOT a.attisdropped
 UNION ALL SELECT 'k:'||conrelid::regclass::text||conname||pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid::regclass::text LIKE 'mp\\_%'
 UNION ALL SELECT 't:'||tgrelid::regclass::text||tgname||pg_get_triggerdef(oid)||tgenabled::text FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text LIKE 'mp\\_%') s"
CLEAN=$("${P[@]}" -At -c "$FP")
# Store scope and native delivery, each applied and rolled back with the other present and absent. In a copy.
psql_admin -c "CREATE DATABASE \"${DB}_s\" TEMPLATE \"$DB\""
S=(psql -X -q -v ON_ERROR_STOP=1 -d "${DB}_s")
run_s(){ for f in "$@"; do "${S[@]}" -f "$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done; }
fp_s(){ "${S[@]}" -At -c "$FP"; }
NATIVE_UP=("$EVIDENCE.sql" "$READS.sql" "$SANDBOX.sql" "$ROLES.sql")
NATIVE_DOWN=("$ROLES.rollback.sql" "$READS.rollback.sql" "$EVIDENCE.rollback.sql")
SCOPE_UP=("$SCOPE.sql" "$SCOPE.sandbox.sql")
SCOPE_HELD="SELECT count(*) FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE a.grantee='sandbox_exec'::regrole AND c.oid='public.mp_admin_scope_assignments'::regclass"
# scope alone
run_s "$SCOPE.sql"
[ "$("${S[@]}" -At -c "$SCOPE_HELD")" = 2 ] || { echo "ERROR expected the default privileges on the store assignments"; exit 1; }
run_s "$SCOPE.sandbox.sql" "$SCOPE.sandbox.sql"
[ "$("${S[@]}" -At -c "$SCOPE_HELD")" = 0 ] || { echo "ERROR the sandbox file left a right"; exit 1; }
SCOPED=$(fp_s); run_s "$SCOPE.sql" "$SCOPE.sql"
[ "$SCOPED" != "$CLEAN" ] && [ "$(fp_s)" = "$SCOPED" ] || { echo "ERROR replaying store scope changed the schema"; exit 1; }
# scope first, native delivery added and removed over it
run_s "${NATIVE_UP[@]}"; BOTH=$(fp_s); run_s "${NATIVE_DOWN[@]}"
[ "$BOTH" != "$SCOPED" ] && [ "$(fp_s)" = "$SCOPED" ] || { echo "ERROR native delivery over store scope did not roll back to it"; exit 1; }
run_s "$SCOPE.rollback.sql" "$SCOPE.rollback.sql"
[ "$(fp_s)" = "$CLEAN" ] || { echo "ERROR the store scope rollback did not restore the schema"; exit 1; }
# native delivery first, store scope added and removed over it, then native delivery removed from under it
run_s "${NATIVE_UP[@]}"; NATIVE=$(fp_s); run_s "${SCOPE_UP[@]}"
[ "$(fp_s)" = "$BOTH" ] || { echo "ERROR the two orders give different schemas"; exit 1; }
run_s "$SCOPE.rollback.sql"
[ "$(fp_s)" = "$NATIVE" ] || { echo "ERROR store scope over native delivery did not roll back to it"; exit 1; }
run_s "${SCOPE_UP[@]}" "${NATIVE_DOWN[@]}"
[ "$(fp_s)" = "$SCOPED" ] || { echo "ERROR native delivery under store scope did not roll back to it"; exit 1; }
# A replaced function that has changed since is not overwritten.
run_s "$SCOPE.rollback.sql"
CHANGE="DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.mp_dealer_studio_access(uuid)'::regprocedure),'access:=''edit''','access:=''read'''); END \$x\$;"
if { echo "BEGIN;"; echo "$CHANGE"; cat "$SCOPE.sql"; echo "ROLLBACK;"; } | "${S[@]}" >/dev/null 2>"$LOG"; then echo "ERROR store scope overwrote a changed function"; exit 1; fi
grep -q 'missing or changed since: mp_dealer_studio_access' "$LOG" || { echo "ERROR wrong refusal"; cat "$LOG"; exit 1; }
[ "$(fp_s)" = "$CLEAN" ] || { echo "ERROR the refused migration left something"; exit 1; }
# A recorded assignment, revoked or not, stops the rollback, also when psql is not told to stop at the first error.
run_s "${SCOPE_UP[@]}"
"${S[@]}" >/dev/null <<SQL
INSERT INTO public.tenants(id) VALUES('77000000-0000-4000-8000-000000000001');
INSERT INTO public.mp_admin_scope_assignments(tenant_id,user_id,scope,granted_by,reason,revoked_by,revoked_at,revoked_reason)
VALUES('77000000-0000-4000-8000-000000000001',gen_random_uuid(),'group',gen_random_uuid(),'synthetic',gen_random_uuid(),clock_timestamp(),'synthetic');
SQL
psql -X -q -d "${DB}_s" -f "$SCOPE.rollback.sql" >/dev/null 2>"$LOG" || true
grep -q 'rollback refused' "$LOG" || { echo "ERROR the store scope rollback was not refused"; cat "$LOG"; exit 1; }
[ "$(fp_s)" = "$SCOPED" ] && [ "$("${S[@]}" -At -c "SELECT count(*) FROM public.mp_admin_scope_assignments")" = 1 ] || { echo "ERROR the refused rollback changed something"; exit 1; }
psql_admin -c "DROP DATABASE \"${DB}_s\" WITH (FORCE)"
[ "$(psql_admin -At -c "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'mp\_native\_delivery\_%'")" = 0 ] || { echo "ERROR a role was left"; exit 1; }
echo "ok  store scope and native delivery apply and roll back independently in either order; the refusals hold"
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
# Hosted default privileges give Lovable's read role SELECT and INSERT on every new table.
HELD="SELECT count(*) FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE a.grantee='sandbox_exec'::regrole AND c.relnamespace='public'::regnamespace AND c.relname IN ('mp_artwork_configuration_documents','mp_vehicle_decode_records','mp_vehicle_photograph_subjects','mp_vehicle_photographs','mp_vehicle_photograph_decisions','mp_marketpass_layout_policy','mp_artwork_delivery_approvals','mp_artwork_digest_provenance','mp_artwork_digest_verifications')"
[ "$("${P[@]}" -At -c "$HELD")" = 18 ] || { echo "ERROR expected the default privileges on the nine evidence tables"; exit 1; }
if "${P[@]}" -f "$ROLES.sql" >/dev/null 2>"$LOG"; then echo "ERROR the role applied while another role can write evidence"; exit 1; fi
grep -q 'run the owner-run sandbox file' "$LOG" || { echo "ERROR wrong refusal"; cat "$LOG"; exit 1; }
for round in 1 2; do "${P[@]}" -f "$SANDBOX.sql" >/dev/null; done
[ "$("${P[@]}" -At -c "$HELD")" = 0 ] || { echo "ERROR the sandbox file left a right"; exit 1; }
echo "ok  the role is refused until the owner-run file has taken the evidence tables from the read role"
# The role takes nothing from anyone: with its own entries removed, every existing object is as it was.
SHUT=$("${P[@]}" -At -c "$FP"); WITHOUT="${FP//coalesce(p.proacl::text,\'\')/regexp_replace(coalesce(p.proacl::text,\'\'),\',mp_native_delivery_runtime=X/[a-z_]+\',\'\')}"
[ "$WITHOUT" != "$FP" ] || { echo "ERROR the comparison was not built"; exit 1; }
for round in 1 2 3; do "${P[@]}" -f "$ROLES.sql" >/dev/null 2>"$LOG" || { echo "ERROR applying $ROLES.sql"; cat "$LOG"; exit 1; }; done
[ "$("${P[@]}" -At -c "$FP")" != "$SHUT" ] && [ "$("${P[@]}" -At -c "$WITHOUT")" = "$SHUT" ] || { echo "ERROR the role changed something else"; exit 1; }
for round in 1 2; do "${P[@]}" -f "$ROLES.rollback.sql" >/dev/null 2>"$LOG" || { echo "ERROR rolling back the role"; cat "$LOG"; exit 1; }; done
[ "$("${P[@]}" -At -c "$FP")" = "$SHUT" ] || { echo "ERROR the role's rollback did not restore the schema"; exit 1; }
# A login that already belongs to service_role, or a runtime role that can do more, is refused and never repaired.
for bad in "CREATE ROLE mp_native_delivery_login NOINHERIT CONNECTION LIMIT 8;GRANT service_role TO mp_native_delivery_login" "CREATE ROLE mp_native_delivery_runtime NOINHERIT BYPASSRLS" "CREATE ROLE mp_native_delivery_runtime NOINHERIT LOGIN" "CREATE ROLE mp_native_delivery_runtime NOINHERIT;GRANT SELECT ON public.mp_inventory_stays TO mp_native_delivery_runtime" "CREATE ROLE mp_native_delivery_login NOINHERIT CONNECTION LIMIT -1" "GRANT EXECUTE ON FUNCTION public.mp_native_delivery_trust(text[]) TO PUBLIC" "ALTER FUNCTION public.mp_native_delivery_trust(text[]) SECURITY INVOKER"; do
 if { echo "BEGIN;$bad;"; cat "$ROLES.sql"; echo "ROLLBACK;"; } | "${P[@]}" >/dev/null 2>"$LOG"; then echo "ERROR the role migration accepted: $bad"; exit 1; fi
 grep -qE 'attribute it must not have|unexpected membership|more than the seventeen|open to PUBLIC' "$LOG" || { echo "ERROR wrong refusal for: $bad"; cat "$LOG"; exit 1; }
done
"${P[@]}" -f "$ROLES.sql" >/dev/null 2>"$LOG" || { echo "ERROR re-applying $ROLES.sql"; cat "$LOG"; exit 1; }
echo "ok  the role applied three times, changed no other privilege, rolled back twice to the exact prior schema, and refused seven wrong starting points"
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
for f in "$SCOPE.sql" "$SCOPE.sandbox.sql" "$SCOPE.sql"; do "${P[@]}" -f "$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
"${P[@]}" -f "$T/05_fixture.sql" >/dev/null 2>"$LOG" || { echo "ERROR 05_fixture.sql"; cat "$LOG"; exit 1; }
for t in 10_reads 20_records 25_generation_job 30_privileges 40_admin_readiness 50_store_scope; do
 OUT=$("${P[@]}" -f "$T/$t.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR $t.sql failed"; exit 1; }
 echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR $t.sql"; exit 1; }
 N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
 [ "$N" -gt 0 ] || { echo "ERROR $t.sql made no assertions"; exit 1; }
 echo "ok  $t.sql: $N assertions"
done
ALX_DB="$DB" node services/marketpass-media-storage/test-native-delivery-integration.mjs
# The driver the host is given in production. CI: npm install --prefix /tmp/alx-driver postgres@3.4.9. Absent is a failure, not a skip.
ALX_DB="$DB" ALX_POSTGRES_DRIVER="${ALX_POSTGRES_DRIVER:-/tmp/alx-driver/node_modules/postgres/src/index.js}" node services/marketpass-media-storage/test-native-delivery-credential-integration.mjs
ALX_DB="$DB" ALX_POSTGRES_DRIVER="${ALX_POSTGRES_DRIVER:-/tmp/alx-driver/node_modules/postgres/src/index.js}" node services/marketpass-media-storage/test-native-delivery-host-integration.mjs
HELDFP=$("${P[@]}" -At -c "$FP")
psql -X -q -d "$DB" -f "$READS.rollback.sql" >/dev/null 2>"$LOG" || true
grep -q 'roll back 20270102110000 first' "$LOG" || { echo "ERROR the reads rollback was not refused under the runtime role"; cat "$LOG"; exit 1; }
[ "$("${P[@]}" -At -c "$FP")" = "$HELDFP" ] || { echo "ERROR the refused reads rollback changed something"; exit 1; }
echo "ok  the reads rollback refuses while the runtime role is applied and changes nothing"
"${P[@]}" -f "$ROLES.rollback.sql" >/dev/null 2>"$LOG" || { echo "ERROR rolling back the role"; cat "$LOG"; exit 1; }
"${P[@]}" -f "$READS.rollback.sql" >/dev/null 2>"$LOG" || { echo "ERROR rolling back the reads"; cat "$LOG"; exit 1; }
if "${P[@]}" -f "$EVIDENCE.rollback.sql" >/dev/null 2>"$LOG"; then echo "ERROR rollback dropped recorded evidence"; exit 1; fi
grep -q 'rollback refused' "$LOG" || { echo "ERROR rollback failed for the wrong reason"; cat "$LOG"; exit 1; }
echo "ok  the evidence rollback refuses once records exist"
kept(){ local t out=""; for t in mp_artwork_configuration_documents mp_vehicle_decode_records mp_vehicle_photograph_subjects mp_vehicle_photographs mp_vehicle_photograph_decisions mp_marketpass_layout_policy mp_artwork_delivery_approvals mp_artwork_digest_provenance mp_artwork_digest_verifications; do
  if [ "$("${P[@]}" -At -c "SELECT to_regclass('public.$t') IS NULL")" = t ]; then out="$out $t=gone"; else out="$out $t=$("${P[@]}" -At -c "SELECT count(*) FROM public.$t")"; fi
 done; echo "$out"; }
ROWS="$(kept)"; KEPTFP=$("${P[@]}" -At -c "$FP")
grep -qE '=[1-9]' <<<"$ROWS" || { echo "ERROR no recorded row to protect"; exit 1; }
psql -X -q -d "$DB" -f "$EVIDENCE.rollback.sql" >/dev/null 2>"$LOG" || true
grep -q 'rollback refused' "$LOG" || { echo "ERROR the evidence rollback was not refused"; cat "$LOG"; exit 1; }
[ "$(kept)" = "$ROWS" ] && [ "$("${P[@]}" -At -c "$FP")" = "$KEPTFP" ] || { echo "ERROR a refused rollback changed something: $ROWS became $(kept)"; exit 1; }
echo "ok  without ON_ERROR_STOP the refused evidence rollback keeps every table and row"
echo "marketpass native delivery passed on the $ROUTE path, $(psql_admin -At -c 'show server_version')"
