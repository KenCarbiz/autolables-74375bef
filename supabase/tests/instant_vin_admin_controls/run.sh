#!/usr/bin/env bash
# Runs the proposed Instant VIN admin controls and the 0093 review against
# throwaway databases on a scratch PostgreSQL 16. Never point it at a hosted
# database. Usage:
#   PGHOST=/path/to/socketdir PGPORT=55442 supabase/tests/instant_vin_admin_controls/run.sh
set -euo pipefail
cd "$(dirname "$0")"
DB1="ivadmin_behaviour_$$"
DB2="ivadmin_review_$$"
DB3="ivadmin_sessions_$$"
cleanup() { for d in "$DB1" "$DB2" "$DB3"; do dropdb --if-exists "$d" >/dev/null 2>&1 || true; done; }
trap cleanup EXIT
run() { psql -X -q -t -A -v ON_ERROR_STOP=1 "$@" 2>&1 | sed -E "s/^psql:[^ ]* (NOTICE|WARNING):  //" | grep -v -E "^$|^t$|^void$|skipping" || true; }

echo "== behaviour (00_stub + 10_behaviour)"
createdb "$DB1"
out=$(run -d "$DB1" -f 00_stub.sql -f 10_behaviour.sql); echo "$out"
if echo "$out" | grep -q -E "FAIL|ERROR"; then exit 1; fi

echo "== review of 0093 as applied (00_stub + 20_review_0093)"
createdb "$DB2"
out=$(run -d "$DB2" -f 00_stub.sql -f 20_review_0093.sql); echo "$out"
if echo "$out" | grep -q -E "FAIL|ERROR"; then exit 1; fi

echo "== two sessions"
createdb "$DB3"
run -d "$DB3" -f 00_stub.sql -c '\ir ../../proposed/20261223090100_instant_vin_admin_controls.sql' >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -d "$DB3" >/dev/null <<'SQL'
INSERT INTO auth.users (id, email) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'platform.admin@example.com');
INSERT INTO public.user_roles (user_id, role) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'admin');
INSERT INTO public.tenants (id, name, slug) VALUES ('11111111-1111-4111-8111-111111111111', 'Pilot Rooftop', 'pilot');
SQL
ADMIN="SET ROLE authenticated; SELECT set_config('request.jwt.claims', '{\"sub\":\"aaaaaaaa-0000-4000-8000-000000000001\"}', false);"
fail=0

# S1 an admin update waits for an authorization that holds the pull lock.
psql -X -q -d "$DB3" -c "BEGIN; SELECT * FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', 'member'); SELECT pg_sleep(3); COMMIT;" >/dev/null 2>&1 &
holder=$!
sleep 1
s1=$(psql -X -q -t -A -d "$DB3" -c "SET lock_timeout = '500ms'; $ADMIN SELECT public.instant_vin_admin_update('{\"emergency_stop\":true,\"emergency_note\":\"lock wait test\"}');" 2>&1 || true)
wait "$holder"
if echo "$s1" | grep -q "lock timeout"; then echo "PASS S1 the emergency stop waits on the pull lock (lock_timeout hit while a pull held it)"; else echo "FAIL S1 expected a lock timeout, got: $s1"; fail=1; fi
s1b=$(psql -X -q -t -A -d "$DB3" -c "$ADMIN SELECT public.instant_vin_admin_update('{\"emergency_stop\":true,\"emergency_note\":\"lock released now\"}')->>'ok';" 2>&1 | tail -1)
s1c=$(psql -X -q -t -A -d "$DB3" -c "SELECT reason FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', 'member');" | tail -1)
if [ "$s1b" = "true" ] && [ "$s1c" = "not_authorized" ]; then echo "PASS S1 once the holder commits the stop applies and the next v1 pull is refused"; else echo "FAIL S1 after release: update=$s1b next=$s1c"; fail=1; fi

# S2 v1 under REPEATABLE READ: a snapshot taken before the lock can pass the cap.
psql -X -q -d "$DB3" >/dev/null <<'SQL'
TRUNCATE public.instant_vin_pulls;
UPDATE public.instant_vin_authorization SET enabled = true, emergency_stop = false, emergency_note = NULL, monthly_pull_cap = 1, per_tenant_monthly_cap = 1;
SQL
psql -X -q -d "$DB3" -c "BEGIN; SELECT * FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', 'member'); SELECT pg_sleep(2); COMMIT;" >/dev/null 2>&1 &
holder=$!
sleep 0.5
s2=$(psql -X -q -t -A -d "$DB3" -c "BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT count(*) FROM public.instant_vin_pulls; SELECT authorized FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330816', 'member'); COMMIT;" 2>&1 | tail -1)
wait "$holder"
n2=$(psql -X -q -t -A -d "$DB3" -c "SELECT count(*) FROM public.instant_vin_pulls;")
if [ "$s2" = "t" ] && [ "$n2" = "2" ]; then
  echo "OBSERVED S2 v1 called inside a REPEATABLE READ transaction that already took its snapshot authorized a second pull against a cap of 1 ($n2 rows). PostgREST runs each RPC as its own READ COMMITTED statement, so the edge path is not affected."
else
  echo "PASS S2 the cap held under REPEATABLE READ (authorized=$s2, rows=$n2)"
fi

# S3 the same two sessions under READ COMMITTED, as PostgREST calls it: the cap holds.
psql -X -q -d "$DB3" -c "TRUNCATE public.instant_vin_pulls;" >/dev/null
psql -X -q -d "$DB3" -c "BEGIN; SELECT * FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', 'member'); SELECT pg_sleep(2); COMMIT;" >/dev/null 2>&1 &
holder=$!
sleep 0.5
s3=$(psql -X -q -t -A -d "$DB3" -c "SELECT reason FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330816', 'member');" 2>&1 | tail -1)
wait "$holder"
n3=$(psql -X -q -t -A -d "$DB3" -c "SELECT count(*) FROM public.instant_vin_pulls;")
if [ "$s3" = "monthly_cap" ] && [ "$n3" = "1" ]; then echo "PASS S3 two concurrent READ COMMITTED pulls against a cap of 1: one row, the second refused monthly_cap"; else echo "FAIL S3 reason=$s3 rows=$n3"; fail=1; fi

# S4 the rollback drops the three functions and keeps the row and the audit trail.
psql -X -q -d "$DB3" -v ON_ERROR_STOP=1 -f ../../proposed/20261223090100_instant_vin_admin_controls.rollback.sql >/dev/null
s4=$(psql -X -q -t -A -d "$DB3" -c "SELECT count(*) FROM pg_proc WHERE proname LIKE 'instant_vin_admin_%';")
s4b=$(psql -X -q -t -A -d "$DB3" -c "SELECT (SELECT count(*) FROM public.instant_vin_authorization) || ':' || (SELECT count(*) FROM public.audit_log WHERE entity_type = 'instant_vin_authorization');")
if [ "$s4" = "0" ] && [ "$s4b" = "1:1" ]; then echo "PASS S4 rollback drops the three functions; the authorization row and its audit row (the S1 stop; the timed-out attempt left none) stay"; else echo "FAIL S4 functions=$s4 row:audit=$s4b"; fail=1; fi

exit $fail
