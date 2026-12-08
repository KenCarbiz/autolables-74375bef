#!/usr/bin/env bash
# Applies the deal-version / item-consent migration, the signing evidence
# checks, main's execution guard and the signing-path fix (each twice) to a scratch
# Postgres database and runs its behaviour tests. The database named by
# TEST_DB is dropped and recreated; never point this at a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-deal_consent_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t"
M=supabase/migrations/20261206220000_deal_versions_item_consent.sql
E=supabase/migrations/20261207110000_signing_evidence_checks.sql
# F keeps both signing paths working under main's execution guard (drizzle
# 0033); SIGNING_FIX=/dev/null plants its absence.
F="${SIGNING_FIX:-supabase/migrations/20261208120000_signing_paths_under_execution_guard.sql}"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" 2>/dev/null
$P -d "$DB" -f supabase/tests/deal_consent/00_stub.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$E"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$E"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f supabase/tests/execution_guard/00_main_guard.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$F"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$F"
$P -d "$DB" -f supabase/tests/deal_consent/10_behaviour.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
$P -d "$DB" -f supabase/tests/deal_consent/20_evidence.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
$P -d "$DB" -f supabase/tests/deal_consent/30_execution_guard.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
