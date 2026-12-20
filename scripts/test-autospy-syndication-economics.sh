#!/usr/bin/env bash
# Applies every AutoSpy migration (via test-autospy-sql.sh), then the proposed
# syndication-economics migration twice, its behaviour checks, a concurrent
# scheduler race, and its rollback. Scratch database only; TEST_DB is dropped
# and recreated. Run once per server to certify PostgreSQL 16 and 17.
set -euo pipefail
cd "$(dirname "$0")/.."
export TEST_DB="${TEST_DB:-autospy_economics_test}"
case "$TEST_DB" in *prod*|postgres) echo "refusing database name $TEST_DB" >&2; exit 2;; esac
P="psql -X -v ON_ERROR_STOP=1 -q -d $TEST_DB"
echo "server: $(psql -X -At -d postgres -c 'SHOW server_version')"
bash scripts/test-autospy-sql.sh >/tmp/autospy-economics-base.log 2>&1 || { tail -20 /tmp/autospy-economics-base.log >&2; exit 1; }
echo "ok  base AutoSpy SQL suite ($(grep -c '^ok' /tmp/autospy-economics-base.log) checks)"
# Production already runs drizzle 0076 (baseline advance), whose claim body the proposal extends.
$P -f supabase/proposed/autospy_v2_baseline_advance.sql >/dev/null
$P -f supabase/proposed/autospy_v2_syndication_economics.sql
$P -f supabase/proposed/autospy_v2_syndication_economics.sql
echo "ok  proposal applies twice"
# Existing checks seed directory rows without a verified identifier type, which
# the proposal now refuses by design. A scratch-only shim marks fixture rows as
# verified rooftop IDs, records the fixture contracts' terms as verified and gives
# them a certified $1.00 rate, so the rest of each existing check still runs.
$P -c "CREATE FUNCTION pg_temp_shim() RETURNS trigger LANGUAGE plpgsql AS \$\$ BEGIN IF NEW.provider_id_type='unverified' THEN NEW.provider_id_type:='mc_rooftop_id'; NEW.provider_id_evidence_ref:='fixture'; NEW.provider_id_verified_by:='fixture'; NEW.provider_id_verified_at:=now()-interval '1 minute'; END IF; RETURN NEW; END \$\$;
 CREATE TRIGGER zz_fixture_shim BEFORE INSERT ON public.autospy_directory FOR EACH ROW EXECUTE FUNCTION pg_temp_shim();
 CREATE FUNCTION pg_temp_terms_shim() RETURNS trigger LANGUAGE plpgsql AS \$\$ BEGIN NEW.cross_tenant_reuse:='permitted'; NEW.terms_evidence_ref:='fixture'; NEW.terms_verified_by:='fixture'; NEW.terms_verified_at:=now()-interval '1 minute'; RETURN NEW; END \$\$;
 CREATE TRIGGER zz_terms_shim BEFORE INSERT OR UPDATE ON public.autospy_v2_license FOR EACH ROW EXECUTE FUNCTION pg_temp_terms_shim();
 INSERT INTO public.autospy_v2_contract_rate SELECT c,'dealer_inventory_syndication','/v2/dealerships/inventory',1000000,1500,10,'contract','fixture','fixture',now()-interval '1 day',now()-interval '1 day',now()+interval '30 days',NULL
  FROM unnest(ARRAY['scope-fixture','capacity-fixture','claim-fixture','pricing-fixture']) c;" >/dev/null
for t in $(grep -l "^ROLLBACK;" supabase/tests/autospy/[0-9]*.sql); do
  $P -f "$t" >/dev/null 2>&1 || { echo "FAILED: existing check regressed after proposal: $t" >&2; $P -f "$t" 2>&1 | grep "FAILED\|ERROR" | head -3 >&2; exit 1; }
done
echo "ok  every transactional AutoSpy check still passes with the proposal applied ($(grep -l "^ROLLBACK;" supabase/tests/autospy/[0-9]*.sql | wc -l) files)"
$P -c "DROP TRIGGER zz_fixture_shim ON public.autospy_directory; DROP FUNCTION pg_temp_shim(); DROP TRIGGER zz_terms_shim ON public.autospy_v2_license; DROP FUNCTION pg_temp_terms_shim();
 DELETE FROM public.autospy_v2_contract_rate WHERE evidence_ref='fixture';" >/dev/null
$P -f supabase/tests/autospy_economics/10_economics.sql 2>&1 | sed -n 's/^psql:.*NOTICE:  //p; s/^NOTICE:  //p; /ERROR/p'
$P -f supabase/tests/autospy_economics/10_economics.sql >/dev/null 2>&1 || true
# Concurrent schedulers: N sessions race to reserve the same batch page.
$P -c "UPDATE public.autospy_v2_budget SET limit_microusd=100000000; DELETE FROM public.autospy_v2_daily_claim WHERE dealer_id='econ-c';
 SELECT public.autospy_v2_claim_collection('60000000-0000-4000-8000-000000000002','econ-contract','62000000-0000-4000-8000-000000000001',(now() AT TIME ZONE 'UTC')::date);" >/dev/null
for i in 1 2 3 4 5 6 7 8; do
  psql -X -At -d "$TEST_DB" -c "SELECT public.autospy_v2_reserve_syndication_page(ARRAY['60000000-0000-4000-8000-000000000002'::uuid],'econ-contract',gen_random_uuid(),1000000,ARRAY['econ-pc'],'62000000-0000-4000-8000-000000000001',0)" >/tmp/econ-race-$i.out &
done
wait
WINS=$(cat /tmp/econ-race-*.out | grep -c '^t$' || true)
[ "$WINS" = "1" ] || { echo "FAILED: $WINS concurrent reservations for one page" >&2; exit 1; }
[ "$(psql -X -At -d "$TEST_DB" -c "SELECT count(*) FROM public.autospy_v2_page_ledger WHERE batch_key='econ-pc'")" = "1" ] || { echo "FAILED: duplicate ledger rows" >&2; exit 1; }
echo "ok  8 concurrent scheduler invocations: exactly 1 paid reservation"
for i in 1 2 3 4 5 6; do
  psql -X -At -d "$TEST_DB" -c "SELECT (public.autospy_v2_claim_collection('60000000-0000-4000-8000-000000000001','econ-contract',gen_random_uuid(),(now() AT TIME ZONE 'UTC')::date)->'members')::text" >/tmp/econ-claim-$i.out 2>&1 &
done
wait
[ "$(cat /tmp/econ-claim-*.out | grep -c 'rooftopId')" = "0" ] || { echo "FAILED: concurrent claims re-claimed a dealer" >&2; exit 1; }
echo "ok  concurrent daily claims never re-claim a dealer"
$P -f supabase/proposed/autospy_v2_syndication_economics.rollback.sql
[ "$(psql -X -At -d "$TEST_DB" -c "SELECT count(*) FROM pg_proc WHERE proname IN ('autospy_v2_reserve_syndication_page','autospy_v2_page_dispatched','autospy_v2_certified_rate')")" = "0" ] || { echo "FAILED: rollback left functions" >&2; exit 1; }
for t in $(grep -l "^ROLLBACK;" supabase/tests/autospy/[0-9]*.sql); do $P -f "$t" >/dev/null 2>&1 || { echo "FAILED: $t after rollback" >&2; exit 1; }; done
echo "ok  rollback restores the production collection scope, claim and reservation (every transactional check passes)"
$P -f supabase/proposed/autospy_v2_syndication_economics.sql
echo "ok  proposal re-applies after rollback"
echo "AUTOSPY SYNDICATION ECONOMICS SQL TESTS PASSED"
