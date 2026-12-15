#!/usr/bin/env bash
# MarketPASS generation job infrastructure against a scratch database only.
# Needs a PostgreSQL server reachable with the libpq environment and Node 22.
# Optional argument 16 or 17 asserts the server major version. Creates and drops
# one database named alx_gen_<pid>; never reads a hosted connection string. The
# generation provider is a mock in every test; no network call is made.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
unset DATABASE_URL SUPABASE_DB_URL PGSERVICE PGSERVICEFILE
WANT="${1:-}"
case "$WANT" in ""|16|17) ;; *) echo "Use 16 or 17" >&2; exit 2;; esac
DB="alx_gen_$$"
MIGS="supabase/migrations/20261214100000_marketpass_generation_jobs_disabled.sql supabase/migrations/20261214110000_marketpass_generation_lifecycle.sql"
T=supabase/tests/marketpass_generation
LOG="$(mktemp)"
psql_admin(){ psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
P=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
cleanup(){ psql_admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1 || true; rm -f "$LOG"; }
trap cleanup EXIT
MAJOR=$(psql_admin -At -c "show server_version_num" | cut -c1-2)
[ -z "$WANT" ] || [ "$WANT" = "$MAJOR" ] || { echo "ERROR server major version is $MAJOR, wanted $WANT" >&2; exit 1; }
psql_admin -c "CREATE DATABASE \"$DB\""
"${P[@]}" -f supabase/tests/marketpass_snapshot/00_stub.sql >/dev/null 2>&1
for MIG in $MIGS; do "${P[@]}" -f "$MIG" >/dev/null 2>"$LOG" || { echo "ERROR applying $MIG"; cat "$LOG"; exit 1; }; done
FP="SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (
 SELECT 'f:'||p.oid::regprocedure::text||md5(pg_get_functiondef(p.oid))||coalesce(p.proacl::text,'') AS x FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'mp\\_generation%'
 UNION ALL SELECT 'c:'||c.relname||coalesce(c.relacl::text,'')||c.relrowsecurity::text FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname LIKE 'mp\\_generation%'
 UNION ALL SELECT 'k:'||conrelid::regclass::text||conname||pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid::regclass::text LIKE 'mp\\_generation%'
 UNION ALL SELECT 't:'||tgrelid::regclass::text||tgname||pg_get_triggerdef(oid) FROM pg_trigger WHERE tgname LIKE 'mp\\_generation%') s"
BEFORE=$("${P[@]}" -At -c "$FP")
for round in 1 2; do for MIG in $MIGS; do "${P[@]}" -f "$MIG" >/dev/null 2>"$LOG" || { echo "ERROR replaying $MIG"; cat "$LOG"; exit 1; }; done; done
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR replaying changed the schema ($BEFORE -> $AFTER)"; exit 1; }
[ "$("${P[@]}" -At -c "select count(*) from public.mp_generation_control where mode='disabled'")" = 1 ] || { echo "ERROR replay changed the mode"; exit 1; }
echo "ok  generation queue and lifecycle migrations applied and replayed twice with an unchanged fingerprint; mode disabled"
"${P[@]}" -f "$T/05_lifecycle_fixture.sql" >/dev/null 2>"$LOG" || { echo "ERROR 05_lifecycle_fixture.sql"; cat "$LOG"; exit 1; }
OUT=$("${P[@]}" -f "$T/10_generation_jobs.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR 10_generation_jobs.sql failed"; exit 1; }
echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR 10_generation_jobs.sql"; exit 1; }
N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
[ "$N" -gt 0 ] || { echo "ERROR 10_generation_jobs.sql made no assertions"; exit 1; }
echo "ok  10_generation_jobs.sql: $N assertions"
export ALX_SHARP_MODULE="${ALX_SHARP_MODULE:-/tmp/alx-sharp/node_modules/sharp/dist/index.cjs}"
ALX_DB="$DB" node services/marketpass-media-storage/test-generation-worker-integration.mjs
OUT=$("${P[@]}" -f "$T/20_generation_lifecycle.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR 20_generation_lifecycle.sql failed"; exit 1; }
echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR 20_generation_lifecycle.sql"; exit 1; }
N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
[ "$N" -gt 0 ] || { echo "ERROR 20_generation_lifecycle.sql made no assertions"; exit 1; }
echo "ok  20_generation_lifecycle.sql: $N assertions"
[ "$("${P[@]}" -At -c "select mode from public.mp_generation_control")" = disabled ] || { echo "ERROR the database was left out of disabled mode"; exit 1; }
echo "marketpass generation jobs passed on $(psql_admin -At -c 'show server_version')"
