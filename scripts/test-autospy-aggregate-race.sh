#!/usr/bin/env bash
# Scratch-only mixed-category contention. Run after installing aggregate SQL.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-autospy_rollout_test}"
[ "$DB" = "autospy_rollout_test" ] || { echo "scratch DB required" >&2; exit 2; }
P=(psql -v ON_ERROR_STOP=1 -q -t -A -d "$DB")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
"${P[@]}" -f supabase/tests/autospy_rollout/fixture.sql >/dev/null
seed=$("${P[@]}" -c "SELECT public.autospy_rollout_reserve_approved('seed-74','autospy-enrich','sandbox','autospy','T1','RT-0','/v2/batch/neovin/decode/jobs','recurring_enrichment','seed',925,'scheduled',0)->>'granted'")
[ "$seed" = true ]
pids=()
for i in $(seq 1 12); do
  if ((i % 2)); then caller=autospy-collect; endpoint=/v2/dealerships/inventory; category=syndication
  else caller=autospy-enrich; endpoint=/v2/decode/car/neovin/specs; category=recurring_enrichment; fi
  "${P[@]}" -c "SELECT pg_sleep(0.2); SELECT public.autospy_rollout_reserve_approved('mixed-$i','$caller','sandbox','autospy','T1','RT-0','$endpoint','$category','mix-$i',1,'scheduled',1000000)->>'granted'" >"$tmp/$i" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
grants=$(grep -h -c '^true$' "$tmp"/* | awk '{s+=$1} END {print s+0}')
total=$("${P[@]}" -c "SELECT sum(reserved_microusd) FROM public.autospy_rollout_ledger WHERE state='reserved'")
[ "$grants" = 1 ] && [ "$total" = 75000000 ] || { echo "FAIL mixed-category race: grants=$grants total=$total"; exit 1; }
echo "ok 12 concurrent mixed-category contenders: one grant, combined exposure exactly 75 USD"
