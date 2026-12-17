#!/usr/bin/env bash
# Installs every AutoSpy proposal the runtime boundary depends on, then the
# boundary itself, then runs the PostgreSQL-to-TypeScript fixtures so every
# entry point executes as its definer role (autospy_runtime or
# autospy_grant_admin) instead of the database owner. Scratch database only;
# TEST_DB is dropped and recreated.
set -euo pipefail
cd "$(dirname "$0")/.."
export TEST_DB="${TEST_DB:-autospy_test}"
case "$TEST_DB" in *prod*|postgres) echo "refusing database name $TEST_DB" >&2; exit 2;; esac
P="psql -X -v ON_ERROR_STOP=1 -q -d $TEST_DB"
python3 - <<'PY' || { echo "autospy_management_auth_uid.sql drifted from the lifecycle file" >&2; exit 1; }
s=open('supabase/proposed/autospy_management_auth_uid.sql').read(); l=open('supabase/proposed/autospy_management_grant_lifecycle.sql').read()
b=s[s.index('-- The signed-in user'):s.rindex('REVOKE ALL ON FUNCTION public.autospy_management_actor_candidate')]
raise SystemExit(0 if b in l and 'auth.uid()' not in l[l.index('FUNCTION public.autospy_management_actor_candidate'):] else 1)
PY
bash scripts/test-autospy-sql.sh >/tmp/autospy-boundary-base.log 2>&1 || { tail -20 /tmp/autospy-boundary-base.log >&2; exit 1; }
# Reproduce AL production's sandbox_exec: it logs in, bypasses RLS and gets
# SELECT and INSERT on every new public table, and already holds both on two
# applied AutoSpy tables. The proposals no longer name it (Lovable's migration
# tool refuses that), so the owner-run revoke file must close it.
$P -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN CREATE ROLE sandbox_exec LOGIN BYPASSRLS; END IF; END \$\$;
GRANT USAGE ON SCHEMA public TO sandbox_exec;
ALTER DEFAULT PRIVILEGES FOR ROLE $(psql -X -At -d $TEST_DB -c 'SELECT current_user') IN SCHEMA public GRANT SELECT, INSERT ON TABLES TO sandbox_exec;
ALTER DEFAULT PRIVILEGES FOR ROLE $(psql -X -At -d $TEST_DB -c 'SELECT current_user') IN SCHEMA public GRANT SELECT, USAGE ON SEQUENCES TO sandbox_exec;
DO \$\$ BEGIN IF to_regclass('public.autospy_competitor_tiers') IS NOT NULL THEN GRANT SELECT, INSERT ON public.autospy_competitor_tiers TO sandbox_exec; END IF; END \$\$;" >/dev/null
for f in supabase/tests/autospy_accountability/foundation.sql supabase/tests/autospy_accountability/ledger_foundation.sql \
  supabase/proposed/autospy_accountability_authority.sql supabase/proposed/autospy_oem_runtime_certification.sql \
  supabase/proposed/autospy_live_inventory_bridge.sql supabase/proposed/autospy_live_dashboard_lease.sql \
  supabase/proposed/autospy_v2_baseline_advance.sql supabase/proposed/autospy_v2_syndication_economics.sql supabase/proposed/autospy_own_price_receipt_admission.sql \
  supabase/proposed/autospy_management_grant_lifecycle.sql supabase/proposed/autospy_management_auth_uid.sql supabase/proposed/autospy_v2_nightly_control.sql \
  supabase/proposed/autospy_morning_reports_v2.sql \
  supabase/proposed/autospy_morning_inbox_v2.sql supabase/tests/autospy/existing_dealer_feed_stub.sql \
  supabase/proposed/autospy_existing_dealer_readiness_read.sql; do
  $P -f "$f" >/dev/null 2>&1 || { echo "install failed: $f" >&2; $P -f "$f" 2>&1 | grep -v NOTICE | tail -3 >&2; exit 1; }
done
$P -f supabase/tests/autospy_economics/fixture_owner_evidence.sql >/dev/null
$P -At -f supabase/proposed/autospy_runtime_preflight.sql | python3 -c 'import json,sys; c=json.load(sys.stdin)["checks"]; sys.exit(0 if not c["sandbox_exec_readable_autospy_relations"]["ok"] and not c["sandbox_exec_writable_autospy_tables"]["ok"] else 1)' \
  || { echo "preflight did not refuse sandbox_exec access before the owner-run revoke" >&2; exit 1; }
