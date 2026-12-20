#!/usr/bin/env bash
# Concurrency proof for autospy_competitor_reserve over the real MarketCheck
# account coordinator (drizzle 0007 provider_reserve). Needs a local server:
# PGHOST/PGPORT/PGUSER as for psql. The database named by TEST_DB is dropped
# and recreated; never point this at a real project.
#  1. 12 sessions race for an AutoSpy allowance of 3: exactly 3 reserve.
#  2. 2 overlapping sessions race for the last AutoSpy slot: exactly 1 reserves.
#  3. The account's protected reserve still holds inventory capacity: with
#     the AutoSpy allowance unused, AutoSpy (priority 4) cannot dip into it,
#     while priority 1 inventory work can.
#  4. Only a store with live AutoSpy access and an active watchlist may reserve;
#     a sister store of the same tenant may not; no allowance means no call.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-autospy_reserve_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" >/dev/null
$P -d "$DB" -f supabase/tests/inventory_network/00_supabase_stub.sql >/dev/null
for m in 0004_filescom_inventory_connector 0006_multistore_inventory_network 0007_marketcheck_pilot_coordinator; do
  $P -d "$DB" -f "drizzle/migrations/$m.sql" >/dev/null
done
for f in supabase/migrations/*_autospy_*.sql; do $P -d "$DB" -f "$f" >/dev/null 2>&1; done
# With RESERVE_FLOOR=1 the same races run over the proposed cost-floor wrapper.
if [ "${RESERVE_FLOOR:-0}" = 1 ]; then $P -d "$DB" -f supabase/proposed/marketcheck_reserve_contract_floor.sql >/dev/null; echo "ok  proposed provider_reserve cost floor installed"; fi
Q="psql -v ON_ERROR_STOP=1 -qtA -d $DB"
T=e0000000-0000-4000-8000-000000000001
G=e0000000-0000-4000-8000-0000000000a1
HOME_STORE=e1000000-0000-4000-8000-000000000001
SISTER=e1000000-0000-4000-8000-000000000002
$Q -c "INSERT INTO tenants (id, name) VALUES ('$T', 'Harte Auto Group');
       INSERT INTO dealer_groups (id, tenant_id, name) VALUES ('$G', '$T', 'Harte Auto Group');
       INSERT INTO dealer_stores (id, group_id, tenant_id, display_name, status) VALUES
         ('$HOME_STORE', '$G', '$T', 'Harte INFINITI Hartford', 'active'),
         ('$SISTER', '$G', '$T', 'George Harte INFINITI', 'active');
       INSERT INTO autospy_entitlements (tenant_id, rooftop_id, oem, plan, status, paid_through, source)
         VALUES ('$T', '$HOME_STORE', 'INFINITI', 'autospy', 'active', now() + interval '90 days', 'operator_pilot');
       INSERT INTO autospy_watchlists (tenant_id, rooftop_id, oem, status) VALUES ('$T', '$HOME_STORE', 'INFINITI', 'active');
       UPDATE provider_accounts SET monthly_call_quota = 100, protected_reserve = 10, priority_floors = '{}', monthly_usd_cap = NULL,
         rate_limit_per_minute = 1000, provider_reported_used = NULL, provider_reported_remaining = NULL WHERE account_ref = 'marketcheck_primary';" >/dev/null
reserve() { # limit store dedupe
  $Q -c "SELECT pg_sleep(random() * 0.05); SELECT autospy_competitor_reserve($1, '$2', 'active_search', 'race', '$3', NULL, NULL, '{}')->>'reserved'" | tail -1
}
fail() { echo "FAILED: $1"; exit 1; }

OUT="$(mktemp -d)"
for i in $(seq 1 12); do ( reserve 3 "$HOME_STORE" "race-$i" > "$OUT/$i" ) & done
wait
WON=$(cat "$OUT"/* | grep -c '^true$' || true)
LIVE=$($Q -c "SELECT count(*) FROM provider_requests WHERE caller = 'autospy-collect' AND status = 'reserved'")
echo "allowance 3, 12 sessions: reserved=$WON recorded=$LIVE"
[ "$WON" = 3 ] && [ "$LIVE" = 3 ] || fail "AutoSpy allowance overrun under concurrency"
echo "ok  12 concurrent AutoSpy calls reserve exactly the allowance of 3"

# Last slot, forced overlap: the first session reserves and holds its
# transaction open for a second; the second starts inside that window. Without
# the account lock the second would count before the first commits and both
# would win.
( $Q -c "BEGIN; SELECT autospy_competitor_reserve(4, '$HOME_STORE', 'active_search', 'race', 'last-1', NULL, NULL, '{}')->>'reserved'; SELECT pg_sleep(1); COMMIT;" | grep -E '^(true|false)$' > "$OUT/last-1" ) &
sleep 0.3
( reserve 4 "$HOME_STORE" "last-2" > "$OUT/last-2" ) &
wait
WON=$(cat "$OUT"/last-* | grep -c '^true$' || true)
[ "$WON" = 1 ] || fail "two sessions both took the last AutoSpy slot ($WON)"
echo "ok  two concurrent requests for the last AutoSpy slot: exactly one reserves"
[ "$($Q -c "SELECT autospy_competitor_reserve(4, '$HOME_STORE', 'active_search', 'race', 'after-limit', NULL, NULL, '{}')->>'reason'")" = autospy_monthly_limit ] \
  || fail "spent allowance not refused"
echo "ok  a spent AutoSpy allowance refuses with autospy_monthly_limit"

# Account: 100 quota, 10 protected, 4 used by AutoSpy. Fill the account with
# inventory work to the edge of the protected reserve, then AutoSpy must stop
# there even with allowance left, and priority 1 inventory work still passes.
$Q -c "SELECT count(*) FROM (SELECT provider_reserve('marketcheck_primary', 'active_search', 'inventory', 'fill', 4, NULL, NULL, NULL, 'fill-' || g, NULL, false, NULL, 300, '{}') FROM generate_series(1, 86) g) x" >/dev/null
[ "$($Q -c "SELECT autospy_competitor_reserve(50, '$HOME_STORE', 'active_search', 'race', 'into-reserve', NULL, NULL, '{}')->>'reason'")" = protected_reserve ] \
  || fail "AutoSpy reached into the protected reserve"
echo "ok  AutoSpy with allowance left still cannot use the protected reserve"
[ "$($Q -c "SELECT provider_reserve('marketcheck_primary', 'active_search', 'inventory', 'essential', 1, NULL, NULL, NULL, 'essential-1', NULL, false, NULL, 300, '{}')->>'reserved'")" = true ] \
  || fail "protected inventory capacity not available to priority 1"
echo "ok  priority 1 inventory work still reserves from the protected capacity"

[ "$($Q -c "SELECT autospy_competitor_reserve(50, '$SISTER', 'active_search', 'race', 'sister', NULL, NULL, '{}')->>'reason'")" = autospy_store_not_entitled ] \
  || fail "sister store reserved"
echo "ok  a sister store without AutoSpy access cannot reserve"
[ "$($Q -c "SELECT autospy_competitor_reserve(0, '$HOME_STORE', 'active_search', 'race', 'zero', NULL, NULL, '{}')->>'reason'")" = autospy_not_budgeted ] \
  || fail "zero allowance reserved"
echo "ok  no AutoSpy allowance means no call"
$Q -c "UPDATE autospy_entitlements SET status = 'revoked' WHERE rooftop_id = '$HOME_STORE'" >/dev/null
[ "$($Q -c "SELECT autospy_competitor_reserve(50, '$HOME_STORE', 'active_search', 'race', 'revoked', NULL, NULL, '{}')->>'reason'")" = autospy_store_not_entitled ] \
  || fail "revoked store reserved"
echo "ok  revoked access stops reservations at once"
rm -rf "$OUT"
echo "AUTOSPY COMPETITOR RESERVE TEST PASSED"
