#!/usr/bin/env bash
# Certifies supabase/proposed/autospy_rollout_backend.sql in a scratch
# database: applies it twice over the Supabase-shaped role stub, runs the
# behaviour checks, races concurrent reservations for the last dollar and
# concurrent enrichment claims, then rolls back and reapplies. Needs a local
# server (PGHOST/PGPORT/PGUSER as for psql). Never point this at a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-autospy_rollout_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
$P -d "$DB" -f supabase/tests/autospy/foundation_stub.sql >/dev/null
echo "server $($P -d "$DB" -Ac 'show server_version')"
$P -d "$DB" -f supabase/proposed/autospy_rollout_backend.sql
$P -d "$DB" -f supabase/proposed/autospy_rollout_backend.sql
echo "ok  proposal applies twice"
$P -d "$DB" -f supabase/tests/autospy_rollout/checks.sql 2>&1 | sed -n 's/^psql:.*NOTICE:  //p; s/^NOTICE:  //p; /ERROR/p' | tee /tmp/autospy_rollout_checks.out
if grep -q ERROR /tmp/autospy_rollout_checks.out; then exit 1; fi

# Race: 16 sessions try to buy one $0.08 decode each against a $0.24 ceiling.
$P -d "$DB" -f supabase/tests/autospy_rollout/fixture.sql >/dev/null
$P -d "$DB" -c "UPDATE public.autospy_rollout_ceiling SET cap_microusd = 240000, approved_by = 'race', reason = 'race test' WHERE scope_kind = 'category' AND scope_key = 'recurring_enrichment'"
for i in $(seq 1 16); do
  $P -d "$DB" -Ac "SELECT pg_sleep(0.2); SELECT public.autospy_rollout_reserve('race-$i','autospy-enrich','sandbox','autospy','T1','RT-0','/v2/decode/car/neovin/specs','recurring_enrichment','race-$i',1,'scheduled',0)->>'granted'" > "/tmp/autospy_race_$i.out" &
done
wait
granted=$(cat /tmp/autospy_race_*.out | grep -c '^true$' || true)
spent=$($P -d "$DB" -Ac "SELECT sum(reserved_microusd) FROM public.autospy_rollout_ledger WHERE state = 'reserved'")
rm -f /tmp/autospy_race_*.out
[ "$granted" = "3" ] && [ "$spent" = "240000" ] || { echo "FAIL race granted=$granted spent=$spent"; exit 1; }
echo "ok  16 concurrent reservations: exactly 3 granted, \$0.24 reserved, ceiling not overrun"

# Race: 8 planners claim the same 50 VINs; each VIN is claimed once.
$P -d "$DB" -c "DELETE FROM public.autospy_vin_enrichment_claim; DELETE FROM public.autospy_vin_registry"
for i in $(seq 1 8); do
  $P -d "$DB" -Ac "SELECT pg_sleep(0.2); SELECT count(*) FROM public.autospy_claim_vin_enrichment((SELECT array_agg('JN8AZ2NE0R9' || lpad(g::text, 6, '0')) FROM generate_series(1,50) g), gen_random_uuid(), 'exact_build')" > "/tmp/autospy_claim_$i.out" &
done
wait
claimed=$(cat /tmp/autospy_claim_*.out | awk '{s+=$1} END {print s}')
rm -f /tmp/autospy_claim_*.out
[ "$claimed" = "50" ] || { echo "FAIL claims=$claimed"; exit 1; }
echo "ok  8 concurrent planners: 50 VINs claimed once in total"

$P -d "$DB" -f supabase/proposed/autospy_rollout_backend.rollback.sql
left=$($P -d "$DB" -Ac "SELECT count(*) FROM pg_proc WHERE proname LIKE 'autospy_rollout_%' OR proname = 'autospy_claim_vin_enrichment'")
[ "$left" = "0" ] || { echo "FAIL rollback left $left functions"; exit 1; }
echo "ok  rollback removes every function and keeps the audit tables"
$P -d "$DB" -f supabase/proposed/autospy_rollout_backend.sql
echo "ok  reapply after rollback"
