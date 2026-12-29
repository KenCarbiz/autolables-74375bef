-- supabase/proposed/marketcheck_reserve_contract_floor.sql: a caller-supplied
-- estimate can raise the account coordinator's reservation cost, never lower it.
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.expect(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', label; END IF; RAISE NOTICE 'ok  %', label; END $$;
CREATE OR REPLACE FUNCTION pg_temp.res(p_product text, p_estimate numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT provider_reserve('marketcheck_primary', p_product, 'marketcheck-specs', 'unit', 1, '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', NULL, NULL,
    'floor-' || gen_random_uuid(), p_estimate, false, NULL, 300, '{}'::jsonb)
$$;
CREATE OR REPLACE FUNCTION pg_temp.cost(j jsonb) RETURNS numeric LANGUAGE sql AS $$
  SELECT estimated_cost_usd FROM provider_requests WHERE id = (j->>'request_id')::uuid
$$;
\i supabase/proposed/marketcheck_reserve_contract_floor.sql
\i supabase/proposed/marketcheck_reserve_contract_floor.sql
SELECT pg_temp.expect(true, 'the floor proposal applies twice');
UPDATE provider_accounts SET monthly_usd_cap = NULL, rate_limit_per_minute = 1000 WHERE account_ref = 'marketcheck_primary';
DO $$ DECLARE j jsonb; BEGIN
  j := pg_temp.res('neovin', 0.0001);
  PERFORM pg_temp.expect((j->>'reserved')::boolean AND pg_temp.cost(j) = 0.08, 'caller estimate below the catalog rate reserves the catalog rate');
  j := pg_temp.res('neovin', NULL);
  PERFORM pg_temp.expect(pg_temp.cost(j) = 0.08, 'no caller estimate reserves the catalog rate');
  j := pg_temp.res('neovin', 0.5);
  PERFORM pg_temp.expect(pg_temp.cost(j) = 0.5, 'a higher caller estimate is kept');
  j := pg_temp.res('neovin', -1);
  PERFORM pg_temp.expect(j->>'reason' = 'invalid_estimate', 'a negative estimate is refused');
  j := pg_temp.res('neovin', 'NaN'::numeric);
  PERFORM pg_temp.expect(j->>'reason' = 'invalid_estimate', 'a NaN estimate is refused');
  j := pg_temp.res('neovin', 'Infinity'::numeric);
  PERFORM pg_temp.expect(j->>'reason' = 'invalid_estimate', 'an infinite estimate is refused');
END $$;
-- The launch fixture already catalogued syndication (0.08, verified); an
-- owner-entered row is never overwritten by the planning default.
SELECT pg_temp.expect((SELECT rate_usd = 0.08 AND rate_status = 'verified' FROM provider_product_catalog
  WHERE account_ref = 'marketcheck_primary' AND product_key = 'syndication'), 'an existing owner catalog row is not overwritten');
-- Dollar cap: with $0.05 of headroom a $0.08 decode is refused even when the caller claims $0.0001.
DO $$ DECLARE j jsonb; spent numeric; BEGIN
  SELECT COALESCE(sum(COALESCE(actual_cost_usd, estimated_cost_usd)), 0) INTO spent FROM provider_requests
   WHERE account_ref = 'marketcheck_primary' AND status IN ('reserved','consumed','billing_uncertain');
  UPDATE provider_accounts SET monthly_usd_cap = spent + 0.05 WHERE account_ref = 'marketcheck_primary';
  j := pg_temp.res('neovin', 0.0001);
  PERFORM pg_temp.expect(NOT (j->>'reserved')::boolean, 'an understated estimate cannot slip under the account dollar cap (' || coalesce(j->>'reason','') || ')');
  UPDATE provider_accounts SET monthly_usd_cap = NULL WHERE account_ref = 'marketcheck_primary';
END $$;
SELECT pg_temp.expect(NOT has_function_privilege('service_role', 'public.provider_reserve_core(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb)', 'EXECUTE'),
  'the edge runtime cannot call the unfloored core');
SELECT pg_temp.expect(has_function_privilege('service_role', 'public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb)', 'EXECUTE'),
  'the edge runtime keeps the coordinator entry point');
\i supabase/proposed/marketcheck_reserve_contract_floor.rollback.sql
SELECT pg_temp.expect(to_regprocedure('public.provider_reserve_core(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb)') IS NULL
  AND has_function_privilege('service_role', 'public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb)', 'EXECUTE'),
  'rollback restores the original coordinator and grant');
\i supabase/proposed/marketcheck_reserve_contract_floor.sql
SELECT pg_temp.expect(true, 'the floor proposal re-applies after rollback');
