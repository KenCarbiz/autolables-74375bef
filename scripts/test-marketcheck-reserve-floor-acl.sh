#!/usr/bin/env bash
# Hosted-shaped effective-ACL proof for supabase/proposed/marketcheck_reserve_contract_floor.sql.
# A NOSUPERUSER installer owns the coordinator (as Lovable's migration role
# does), its default privileges grant EXECUTE on new functions to anon,
# authenticated, service_role and sandbox_exec (Supabase plus Lovable), and the
# original provider_reserve carries preserved grants to PUBLIC, anon and
# sandbox_exec. After install no role but service_role may call the wrapper and
# none may call the core; the floor holds for service_role; the AutoSpy
# consumer still reserves; rollback restores service_role-only and reapplies.
# Scratch only: TEST_DB is dropped and recreated.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-marketcheck_floor_acl_test}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -X -v ON_ERROR_STOP=1 -q"
I="env PGOPTIONS=-crole=floor_installer psql -X -v ON_ERROR_STOP=1 -q -d $DB"
Q="psql -X -v ON_ERROR_STOP=1 -qtA -d $DB"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" >/dev/null
$P -d postgres -c "DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='floor_installer') THEN CREATE ROLE floor_installer NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN CREATE ROLE sandbox_exec NOLOGIN NOSUPERUSER; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='floor_outsider') THEN CREATE ROLE floor_outsider NOLOGIN NOSUPERUSER; END IF;
END \$\$;" >/dev/null
$P -d "$DB" -f supabase/tests/inventory_network/00_supabase_stub.sql >/dev/null
# As on the hosted project, the migration role owns the public schema objects.
$P -d "$DB" -c "DO \$\$ DECLARE r record; BEGIN
  FOR r IN SELECT c.oid::regclass AS o FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','S') LOOP
    EXECUTE format('ALTER TABLE %s OWNER TO floor_installer', r.o); END LOOP;
  FOR r IN SELECT p.oid::regprocedure AS o FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO floor_installer', r.o); END LOOP;
END \$\$;" >/dev/null
$P -d "$DB" -c "GRANT CREATE, USAGE ON SCHEMA public TO floor_installer; GRANT USAGE ON SCHEMA auth TO floor_installer, sandbox_exec, floor_outsider;
  GRANT USAGE ON SCHEMA public TO sandbox_exec, floor_outsider; GRANT floor_installer TO CURRENT_USER;
  GRANT SELECT, REFERENCES ON ALL TABLES IN SCHEMA auth TO floor_installer; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO floor_installer;
  ALTER DEFAULT PRIVILEGES FOR ROLE floor_installer IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role, sandbox_exec;
  ALTER DEFAULT PRIVILEGES FOR ROLE floor_installer IN SCHEMA public GRANT SELECT, INSERT ON TABLES TO sandbox_exec;
  ALTER DEFAULT PRIVILEGES FOR ROLE floor_installer IN SCHEMA public GRANT ALL ON TABLES TO service_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE floor_installer IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;" >/dev/null
for m in drizzle/migrations/0004_filescom_inventory_connector.sql drizzle/migrations/0006_multistore_inventory_network.sql drizzle/migrations/0007_marketcheck_pilot_coordinator.sql; do
  $I -f "$m" >/dev/null 2>/tmp/floor-acl-install.log || { tail -5 /tmp/floor-acl-install.log >&2; exit 1; }
