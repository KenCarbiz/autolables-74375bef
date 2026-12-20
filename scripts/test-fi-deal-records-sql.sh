#!/usr/bin/env bash
# Applies the deal-consent, evidence-integrity, F&I reconciliation and gate
# migrations, then the E6 deal-records migration twice, to a scratch Postgres
# database and runs its behaviour tests. TEST_DB is dropped and recreated;
# never point this at a real project. MIGRATION overrides the E6 file (used to
# prove the tests fail on a planted defect).
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-fi_deal_records_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t"
Q="env PGOPTIONS=-c\ client_min_messages=warning $P"
M="${MIGRATION:-supabase/migrations/20261207090000_fi_deal_records.sql}"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" 2>/dev/null
$P -d "$DB" -f supabase/tests/fi_deal_records/00_stub.sql
for f in 20261206220000_deal_versions_item_consent 20261206230000_evidence_integrity \
         20261207000000_fi_price_reconciliation 20261207020000_fi_price_gate; do
  PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "supabase/migrations/$f.sql"
done
G="${GUARD_MIGRATION:-supabase/migrations/20261207100000_cobuyer_signing_guard.sql}"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$G"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$G"
# Main's execution guard (drizzle 0033) and the fix that keeps paper signing
# working under it; SIGNING_FIX=/dev/null plants its absence.
F="${SIGNING_FIX:-supabase/migrations/20261208120000_signing_paths_under_execution_guard.sql}"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f supabase/tests/execution_guard/00_main_guard.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$F"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$F"
$P -d "$DB" -f supabase/tests/fi_deal_records/10_behaviour.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
