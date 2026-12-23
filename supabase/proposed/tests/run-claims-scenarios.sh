#!/usr/bin/env bash
# Runs the claim-ledger scenarios against a THROWAWAY local Postgres (never a hosted database),
# on a database created for this run:
#   createdb iv && ./run-claims-scenarios.sh "postgresql://postgres@127.0.0.1:55471/iv"
# Apply order: 0093 -> instant_vin_decode_claims -> 20261223090100 -> 20261223090200 ->
# 20261223100000, each twice (idempotence), on the stand-ins of the admin harness
# (supabase/tests/instant_vin_admin_controls/00_stub.sql). Then the scenarios, then 40
# concurrent claims for one VIN (expect exactly 1 authorized), 40 for distinct VINs under a
# daily cap of 10 (expect exactly 10 authorized), and 40 over the two stores of one tenant
# with 3 a month each (expect exactly 6). Then the follow-up's two ledger findings, each
# with the follow-up rolled back and with it applied: a not_sent settlement racing a new
# approval, and the v1 gate the edge can no longer fall back to. Last, the full rollback in
# reverse and a re-apply.
set -euo pipefail
DB="$1"; HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../../.."
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
P=(psql "$DB" -X -v ON_ERROR_STOP=1 -qtA)
PROPOSED="$ROOT/supabase/proposed"
apply() { "${P[@]}" -1 -f "$PROPOSED/$1" >/dev/null 2>"$OUT/apply.err" || { cat "$OUT/apply.err"; echo "FAIL applying $1"; exit 1; }; }
oks=0
ok() { echo "ok  $1"; oks=$((oks + 1)); }
expect() { if [ "$1" = "$2" ]; then ok "$3"; else echo "FAIL $3: got '$1' want '$2'"; exit 1; fi; }

T1=11111111-1111-1111-1111-111111111111; T2=22222222-2222-2222-2222-222222222222; T3=33333333-3333-3333-3333-333333333333
S3=53333333-3333-3333-3333-333333333333; ADMIN=aaaaaaaa-0000-4000-8000-000000000001
"${P[@]}" -f "$ROOT/supabase/tests/instant_vin_admin_controls/00_stub.sql" >/dev/null 2>&1 || { echo "FAIL the stand-ins need a database created for this run"; exit 1; }
# The scenarios start from 0093 as it ships: pull authorization off.
"${P[@]}" -c "update public.instant_vin_authorization set enabled = false;
  insert into public.tenants (id, name, slug) values ('$T1', 'Scenario One', 'scenario-one'), ('$T2', 'Scenario Two', 'scenario-two'), ('$T3', 'Scenario Three', 'scenario-three');
  insert into public.dealer_stores (id, tenant_id, display_name, status) values ('51111111-1111-1111-1111-111111111111', '$T1', 'T1 store', 'active'),
    ('5222222a-2222-2222-2222-222222222222', '$T2', 'T2 store A', 'active'), ('5222222b-2222-2222-2222-222222222222', '$T2', 'T2 store B', 'active'), ('$S3', '$T3', 'T3 store', 'active');
  insert into auth.users (id, email) values ('$ADMIN', 'platform.admin@example.com');
  insert into public.user_roles (user_id, role) values ('$ADMIN', 'admin');"
for f in instant_vin_decode_claims 20261223090100_instant_vin_admin_controls 20261223090200_instant_vin_settings_guard 20261223100000_instant_vin_followup; do
  apply "$f.sql"; apply "$f.sql"
