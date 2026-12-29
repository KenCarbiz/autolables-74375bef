#!/usr/bin/env bash
# Runs the proposed Instant VIN claim ledger, Super Admin controls, settings
# guard and follow-up against throwaway databases on a scratch PostgreSQL. Never
# point it at a hosted database. Usage:
#   PGHOST=127.0.0.1 PGPORT=55471 PGUSER=postgres supabase/tests/instant_vin_admin_controls/run.sh
# Apply order checked: 0093 -> instant_vin_decode_claims -> 20261223090100 ->
# 20261223090200 -> 20261223100000 (each twice), then the full rollback in
# reverse, a re-apply on the data left behind and a second rollback.
set -euo pipefail
cd "$(dirname "$0")"
: "${PGHOST:=127.0.0.1}"; : "${PGPORT:=55471}"; : "${PGUSER:=postgres}"; export PGHOST PGPORT PGUSER
DB1="ivadmin_behaviour_$$"
DB2="ivadmin_review_$$"
DB3="ivadmin_races_$$"
DB4="ivadmin_v1_sessions_$$"
DB5="ivadmin_order_$$"
DB6="ivadmin_followup_$$"
cleanup() { for d in "$DB1" "$DB2" "$DB3" "$DB4" "$DB5" "$DB6"; do dropdb --if-exists "$d" >/dev/null 2>&1 || true; done; }
trap cleanup EXIT
run() { psql -X -q -t -A -v ON_ERROR_STOP=1 "$@" 2>&1 | sed -E "s/^psql:[^ ]* (NOTICE|WARNING):  //" \
  | grep -E "^(PASS|FAIL|OBSERVED|NOTE|ERROR|R[0-9] split)|ERROR:" || true; }
total=0
check() { echo "$1"; if echo "$1" | grep -q -E "FAIL|ERROR"; then exit 1; fi; total=$((total + $(echo "$1" | grep -c "^PASS" || true))); }

echo "== behaviour, stores, then full rollback and re-apply (00_stub + 10_behaviour + 15_stores + 40_rollback)"
createdb "$DB1"
check "$(run -d "$DB1" -f 00_stub.sql -f 10_behaviour.sql -f 15_stores.sql -f 40_rollback.sql)"

echo "== review of 0093 as applied (00_stub + 20_review_0093)"
createdb "$DB2"
check "$(run -d "$DB2" -f 00_stub.sql -f 20_review_0093.sql)"

echo "== concurrent races through dblink (00_stub + 30_races)"
createdb "$DB3"
check "$(run -d "$DB3" -v dsn="host=$PGHOST port=$PGPORT user=$PGUSER dbname=$DB3" -f 00_stub.sql -f 30_races.sql)"

echo "== the follow-up: each finding before and after, its rollback and a re-apply (00_stub + 50_followup)"
createdb "$DB6"
check "$(run -d "$DB6" -v dsn="host=$PGHOST port=$PGPORT user=$PGUSER dbname=$DB6" -f 00_stub.sql -f 50_followup.sql)"

echo "== v1 alone, two sessions"
createdb "$DB4"
psql -X -q -v ON_ERROR_STOP=1 -d "$DB4" -f 00_stub.sql >/dev/null 2>&1
psql -X -q -v ON_ERROR_STOP=1 -d "$DB4" >/dev/null <<'SQL'
INSERT INTO public.tenants (id, name, slug) VALUES ('11111111-1111-4111-8111-111111111111', 'Pilot Rooftop', 'pilot');
UPDATE public.instant_vin_authorization SET enabled = true, monthly_pull_cap = 1, per_tenant_monthly_cap = 1;
SQL
fail=0
# S2 v1 under REPEATABLE READ: a snapshot taken before the lock can pass the cap.
psql -X -q -d "$DB4" -c "BEGIN; SELECT * FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', 'member'); SELECT pg_sleep(2); COMMIT;" >/dev/null 2>&1 &
holder=$!
sleep 0.5
s2=$(psql -X -q -t -A -d "$DB4" -c "BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT count(*) FROM public.instant_vin_pulls; SELECT authorized FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330816', 'member'); COMMIT;" 2>&1 | tail -1)
wait "$holder"
n2=$(psql -X -q -t -A -d "$DB4" -c "SELECT count(*) FROM public.instant_vin_pulls;")
if [ "$s2" = "t" ] && [ "$n2" = "2" ]; then
  echo "OBSERVED S2 v1 called inside a REPEATABLE READ transaction that already took its snapshot authorized a second pull against a cap of 1 ($n2 rows). PostgREST runs each RPC as its own READ COMMITTED statement; instant_vin_claim_decode refuses any other isolation level (10_behaviour J1)."
else
  echo "PASS S2 the cap held under REPEATABLE READ (authorized=$s2, rows=$n2)"; total=$((total + 1))
