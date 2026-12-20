#!/usr/bin/env bash
# Applies the Command Center migration (twice) to a scratch Postgres database
# and runs its behaviour tests. The database named by TEST_DB is dropped and
# recreated; never point this at a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-command_center_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t"
M=supabase/migrations/20261207010000_command_center.sql
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" 2>/dev/null
$P -d "$DB" -f supabase/tests/command_center/00_stub.sql
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M"
$P -d "$DB" -f supabase/tests/command_center/10_behaviour.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
M2=supabase/migrations/20261207030000_command_center_price_approval.sql
$P -d "$DB" -c "CREATE TABLE public.deal_price_reconciliation_approvals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, reconciliation_id uuid UNIQUE, addendum_id uuid, vin text, approved_by uuid, approver_role text, reason text, created_at timestamptz DEFAULT clock_timestamp())"
$P -d "$DB" -c "CREATE FUNCTION public.fi_reconciliation_blocking(p_addendum_id uuid) RETURNS boolean LANGUAGE sql STABLE AS \$\$ SELECT coalesce((SELECT r.blocks_finalization AND NOT EXISTS (SELECT 1 FROM public.deal_price_reconciliation_approvals ap WHERE ap.reconciliation_id = r.id) FROM public.deal_price_reconciliations r WHERE r.addendum_id = p_addendum_id ORDER BY r.created_at DESC, r.id DESC LIMIT 1), false) \$\$"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M2"
PGOPTIONS='-c client_min_messages=warning' $P -d "$DB" -f "$M2"
$P -d "$DB" -f supabase/tests/command_center/20_approval.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
