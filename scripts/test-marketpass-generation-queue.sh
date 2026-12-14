#!/usr/bin/env bash
# Generation queue against a scratch database only. Needs a PostgreSQL server
# reachable with the libpq environment. Optional argument 16 or 17 asserts the
# server major version. Creates and drops databases named alg_<pid>[_n] only.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
unset DATABASE_URL SUPABASE_DB_URL PGSERVICE PGSERVICEFILE
WANT="${1:-}"
case "$WANT" in ""|16|17) ;; *) echo "Use 16 or 17" >&2; exit 2;; esac
MIG=supabase/proposed/20261214010000_marketpass_generation_queue
T=supabase/tests/marketpass_generation
DB="alg_$$"; DB2="alg_$$_2"; DB3="alg_$$_3"; DB4="alg_$$_4"
psql_admin(){ psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
cleanup(){ for d in "$DB" "$DB2" "$DB3" "$DB4"; do psql_admin -c "DROP DATABASE IF EXISTS \"$d\" WITH (FORCE)" >/dev/null 2>&1 || true; done; }
trap cleanup EXIT
MAJOR=$(psql_admin -At -c "show server_version_num" | cut -c1-2)
[ -z "$WANT" ] || [ "$WANT" = "$MAJOR" ] || { echo "ERROR server major version is $MAJOR, wanted $WANT" >&2; exit 1; }
grep -qiE '^\s*(begin|commit)\s*;' "$MIG.sql" && { echo "ERROR the migration must not contain BEGIN/COMMIT"; exit 1; }
FP="SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (
 SELECT 'f:'||p.oid::regprocedure::text||md5(pg_get_functiondef(p.oid))||coalesce(p.proacl::text,'') x FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'mp\\_gen\\_%'
 UNION ALL SELECT 'c:'||c.relname||coalesce(c.relacl::text,'') FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname LIKE 'mp\\_gen\\_%'
 UNION ALL SELECT 'k:'||conrelid::regclass::text||conname||pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid::regclass::text LIKE 'mp\\_gen\\_%'
 UNION ALL SELECT 't:'||tgname||pg_get_triggerdef(oid) FROM pg_trigger WHERE tgname LIKE 'mp\\_gen\\_%' AND NOT tgisinternal) s"

# 1. apply, replay twice with an unchanged fingerprint, assertions
psql_admin -c "CREATE DATABASE \"$DB\""
P=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
"${P[@]}" -f "$MIG.sql" >/dev/null 2>&1
BEFORE=$("${P[@]}" -At -c "$FP")
for i in 1 2; do "${P[@]}" -f "$MIG.sql" >/dev/null 2>&1; done
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR replay changed the schema ($BEFORE -> $AFTER)"; exit 1; }
echo "ok  migration applied and replayed twice with an unchanged fingerprint ($AFTER)"
OUT=$("${P[@]}" -f "$T/10_queue.sql" 2>&1) || { echo "$OUT" | grep -E "FAILED|ERROR"; echo "ERROR 10_queue.sql failed"; exit 1; }
N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
[ "$N" -ge 100 ] || { echo "ERROR 10_queue.sql made only $N assertions"; exit 1; }
echo "ok  10_queue.sql: $N assertions"
"${P[@]}" -f "$MIG.rollback.sql" >/dev/null 2>/tmp/alg_rb.$$ && { echo "ERROR rollback ran over generation outputs"; exit 1; }
grep -q 'rollback refused' /tmp/alg_rb.$$ || { echo "ERROR rollback failed for the wrong reason"; cat /tmp/alg_rb.$$; exit 1; }
rm -f /tmp/alg_rb.$$
echo "ok  rollback refuses once outputs exist"

# 2. clean rollback and re-apply on an empty queue
psql_admin -c "CREATE DATABASE \"$DB2\""
P2=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB2")
"${P2[@]}" -f "$MIG.sql" >/dev/null 2>&1
"${P2[@]}" -f "$MIG.rollback.sql" >/dev/null 2>&1
[ "$("${P2[@]}" -At -c "select count(*) from pg_class where relnamespace='public'::regnamespace and relname like 'mp\_gen\_%'")" = 0 ] || { echo "ERROR rollback left tables"; exit 1; }
[ "$("${P2[@]}" -At -c "select count(*) from pg_proc where pronamespace='public'::regnamespace and proname like 'mp\_gen\_%'")" = 0 ] || { echo "ERROR rollback left functions"; exit 1; }
"${P2[@]}" -f "$MIG.sql" >/dev/null 2>&1
[ "$("${P2[@]}" -At -c "$FP")" = "$AFTER" ] || { echo "ERROR re-apply after rollback differs"; exit 1; }
echo "ok  empty queue rolls back cleanly and re-applies to the same fingerprint"

