#!/usr/bin/env bash
# Runs the claim-ledger scenarios against a THROWAWAY local Postgres (never a hosted database):
#   createdb iv && ./run-claims-scenarios.sh "postgresql://postgres@127.0.0.1:55471/iv"
# It applies the live 0093 migration, the proposal twice (idempotence), the scenarios,
# then 40 concurrent claims for one VIN (expect exactly 1 authorized), 40 for
# distinct VINs under a daily cap of 10 (expect exactly 10 authorized), and 40
# over the two stores of one tenant with 3 a month each (expect exactly 6).
set -euo pipefail
DB="$1"; HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../../.."
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
P=(psql "$DB" -v ON_ERROR_STOP=1 -qtA)
"${P[@]}" -c "do \$\$ begin create role anon; exception when duplicate_object then null; end \$\$; do \$\$ begin create role authenticated; exception when duplicate_object then null; end \$\$; do \$\$ begin create role service_role bypassrls; exception when duplicate_object then null; end \$\$; create table if not exists public.tenants(id uuid primary key); insert into public.tenants values ('11111111-1111-1111-1111-111111111111'),('22222222-2222-2222-2222-222222222222') on conflict do nothing; create table if not exists public.dealer_stores(id uuid primary key, tenant_id uuid not null references public.tenants(id), display_name text not null, status text not null default 'active' check (status in ('active','inactive'))); insert into public.dealer_stores values ('51111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-111111111111','T1 store','active'),('5222222a-2222-2222-2222-222222222222','22222222-2222-2222-2222-222222222222','T2 store A','active'),('5222222b-2222-2222-2222-222222222222','22222222-2222-2222-2222-222222222222','T2 store B','active') on conflict do nothing;"
"${P[@]}" -f "$ROOT/drizzle/migrations/0093_instant_vin_authorization.sql"
"${P[@]}" -f "$ROOT/supabase/proposed/instant_vin_decode_claims.sql"
"${P[@]}" -f "$ROOT/supabase/proposed/instant_vin_decode_claims.sql"
scen=$("${P[@]}" -f "$HERE/instant_vin_decode_claims.scenarios.sql" 2>&1 | grep -E "ok  |FAIL|ERROR" || true); echo "$scen"
if echo "$scen" | grep -q -E "FAIL|ERROR"; then exit 1; fi
"${P[@]}" -c "truncate instant_vin_pull_approvals, instant_vin_claims, instant_vin_pulls; update instant_vin_authorization set daily_pull_cap=10; update instant_vin_tenant_authorization set daily_cap=50, monthly_cap=100, per_employee_daily_cap=0"
claim() { "${P[@]}" -c "select decision from instant_vin_claim_decode('11111111-1111-1111-1111-111111111111','$1','sister_app',null,null,'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',false)"; }
for i in $(seq 1 40); do claim 5N1DL1FS7TC000017 & done > "$OUT/same.out"; wait
same=$(grep -c '^authorized$' "$OUT/same.out"); echo "same VIN x40: $same authorized"; [ "$same" = 1 ]
for i in $(seq 1 40); do claim "$(printf '1FTFW1E5%09d' "$i")" & done > "$OUT/cap.out"; wait
cap=$(grep -c '^authorized$' "$OUT/cap.out"); echo "distinct VINs x40 under remaining cap 9: $cap authorized"; [ "$cap" = 9 ]
"${P[@]}" -c "truncate instant_vin_pull_approvals, instant_vin_claims, instant_vin_pulls; update instant_vin_authorization set daily_pull_cap=1000; update instant_vin_tenant_authorization set daily_cap=1000, monthly_cap=1000 where tenant_id='22222222-2222-2222-2222-222222222222'; update instant_vin_store_authorization set enabled=true, monthly_cap=3, daily_cap=0 where tenant_id='22222222-2222-2222-2222-222222222222'"
sclaim() { "${P[@]}" -c "select decision from instant_vin_claim_decode('22222222-2222-2222-2222-222222222222','$1','member',null,null,null,false,'$2')"; }
for i in $(seq 1 40); do if [ $((i % 2)) = 0 ]; then st=5222222a-2222-2222-2222-222222222222; else st=5222222b-2222-2222-2222-222222222222; fi; sclaim "$(printf '2HGFC2F5%09d' "$i")" "$st" & done > "$OUT/stores.out"; wait
stores=$(grep -c '^authorized$' "$OUT/stores.out"); echo "two stores x20 under 3 a month each: $stores authorized"; [ "$stores" = 6 ]