done
for f in supabase/migrations/*_autospy_*.sql; do $I -f "$f" >/dev/null 2>&1 || true; done
SIG="public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb)"
CORE="public.provider_reserve_core(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb)"
[ "$($Q -c "SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='$SIG'::regprocedure")" = floor_installer ] || { echo "FAILED: installer does not own the coordinator" >&2; exit 1; }
$P -d "$DB" -c "GRANT EXECUTE ON FUNCTION $SIG TO PUBLIC, anon, sandbox_exec;" >/dev/null
echo "ok  hosted shape: NOSUPERUSER owner, default EXECUTE to anon/authenticated/service_role/sandbox_exec, preserved PUBLIC/anon/sandbox_exec grants"
BODY_BEFORE=$($Q -c "SELECT md5(prosrc) FROM pg_proc WHERE oid='$SIG'::regprocedure")
$I -f supabase/proposed/marketcheck_reserve_contract_floor.sql >/dev/null
$I -f supabase/proposed/marketcheck_reserve_contract_floor.sql >/dev/null
echo "ok  non-superuser installer applies the proposal twice"
[ "$($Q -c "SELECT md5(prosrc) FROM pg_proc WHERE oid='$CORE'::regprocedure")" = "$BODY_BEFORE" ] || { echo "FAILED: core body changed" >&2; exit 1; }
echo "ok  coordinator body preserved unchanged as provider_reserve_core"
check() { [ "$($Q -c "$1")" = "$2" ] || { echo "FAILED: $3 (got $($Q -c "$1"))" >&2; exit 1; }; echo "ok  $3"; }
ROLES="ARRAY['anon','authenticated','service_role','sandbox_exec','floor_outsider']"
check "SELECT string_agg(r, ',' ORDER BY r) FROM unnest($ROLES) r WHERE has_function_privilege(r, '$CORE', 'EXECUTE')" "" \
  "no PUBLIC, anon, authenticated, service_role or sandbox_exec path to the unfloored core"
check "SELECT string_agg(r, ',' ORDER BY r) FROM unnest($ROLES) r WHERE has_function_privilege(r, '$SIG', 'EXECUTE')" "service_role" \
  "only service_role may call the floored wrapper"
check "SELECT count(*) FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid='$CORE'::regprocedure AND a.grantee<>p.proowner" "0" \
  "the core keeps no non-owner grant"
check "SELECT prosecdef AND proconfig=ARRAY['search_path=\"\"'] FROM pg_proc WHERE oid='$SIG'::regprocedure" "t" \
  "the wrapper is SECURITY DEFINER with an empty search_path"
check "SELECT prosecdef AND proconfig=ARRAY['search_path=public'] FROM pg_proc WHERE oid='$CORE'::regprocedure" "t" \
  "the core keeps its 0007 definer search_path"
TEN=3f0f97f5-4151-4e32-88ef-e2d6fc5a3142
$P -d "$DB" -c "UPDATE provider_accounts SET monthly_usd_cap=NULL, rate_limit_per_minute=1000, priority_floors='{}' WHERE account_ref='marketcheck_primary';" >/dev/null
CALL="SELECT %s('marketcheck_primary','neovin','marketcheck-specs','acl',1,NULL,NULL,NULL,'acl-'||gen_random_uuid(),0.0001,false,NULL,300,'{}'::jsonb)"
OUT=$(env PGOPTIONS=-crole=service_role psql -X -qtA -d "$DB" -c "$(printf "$CALL" public.provider_reserve)")
check "SELECT estimated_cost_usd FROM provider_requests WHERE id='$(echo "$OUT" | python3 -c 'import json,sys; print(json.load(sys.stdin)["request_id"])')'" \
  "$($Q -c "SELECT rate_usd FROM provider_product_catalog WHERE account_ref='marketcheck_primary' AND product_key='neovin'")" \
  "service_role through the wrapper reserves the catalog rate despite a \$0.0001 estimate"
for r in service_role sandbox_exec anon authenticated floor_outsider; do
  if env PGOPTIONS=-crole=$r psql -X -qtA -d "$DB" -c "$(printf "$CALL" public.provider_reserve_core)" >/dev/null 2>&1; then echo "FAILED: $r executed the core" >&2; exit 1; fi
done
echo "ok  direct core EXECUTE is refused for service_role, sandbox_exec, anon, authenticated and PUBLIC"
for r in sandbox_exec anon authenticated floor_outsider; do
  if env PGOPTIONS=-crole=$r psql -X -qtA -d "$DB" -c "$(printf "$CALL" public.provider_reserve)" >/dev/null 2>&1; then echo "FAILED: $r executed the wrapper" >&2; exit 1; fi
done
echo "ok  wrapper EXECUTE is refused for sandbox_exec, anon, authenticated and PUBLIC"
if [ -n "$($Q -c "SELECT to_regprocedure('public.autospy_competitor_reserve(integer,uuid,text,text,text,numeric,bigint,jsonb)')")" ]; then
  W=$($Q -c "SELECT pg_get_functiondef('public.autospy_competitor_reserve(integer,uuid,text,text,text,numeric,bigint,jsonb)'::regprocedure) LIKE '%public.provider_reserve(%'")
  check "SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='public.autospy_competitor_reserve(integer,uuid,text,text,text,numeric,bigint,jsonb)'::regprocedure" "floor_installer" \
    "the AutoSpy consumer is owned by the installer and reaches the wrapper as its definer"
  [ "$W" = t ] || { echo "FAILED: consumer does not call the wrapper" >&2; exit 1; }
fi
$P -d "$DB" -f supabase/manual/marketcheck_reserve_acl_readback.sql >/dev/null
echo "ok  owner-run readback runs"
$I -f supabase/proposed/marketcheck_reserve_contract_floor.rollback.sql >/dev/null
check "SELECT to_regprocedure('$CORE') IS NULL" "t" "rollback removes the core name"
check "SELECT string_agg(r, ',' ORDER BY r) FROM unnest($ROLES) r WHERE has_function_privilege(r, '$SIG', 'EXECUTE')" "service_role" \
  "rollback restores the 0007 grant (service_role only), dropping preserved extras"
check "SELECT md5(prosrc) FROM pg_proc WHERE oid='$SIG'::regprocedure" "$BODY_BEFORE" "rollback restores the original coordinator body"
$I -f supabase/proposed/marketcheck_reserve_contract_floor.rollback.sql >/dev/null
$I -f supabase/proposed/marketcheck_reserve_contract_floor.sql >/dev/null
check "SELECT string_agg(r, ',' ORDER BY r) FROM unnest($ROLES) r WHERE has_function_privilege(r, '$CORE', 'EXECUTE')" "" "rollback is idempotent and the proposal reapplies closed"
echo "MARKETCHECK RESERVE FLOOR ACL TESTS PASSED"