# 3. two-session races: monthly limit and duplicate enqueue
psql_admin -c "CREATE DATABASE \"$DB3\""
P3=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB3")
"${P3[@]}" -f "$MIG.sql" >/dev/null 2>&1
"${P3[@]}" >/dev/null <<'SQL'
UPDATE mp_gen_control SET owner_user_id='d0000000-0000-4000-8000-000000000001';
SELECT mp_gen_set_controls('d0000000-0000-4000-8000-000000000001',true,10,50);
SELECT mp_gen_release_stop('d0000000-0000-4000-8000-000000000001');
SELECT mp_gen_owner_authorize('d0000000-0000-4000-8000-000000000001',100,1000,now()+interval '1 day');
SELECT mp_gen_enqueue('d0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000100','d0000000-0000-4000-8000-000000000101',
 ('d0000000-0000-4000-8000-'||lpad((300+g)::text,12,'0'))::uuid,'5N1DL1GS9PC374214','new','inventory','angled','RI-03','inventory-oem-classic-3x2','factory',
 encode(sha256(convert_to('cfg'||g,'UTF8')),'hex'),NULL,NULL,'mock-provider',10) FROM generate_series(1,20) g;
SQL
"${P3[@]}" -At -c "BEGIN; SELECT count(*) FROM mp_gen_claim('d0000000-0000-4000-8000-000000000003',10,60,NULL); SELECT pg_sleep(1); COMMIT;" > /tmp/alg_a.$$ &
A=$!
sleep 0.3
"${P3[@]}" -At -c "SELECT count(*) FROM mp_gen_claim('d0000000-0000-4000-8000-000000000004',10,60,NULL)" > /tmp/alg_b.$$ &
B=$!
wait $A; wait $B
RES=$("${P3[@]}" -At -c "select count(*)||','||count(distinct job_id)||','||sum(reserved_cents) from mp_gen_spend where state='reserved'")
rm -f /tmp/alg_a.$$ /tmp/alg_b.$$
[ "$RES" = "5,5,50" ] || { echo "ERROR concurrent claims exceeded the monthly limit or double-claimed ($RES)"; exit 1; }
echo "ok  two concurrent workers claimed exactly 5 distinct jobs within the 50-cent monthly limit"
Q="SELECT created FROM mp_gen_enqueue('d0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000100','d0000000-0000-4000-8000-000000000101','d0000000-0000-4000-8000-000000000999','5N1DL1GS9PC374214','new','inventory','angled','RI-03','inventory-oem-classic-3x2','factory',repeat('e',64),NULL,NULL,'mock-provider',10)"
for i in 1 2 3 4; do "${P3[@]}" -At -c "$Q" >/dev/null & done; wait
[ "$("${P3[@]}" -At -c "select count(*) from mp_gen_job where stay_id='d0000000-0000-4000-8000-000000000999'")" = 1 ] || { echo "ERROR concurrent duplicate enqueue created more than one job"; exit 1; }
echo "ok  four concurrent identical enqueues produced one job"
[ "$("${P3[@]}" -At -c "select mp_gen_audit_verify()")" = t ] || { echo "ERROR audit chain broken under concurrency"; exit 1; }
echo "ok  audit chain verifies after concurrent activity"
# 4. synthetic end-to-end lifecycle on a fresh queue
psql_admin -c "CREATE DATABASE \"$DB4\""
psql -X -q -v ON_ERROR_STOP=1 -d "$DB4" -f "$MIG.sql" >/dev/null 2>&1
ALG_DB="$DB4" node services/marketpass-media-storage/test-generation-lifecycle-integration.mjs
echo "marketpass generation queue passed on $(psql_admin -At -c 'show server_version')"
