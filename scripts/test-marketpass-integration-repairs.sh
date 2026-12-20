#!/usr/bin/env bash
# Integration repairs on top of the MarketPASS migration chain, against a scratch
# database only. Needs a PostgreSQL server reachable with the libpq environment
# (PGHOST, PGPORT, PGUSER, PGPASSWORD). It creates and drops one database named
# mpi_<pid> and touches nothing else; it never reads a hosted connection string.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
unset DATABASE_URL SUPABASE_DB_URL PGSERVICE PGSERVICEFILE
DB="mpi_$$"
case "$DB" in mpi_[0-9]*) ;; *) echo "refusing database name $DB" >&2; exit 2;; esac
M=supabase/migrations
T=supabase/tests/marketpass_media_integration
LOG="$(mktemp)"
psql_admin(){ psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
P=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
cleanup(){ psql_admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1 || true; rm -f "$LOG"; }
trap cleanup EXIT
psql_admin -At -c "select version()"
psql_admin -c "CREATE DATABASE \"$DB\""

"${P[@]}" -f supabase/tests/marketpass_snapshot/00_stub.sql >/dev/null 2>&1
"${P[@]}" -f "$T/00_prelude.sql"
"${P[@]}" -f supabase/tests/marketpass_artwork_exchange/00_entitlements_stub.sql

# The MarketPASS chain, in filename order, then this repair set. Earlier
# migrations in the directory belong to the hosted application schema and are not
# part of the disposable stand-in.
CHAIN=$(cd "$M" && ls 20261210*_marketpass_*.sql | awk '$0 < "20261210118000"')
MINE=$(cd "$M" && ls 2026121[01]*_marketpass_*.sql | awk '$0 >= "20261210118000" && $0 < "20261211105000"')
[ -n "$CHAIN" ] && [ -n "$MINE" ] || { echo "ERROR migration selection is empty" >&2; exit 1; }
for f in $CHAIN; do "${P[@]}" -f "$M/$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
echo "ok  $(echo "$CHAIN" | wc -l) chain migrations applied in filename order"
for f in $MINE; do "${P[@]}" -f "$M/$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
echo "ok  $(echo "$MINE" | wc -l) repair migrations applied: $(echo $MINE | sed 's/_marketpass_[a-z_]*\.sql//g')"

FP="SELECT md5(string_agg(x, '|' ORDER BY x)) FROM (
  SELECT 'f:' || p.oid::regprocedure::text || md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, '') AS x FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'mp\\_%'
  UNION ALL SELECT 'c:' || c.relname || c.relkind::text || coalesce(c.relacl::text, '') || c.relrowsecurity::text FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relname LIKE 'mp\\_%'
  UNION ALL SELECT 'a:' || a.attrelid::regclass::text || a.attname || a.atttypid::regtype::text || a.attnotnull::text FROM pg_attribute a
   JOIN pg_class c ON c.oid = a.attrelid WHERE c.relnamespace = 'public'::regnamespace AND c.relname LIKE 'mp\\_%' AND a.attnum > 0 AND NOT a.attisdropped
  UNION ALL SELECT 'k:' || conrelid::regclass::text || conname || pg_get_constraintdef(oid) FROM pg_constraint
   WHERE conrelid::regclass::text LIKE 'mp\\_%'
  UNION ALL SELECT 't:' || tgrelid::regclass::text || tgname || pg_get_triggerdef(oid) FROM pg_trigger WHERE tgname LIKE 'mp\\_%') s"
BEFORE=$("${P[@]}" -At -c "$FP")
for round in 1 2; do for f in $MINE; do "${P[@]}" -f "$M/$f" >/dev/null 2>"$LOG" || { echo "ERROR replaying $f"; cat "$LOG"; exit 1; }; done; done
AFTER=$("${P[@]}" -At -c "$FP")
[ -n "$BEFORE" ] && [ "$BEFORE" = "$AFTER" ] || { echo "ERROR replaying the repair migrations twice changed the schema ($BEFORE -> $AFTER)"; exit 1; }
echo "ok  replaying the repair migrations twice leaves the schema fingerprint unchanged ($AFTER)"

# R1: the whole chain applied a second and a third time, in filename order, the
# way a recovery replays it. A file that is not idempotent must be refused as a
# whole (its transaction rolls back and the fingerprint does not move); a file
# that replays may change a definition only transiently, and after each full pass
# the fingerprint (every mp_ function body and ACL, table ACL and RLS, column,
# constraint and trigger, which covers the approval, quarantine and assignment
# fences) must equal the first install exactly.
REFUSED=0
for round in 1 2; do
  for f in $CHAIN $MINE; do
    PRE=$("${P[@]}" -At -c "$FP")
    if ! "${P[@]}" -f "$M/$f" >/dev/null 2>"$LOG"; then
      [ "$("${P[@]}" -At -c "$FP")" = "$PRE" ] || { echo "ERROR $f failed part-way through a replay and changed the schema"; cat "$LOG"; exit 1; }
      REFUSED=$((REFUSED+1))
    fi
  done
  [ "$("${P[@]}" -At -c "$FP")" = "$AFTER" ] || { echo "ERROR full chain replay round $round left a different schema"; exit 1; }
done
echo "ok  the whole chain replayed twice: end state identical to the first install; $((REFUSED/2)) non-idempotent files refused atomically each round"

"${P[@]}" -f "$T/01_fixture.sql" >/dev/null
for t in 10_registration 20_effective_preferences 30_paid_path_fence 40_head_servable 50_rollback_fence; do
  OUT=$("${P[@]}" -f "$T/$t.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR $t.sql failed"; exit 1; }
  echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR $t.sql"; exit 1; }
  echo "ok  $t.sql: $(echo "$OUT" | grep -c 'NOTICE:  ok ') assertions"
done
bash "$T/11_registration_race.sh" "$DB"
bash "$T/31_dispatch_shutdown_race.sh" "$DB"
echo "marketpass integration repairs passed on $(psql_admin -At -c 'show server_version')"