done
scen=$("${P[@]}" -f "$HERE/instant_vin_decode_claims.scenarios.sql" 2>&1 | grep -E "ok  |FAIL|ERROR" || true); echo "$scen"
if echo "$scen" | grep -q -E "FAIL|ERROR"; then exit 1; fi
oks=$(echo "$scen" | grep -c "ok  ")
"${P[@]}" -c "truncate instant_vin_pull_approvals, instant_vin_claims, instant_vin_pulls; update instant_vin_authorization set daily_pull_cap=10; update instant_vin_tenant_authorization set daily_cap=50, monthly_cap=100, per_employee_daily_cap=0"
claim() { "${P[@]}" -c "select decision from instant_vin_claim_decode('$T1','$1','sister_app',null,null,'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',false)"; }
for i in $(seq 1 40); do claim 5N1DL1FS7TC000017 & done > "$OUT/same.out"; wait
same=$(grep -c '^authorized$' "$OUT/same.out"); echo "same VIN x40: $same authorized"; [ "$same" = 1 ]
for i in $(seq 1 40); do claim "$(printf '1FTFW1E5%09d' "$i")" & done > "$OUT/cap.out"; wait
cap=$(grep -c '^authorized$' "$OUT/cap.out"); echo "distinct VINs x40 under remaining cap 9: $cap authorized"; [ "$cap" = 9 ]
"${P[@]}" -c "truncate instant_vin_pull_approvals, instant_vin_claims, instant_vin_pulls; update instant_vin_authorization set daily_pull_cap=1000; update instant_vin_tenant_authorization set daily_cap=1000, monthly_cap=1000 where tenant_id='$T2'; update instant_vin_store_authorization set enabled=true, monthly_cap=3, daily_cap=0 where tenant_id='$T2'"
sclaim() { "${P[@]}" -c "select decision from instant_vin_claim_decode('$T2','$1','member',null,null,null,false,'$2')"; }
for i in $(seq 1 40); do if [ $((i % 2)) = 0 ]; then st=5222222a-2222-2222-2222-222222222222; else st=5222222b-2222-2222-2222-222222222222; fi; sclaim "$(printf '2HGFC2F5%09d' "$i")" "$st" & done > "$OUT/stores.out"; wait
stores=$(grep -c '^authorized$' "$OUT/stores.out"); echo "two stores x20 under 3 a month each: $stores authorized"; [ "$stores" = 6 ]

# ── The follow-up (20261223100000) on the ledger ────────────────────────────────────────
# The edge calls as service_role; a platform admin approves through the console function.
edge_all() { "${P[@]}" -c "set role service_role" -c "$1" 2>&1; }
edge() { edge_all "$1" | tail -1; }
approve() { "${P[@]}" -c "set request.jwt.claims = '{\"sub\":\"$ADMIN\"}'" -c "select public.instant_vin_admin_approve_pull('$T3', '$1', 30, '$2') ->> 'ok'" >/dev/null; }
"${P[@]}" -c "truncate instant_vin_pull_approvals, instant_vin_claims, instant_vin_pulls; update instant_vin_authorization set monthly_pull_cap=1000, per_tenant_monthly_cap=1000;
  insert into instant_vin_tenant_authorization (tenant_id, enabled, monthly_cap, daily_cap, approval_mode, updated_by) values ('$T3', true, 100, 100, 'approval_required', 'test');
  insert into instant_vin_store_authorization (store_id, tenant_id, enabled, updated_by) values ('$S3', '$T3', true, 'test');"
# A claim spends an approval; while a second approval for that VIN is being granted (held
# open for two seconds), the provider gate refuses the call and the edge settles not_sent.
settle_race() {
  local vin="$1" cid
  approve "$vin" "first approval"
  cid=$(edge "select claim_id from public.instant_vin_claim_decode('$T3', '$vin', 'member', null, null, null, false, '$S3')")
  "${P[@]}" -c "begin" -c "set local request.jwt.claims = '{\"sub\":\"$ADMIN\"}'" -c "select public.instant_vin_admin_approve_pull('$T3', '$vin', 30, 'second approval') ->> 'ok'" \
    -c "select pg_sleep(2)" -c "commit" >/dev/null 2>&1 &
  sleep 0.5
  edge_all "select public.instant_vin_settle_claim($cid, 'not_sent', null, null, null)" > "$OUT/settle.out" || true
  wait
  echo "$(tr '\n' ' ' < "$OUT/settle.out" | sed 's/ *$//')|$("${P[@]}" -c "select status from instant_vin_claims where id = $cid")|$("${P[@]}" -c "select count(*) from instant_vin_pull_approvals where vin = '$vin' and consumed_at is null and revoked_at is null")"
}
apply 20261223100000_instant_vin_followup.rollback.sql
expect "$(edge "select has_function_privilege('service_role', 'public.instant_vin_authorize_pull(uuid,text,text)', 'execute')")" "t" \
  "follow-up rolled back: service_role may still call the v1 gate (SEC2-03 reproduced)"