fi
# S3 the same two sessions under READ COMMITTED, as PostgREST calls it: the cap holds.
psql -X -q -d "$DB4" -c "TRUNCATE public.instant_vin_pulls;" >/dev/null
psql -X -q -d "$DB4" -c "BEGIN; SELECT * FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', 'member'); SELECT pg_sleep(2); COMMIT;" >/dev/null 2>&1 &
holder=$!
sleep 0.5
s3=$(psql -X -q -t -A -d "$DB4" -c "SELECT reason FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330816', 'member');" 2>&1 | tail -1)
wait "$holder"
n3=$(psql -X -q -t -A -d "$DB4" -c "SELECT count(*) FROM public.instant_vin_pulls;")
if [ "$s3" = "monthly_cap" ] && [ "$n3" = "1" ]; then echo "PASS S3 two concurrent READ COMMITTED v1 pulls against a cap of 1: one row, the second refused monthly_cap"; total=$((total + 1)); else echo "FAIL S3 reason=$s3 rows=$n3"; fail=1; fi

echo "== apply order: the Super Admin controls refuse to install before the claim ledger"
createdb "$DB5"
psql -X -q -v ON_ERROR_STOP=1 -d "$DB5" -f 00_stub.sql >/dev/null 2>&1
order=$(psql -X -q -1 -v ON_ERROR_STOP=1 -d "$DB5" -f ../../proposed/20261223090100_instant_vin_admin_controls.sql 2>&1 | grep -o "needs instant_vin_decode_claims.sql applied first" | head -1 || true)
left=$(psql -X -q -t -A -d "$DB5" -c "SELECT count(*) FROM pg_proc WHERE proname LIKE 'instant\\_vin\\_admin\\_%'")
if [ "$order" = "needs instant_vin_decode_claims.sql applied first" ] && [ "$left" = "0" ]; then
  echo "PASS O1 20261223090100 on 0093 alone stops with 'needs instant_vin_decode_claims.sql applied first' and installs nothing"; total=$((total + 1))
else echo "FAIL O1 order check: '$order', $left admin functions installed"; fail=1; fi

echo "== apply order: the follow-up refuses to install until all three earlier files are applied"
# One transaction per file, as the migration tool runs it: a refusal leaves nothing behind.
state() { psql -X -q -t -A -d "$DB5" -c "SELECT (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND (p.proname LIKE 'instant\\_vin\\_%' OR p.proname LIKE 'dealer\\_profiles\\_instant\\_vin\\_%')) || ' functions, v1 for service_role ' || has_function_privilege('service_role', 'public.instant_vin_authorize_pull(uuid,text,text)', 'EXECUTE')"; }
step=2
for prior in "" instant_vin_decode_claims 20261223090100_instant_vin_admin_controls; do
  if [ -n "$prior" ]; then psql -X -q -1 -v ON_ERROR_STOP=1 -d "$DB5" -f "../../proposed/$prior.sql" >/dev/null 2>&1; fi
  case "$prior" in
    "") needs="instant_vin_decode_claims.sql"; on="0093 alone" ;;
    instant_vin_decode_claims) needs="20261223090100_instant_vin_admin_controls.sql"; on="0093 and the claim ledger" ;;
    *) needs="20261223090200_instant_vin_settings_guard.sql"; on="0093, the claim ledger and the Super Admin controls" ;;
  esac
  before=$(state)
  said=$(psql -X -q -1 -v ON_ERROR_STOP=1 -d "$DB5" -f ../../proposed/20261223100000_instant_vin_followup.sql 2>&1 | grep -o "instant_vin_followup needs [^ ]* applied first" | head -1 || true)
  after=$(state)
  if [ "$said" = "instant_vin_followup needs $needs applied first" ] && [ "$before" = "$after" ] && echo "$after" | grep -q "service_role true"; then
    echo "PASS O$step 20261223100000 on $on stops with '$said' and changes nothing ($after)"; total=$((total + 1))
  else echo "FAIL O$step order check on $on: '$said', before '$before', after '$after'"; fail=1; fi
  step=$((step + 1))
done
psql -X -q -1 -v ON_ERROR_STOP=1 -d "$DB5" -f ../../proposed/20261223090200_instant_vin_settings_guard.sql >/dev/null 2>&1
if psql -X -q -1 -v ON_ERROR_STOP=1 -d "$DB5" -f ../../proposed/20261223100000_instant_vin_followup.sql >/dev/null 2>&1 && state | grep -q "service_role false"; then
  echo "PASS O5 with all three earlier files applied the follow-up installs in one transaction ($(state))"; total=$((total + 1))
else echo "FAIL O5 the follow-up did not install on the three applied files ($(state))"; fail=1; fi

echo "== $total PASS"
exit $fail
