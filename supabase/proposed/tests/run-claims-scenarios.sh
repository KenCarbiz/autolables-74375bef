#!/usr/bin/env bash
# Runs the claim-ledger scenarios against a THROWAWAY local Postgres (never a hosted database):
#   createdb iv && ./run-claims-scenarios.sh "postgresql://postgres@localhost/iv"
# It applies the live 0093 migration, the proposal twice (idempotence), the scenarios,
# then 40 concurrent claims for one VIN (expect exactly 1 authorized) and 40 for
# distinct VINs under a daily cap of 10 (expect exactly 10 authorized).
set -euo pipefail
DB="$1"; HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../../.."
P=(psql "$DB" -v ON_ERROR_STOP=1 -qtA)
"${P[@]}" -c "do \$\$ begin create role anon; exception when duplicate_object then null; end \$\$; do \$\$ begin create role authenticated; exception when duplicate_object then null; end \$\$; do \$\$ begin create role service_role; exception when duplicate_object then null; end \$\$; create table if not exists public.tenants(id uuid primary key); insert into public.tenants values ('11111111-1111-1111-1111-111111111111'),('22222222-2222-2222-2222-222222222222') on conflict do nothing;"
"${P[@]}" -f "$ROOT/drizzle/migrations/0093_instant_vin_authorization.sql"
"${P[@]}" -f "$ROOT/supabase/proposed/instant_vin_decode_claims.sql"
"${P[@]}" -f "$ROOT/supabase/proposed/instant_vin_decode_claims.sql"
"${P[@]}" -f "$HERE/instant_vin_decode_claims.scenarios.sql" 2>&1 | grep -E "ok  |FAIL" || true
"${P[@]}" -c "truncate instant_vin_claims; truncate instant_vin_pulls; update instant_vin_authorization set daily_pull_cap=10; update instant_vin_tenant_authorization set daily_cap=50, monthly_cap=100, per_employee_daily_cap=0"
claim() { "${P[@]}" -c "select decision from instant_vin_claim_decode('11111111-1111-1111-1111-111111111111','$1','sister_app',null,null,'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',false)"; }
for i in $(seq 1 40); do claim 5N1DL1FS7TC000017 & done > /tmp/iv-same.out; wait
same=$(grep -c '^authorized$' /tmp/iv-same.out); echo "same VIN x40: $same authorized"; [ "$same" = 1 ]
for i in $(seq 1 40); do claim "$(printf '1FTFW1E5%09d' "$i")" & done > /tmp/iv-cap.out; wait
cap=$(grep -c '^authorized$' /tmp/iv-cap.out); echo "distinct VINs x40 under remaining cap 9: $cap authorized"; [ "$cap" = 9 ]