expect "$(edge "select decision from public.instant_vin_claim_decode('$T3', '3VWFE21C04M000031', 'member', null, null, null, false, '$S3')")|$(edge "select authorized from public.instant_vin_authorize_pull('$T3', '3VWFE21C04M000031', 'member')")" \
  "approval_required|t" "follow-up rolled back: v1 authorizes a pull the ledger holds for approval (SEC2-03 reproduced)"
before=$(settle_race 3VWFE21C04M000032)
case "$before" in
  *"instant_vin_pull_approvals_one_open"*"|pending|1") ok "follow-up rolled back: not_sent racing a new approval fails with 23505 and the claim stays pending (SQL2-02 reproduced)" ;;
  *) echo "FAIL follow-up rolled back: expected the 23505 on instant_vin_pull_approvals_one_open and a pending claim, got '$before'"; exit 1 ;;
esac
apply 20261223100000_instant_vin_followup.sql
expect "$(settle_race 3VWFE21C04M000033)" "t|not_sent|1" "follow-up applied: the same race settles the claim not_sent and leaves the newer approval open"
expect "$(edge "select authorized from public.instant_vin_authorize_pull('$T3', '3VWFE21C04M000034', 'member')")" \
  "ERROR:  permission denied for function instant_vin_authorize_pull" "follow-up applied: the v1 gate refuses service_role, so a fallback buys nothing"
expect "$("${P[@]}" -c "select count(*) from instant_vin_pulls where vin = '3VWFE21C04M000034'")|$("${P[@]}" -c "select md5(pg_get_functiondef('public.instant_vin_authorize_pull(uuid,text,text)'::regprocedure))")" \
  "0|d7839ed482951fcd89722658987b0368" "follow-up applied: nothing was recorded, and v1 itself is unchanged"
approve 3VWFE21C04M000035 "live path"
cid=$(edge "select claim_id from public.instant_vin_claim_decode('$T3', '3VWFE21C04M000035', 'member', null, null, null, false, '$S3')")
expect "$(edge "select public.instant_vin_settle_claim($cid, 'succeeded', 200, 900, null)")|$(edge "select status from instant_vin_claims where id = $cid")|$(edge "select (public.instant_vin_admin_summary(30) -> 'claims_by_status' ->> 'succeeded')::int >= 1")" \
  "t|succeeded|t" "follow-up applied: the edge still claims, settles, reads its claim and the summary as service_role"

# ── The full rollback in reverse, and everything again ──────────────────────────────────
claims_kept=$("${P[@]}" -c "select count(*) from instant_vin_claims")
for f in 20261223100000_instant_vin_followup 20261223090200_instant_vin_settings_guard 20261223090100_instant_vin_admin_controls instant_vin_decode_claims; do apply "$f.rollback.sql"; done
expect "$("${P[@]}" -c "select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'instant\\_vin\\_%' or p.proname like 'dealer\\_profiles\\_instant\\_vin\\_%')")|$("${P[@]}" -c "select md5(pg_get_functiondef('public.instant_vin_authorize_pull(uuid,text,text)'::regprocedure))")|$("${P[@]}" -c "select count(*) from instant_vin_claims")" \
  "instant_vin_authorize_pull|d7839ed482951fcd89722658987b0368|$claims_kept" "full rollback in reverse: only v1 is left, unchanged, and every claim is kept"
expect "$(edge "select authorized from public.instant_vin_authorize_pull('$T3', '3VWFE21C04M000036', 'member')")" "t" \
  "full rollback in reverse: the edge buys through v1 again, as before the ledger"
for f in instant_vin_decode_claims 20261223090100_instant_vin_admin_controls 20261223090200_instant_vin_settings_guard 20261223100000_instant_vin_followup; do apply "$f.sql"; done
approve 3VWFE21C04M000037 "after the re-apply"
expect "$(edge "select decision from public.instant_vin_claim_decode('$T3', '3VWFE21C04M000037', 'member', null, null, null, false, '$S3')")|$(edge "select has_function_privilege('service_role', 'public.instant_vin_authorize_pull(uuid,text,text)', 'execute')")" \
  "authorized|f" "re-applied on the data left behind: the ledger authorizes again and the v1 gate is closed to the edge again"
echo "== $oks ok"
