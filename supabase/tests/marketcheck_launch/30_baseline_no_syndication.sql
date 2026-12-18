-- The baseline migration (supabase/proposed/20261217043000): with the switch OFF, existing MarketCheck services run under
-- their existing budgets, syndication stays refused, the emergency stop
-- refuses everything, and an active plan returns control to the launch gate.
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.expect(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', label; END IF; RAISE NOTICE 'ok  %', label; END $$;
CREATE OR REPLACE FUNCTION pg_temp.raises(sql text, expected text, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE sql; EXCEPTION WHEN OTHERS THEN
    IF expected IS NOT NULL AND position(expected IN SQLERRM) = 0 THEN RAISE EXCEPTION 'FAILED: % (raised %, expected %)', label, SQLERRM, expected; END IF;
    RAISE NOTICE 'ok  % (%)', label, SQLERRM; RETURN; END;
  RAISE EXCEPTION 'FAILED: % (did not raise)', label;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.v2(p_caller text, p_billing text, p_catalog text) RETURNS record LANGUAGE sql AS $$
  SELECT admitted, reason FROM provider_call_admit_v2('marketcheck', p_billing, p_caller, 'launch-2026-11-02', false,
    '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', '5N1AL1FWXTC358105', 0.08, NULL, p_catalog)
$$;
CREATE OR REPLACE FUNCTION pg_temp.v2_reason(p_caller text, p_billing text, p_catalog text) RETURNS text LANGUAGE sql AS $$
  SELECT reason FROM provider_call_admit_v2('marketcheck', p_billing, p_caller, 'launch-2026-11-02', false,
    '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', '5N1AL1FWXTC358105', 0.08, NULL, p_catalog)
$$;
CREATE OR REPLACE FUNCTION pg_temp.v2_admitted(p_caller text, p_billing text, p_catalog text) RETURNS boolean LANGUAGE sql AS $$
  SELECT admitted FROM provider_call_admit_v2('marketcheck', p_billing, p_caller, 'launch-2026-11-02', false,
    '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', '5N1AL1FWXTC358105', 0.08, NULL, p_catalog)
$$;
CREATE OR REPLACE FUNCTION pg_temp.v1_reason(p_caller text, p_product text) RETURNS text LANGUAGE sql AS $$
  SELECT reason FROM provider_call_admit('marketcheck', p_product, p_caller, false, '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', NULL, 0.08)
$$;
CREATE OR REPLACE FUNCTION pg_temp.v1_admitted(p_caller text, p_product text) RETURNS boolean LANGUAGE sql AS $$
  SELECT admitted FROM provider_call_admit('marketcheck', p_product, p_caller, false, '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', NULL, 0.08)
$$;
CREATE OR REPLACE FUNCTION pg_temp.reserve(p_product text, p_caller text DEFAULT 'marketcheck-specs') RETURNS jsonb LANGUAGE sql AS $$
  SELECT provider_reserve('marketcheck_primary', p_product, p_caller, 'unit', 1, '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', NULL, '5N1AL1FWXTC358105',
    'k-' || gen_random_uuid(), NULL, false, NULL, 300, '{}'::jsonb)
$$;

\i supabase/proposed/20261217043000_marketcheck_baseline_no_syndication.sql
\i supabase/proposed/20261217043000_marketcheck_baseline_no_syndication.sql
SELECT pg_temp.expect(true, 'the baseline migration applies twice');

UPDATE marketcheck_launch_control SET state = 'not_ready', emergency_stop = false, plan_version = NULL WHERE id = 1;
UPDATE provider_call_budgets SET monthly_call_cap = 100000, reserve_for_essential = 0, enabled = true WHERE provider = 'marketcheck';
SELECT pg_temp.expect((SELECT baseline_non_syndication FROM marketcheck_launch_control WHERE id = 1), 'baseline mode defaults ON');

SELECT pg_temp.expect(pg_temp.v2_admitted('marketcheck-specs', 'neovin', 'neovin'), 'switch OFF: a NeoVIN decode is admitted under the existing budget');
SELECT pg_temp.expect(pg_temp.v2_admitted('vehicle-enrich', 'vin_history', 'vin_history'), 'switch OFF: other catalog products are admitted');
SELECT pg_temp.expect(pg_temp.v1_admitted('marketcheck-specs', 'neovin'), 'switch OFF: a pre-release deployment can still decode');
SELECT pg_temp.expect(pg_temp.v2_reason('marketcheck-sync', 'dealer_inventory_syndication', 'syndication') = 'syndication_paused', 'syndication is refused on the new path');
SELECT pg_temp.expect(pg_temp.v2_reason('autospy-collect', 'dealer_inventory_syndication', NULL) = 'syndication_paused', 'AutoSpy syndication is refused');
SELECT pg_temp.expect(pg_temp.v1_reason('marketcheck-sync', 'dealer_inventory_syndication') = 'syndication_paused', 'syndication is refused on the pre-release path');
SELECT pg_temp.expect(pg_temp.v2_reason('marketcheck-specs', 'neovin', 'basic_decode') = 'launch_product_mismatch', 'a catalog/billing mismatch is still refused');

SELECT pg_temp.expect(position('launch_gate_closed' IN COALESCE(pg_temp.reserve('neovin')->>'reason', '')) = 0, 'switch OFF: the account coordinator can reserve a decode');
CREATE OR REPLACE FUNCTION pg_temp.reserve_refused(p_product text, p_caller text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE j jsonb;
BEGIN
  j := pg_temp.reserve(p_product, p_caller);
  RETURN CASE WHEN COALESCE((j->>'reserved')::boolean, false) THEN NULL ELSE COALESCE(j->>'reason', 'refused') END;
EXCEPTION WHEN OTHERS THEN RETURN SQLERRM;
END $$;
SELECT pg_temp.expect(pg_temp.reserve_refused('syndication', 'autospy-collect') IS NOT NULL, 'the coordinator refuses a syndication reservation');
INSERT INTO provider_product_catalog
SELECT (jsonb_populate_record(NULL::provider_product_catalog, to_jsonb(c) || '{"product_key":"syndication","billing_product":"dealer_inventory_syndication","label":"Syndication (test)"}'::jsonb)).*
  FROM provider_product_catalog c WHERE account_ref = 'marketcheck_primary' AND product_key = 'neovin' ON CONFLICT DO NOTHING;
SELECT pg_temp.expect(position('syndication_paused' IN COALESCE(pg_temp.reserve_refused('syndication', 'autospy-collect'), '')) > 0, 'a catalogued syndication reservation is refused by the launch guard');

UPDATE marketcheck_launch_control SET emergency_stop = true, state = 'emergency_stop' WHERE id = 1;
SELECT pg_temp.expect(pg_temp.v2_reason('marketcheck-specs', 'neovin', 'neovin') = 'emergency_stop', 'emergency stop refuses a decode');
SELECT pg_temp.expect(pg_temp.v1_reason('marketcheck-specs', 'neovin') = 'gate_upgrade_required', 'emergency stop refuses the pre-release path');
SELECT pg_temp.raises($$SELECT pg_temp.reserve('neovin')$$, 'launch_gate_closed: emergency_stop', 'emergency stop refuses reservations');
UPDATE marketcheck_launch_control SET emergency_stop = false, state = 'not_ready' WHERE id = 1;

UPDATE marketcheck_launch_control SET baseline_non_syndication = false WHERE id = 1;
SELECT pg_temp.expect(pg_temp.v2_reason('marketcheck-specs', 'neovin', 'neovin') = 'launch_inactive', 'baseline OFF restores the strict gate');
UPDATE marketcheck_launch_control SET baseline_non_syndication = true WHERE id = 1;

UPDATE marketcheck_launch_control SET state = 'activating_canary' WHERE id = 1;
SELECT pg_temp.expect(pg_temp.v2_reason('marketcheck-specs', 'neovin', 'neovin') LIKE 'launch_%', 'an active launch returns control to the launch gate');
UPDATE marketcheck_launch_control SET state = 'not_ready' WHERE id = 1;