[ "$($P -At -f supabase/manual/autospy_sandbox_exec_revoke.sql | tail -1)" = "0|0" ] || { echo "owner-run sandbox_exec revoke left access" >&2; exit 1; }
echo "PASS owner-run revoke closes sandbox_exec on every AutoSpy relation and function"
$P -At -f supabase/proposed/autospy_runtime_preflight.sql | python3 -c 'import json,sys; sys.exit(0 if json.load(sys.stdin)["ok"] is True else 1)' || { echo "preflight failed before install" >&2; $P -At -f supabase/proposed/autospy_runtime_preflight.sql >&2; exit 1; }
for i in 1 2; do $P -f supabase/proposed/autospy_runtime_permission_boundary.sql >/tmp/autospy-boundary-install.log 2>&1 || { grep -v NOTICE /tmp/autospy-boundary-install.log >&2; exit 1; }; done
$P -f supabase/tests/autospy/runtime_permission_boundary.sql 2>&1 | sed -n 's/^psql:.*NOTICE:  //p; s/^NOTICE:  //p; /ERROR/p'
export AUTOSPY_RUNTIME_BOUNDARY=installed
D="deno run --allow-run=psql --allow-env=TEST_DB,PGHOST,PGPORT,PGUSER,AUTOSPY_RUNTIME_BOUNDARY"
# Every fixture below executes the entry points as their definer roles. The
# Chevrolet fixture provisions, revokes, regrants and lets expire its employee
# grant through the owner's lifecycle commands, and proves a direct grant write
# and a foreign-store grant are refused; it and the baseline fixture also run
# unchanged in the base chain (autospy-live-chevrolet-dashboard-candidate.yml).
$P -f supabase/tests/autospy_morning/fixture_setup.sql >/dev/null
$D supabase/tests/autospy_morning/adapter_fixture.ts | tail -1
$P -f supabase/tests/autospy_inbox/fixture_setup.sql >/dev/null
$D supabase/tests/autospy_inbox/adapter_fixture.ts | tail -1
$D supabase/tests/autospy/oem_runtime_infiniti_fixture.ts | tail -1
$D supabase/tests/autospy/existing_dealer_readiness_fixture.ts | tail -1
$D supabase/tests/autospy/combined_live_chevrolet_fixture.ts | tail -1
$D supabase/tests/autospy/pending_baseline_fixture.ts | tail -1
echo "PASS fixtures under the AutoSpy runtime permission boundary"
$P -f supabase/proposed/autospy_runtime_permission_boundary.rollback.sql 2>&1 | grep -v NOTICE || true
$P -f supabase/proposed/autospy_runtime_permission_boundary.rollback.sql 2>&1 | grep -v NOTICE || true
test "$($P -Atc "SELECT count(*) FROM pg_roles WHERE rolname IN ('autospy_runtime','autospy_grant_admin')")" = 0
test "$($P -Atc "SELECT has_function_privilege('service_role','public.autospy_existing_dealer_readiness_read_candidate(uuid,uuid,uuid,text)','EXECUTE')")" = f
$P -At -f supabase/proposed/autospy_runtime_preflight.sql | python3 -c 'import json,sys; d=json.load(sys.stdin); bad=[k for k,v in d["checks"].items() if not v["ok"]]; print("preflight after rollback ok" if d["ok"] else bad); sys.exit(0 if d["ok"] else 1)'
echo "PASS rollback twice returns every entry point to owner-only"
# Reinstall after rollback: the boundary must install cleanly again and the
# shape readback must pass, so a stop-and-recover cycle is repeatable.
$P -f supabase/proposed/autospy_runtime_permission_boundary.sql >/tmp/autospy-boundary-reinstall.log 2>&1 || { grep -v NOTICE /tmp/autospy-boundary-reinstall.log >&2; exit 1; }
$P -f supabase/tests/autospy/runtime_permission_boundary.sql 2>&1 | grep -E "ERROR|FAILED" && exit 1
test "$($P -Atc "SELECT has_function_privilege('service_role','public.autospy_existing_dealer_readiness_read_candidate(uuid,uuid,uuid,text)','EXECUTE')")" = t
echo "PASS boundary reinstalls after rollback"
