-- PROPOSED, NOT APPLIED. MarketCheck account coordinator cost floor (2026-12-17).
-- provider_reserve took the caller's p_estimated_cost_usd as the reservation
-- cost and used the catalog rate only when the caller sent none, so a caller
-- could under-reserve the endpoint's cost (and pass the account dollar cap) by
-- sending a smaller estimate. This keeps the coordinator body unchanged as
-- provider_reserve_core and installs a same-signature wrapper that never
-- reserves below the owner-controlled catalog rate. A caller may raise the
-- estimate, never lower it. Products with no catalog rate behave as before.
-- It also adds the syndication product to the catalog at the $1.00 planning
-- price with every right unknown; that enables nothing (0088 still refuses
-- syndication outside an approved launch plan).
-- Rollback: marketcheck_reserve_contract_floor.rollback.sql.
DO $$ BEGIN
  IF to_regprocedure('public.provider_reserve_core(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb)') IS NULL THEN
    ALTER FUNCTION public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb) RENAME TO provider_reserve_core;
  END IF;
END $$;
-- Effective ACL, not just the named roles: a rename keeps every grant the
-- coordinator ever received (PUBLIC, preserved or default-privilege grants to
-- any role). Strip every non-owner grantee from the core, so nothing but the
-- owner-defined wrapper can reach the unfloored body.
DO $$
DECLARE g record;
BEGIN
  FOR g IN SELECT DISTINCT a.grantee FROM pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) a
    WHERE p.oid = 'public.provider_reserve_core(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb)'::pg_catalog.regprocedure
      AND a.grantee <> p.proowner LOOP
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION public.provider_reserve_core(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb) FROM %s',
      CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.quote_ident(pg_catalog.pg_get_userbyid(g.grantee)) END);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.provider_reserve(
  p_account_ref text, p_product_key text, p_caller text, p_reason text, p_priority integer,
  p_tenant_id uuid DEFAULT NULL, p_store_id uuid DEFAULT NULL, p_vin text DEFAULT NULL,
  p_dedupe_key text DEFAULT NULL, p_estimated_cost_usd numeric DEFAULT NULL, p_free_refresh boolean DEFAULT false,
  p_provider_event_id bigint DEFAULT NULL, p_ttl_seconds integer DEFAULT 300, p_context jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_rate numeric;
BEGIN
  SELECT c.rate_usd INTO v_rate FROM public.provider_product_catalog c WHERE c.account_ref = p_account_ref AND c.product_key = p_product_key;
  IF p_estimated_cost_usd IS NOT NULL AND (p_estimated_cost_usd < 0 OR p_estimated_cost_usd >= 'Infinity'::numeric) THEN
    RETURN pg_catalog.jsonb_build_object('reserved', false, 'reason', 'invalid_estimate');
  END IF;
  RETURN public.provider_reserve_core(p_account_ref, p_product_key, p_caller, p_reason, p_priority, p_tenant_id, p_store_id, p_vin, p_dedupe_key,
    CASE WHEN v_rate IS NULL THEN p_estimated_cost_usd ELSE GREATEST(COALESCE(p_estimated_cost_usd, v_rate), v_rate) END,
    p_free_refresh, p_provider_event_id, p_ttl_seconds, p_context);
END $$;
-- The wrapper gets default-privilege grants when it is created. Keep only the
-- intended caller: the edge runtime (service_role). SECURITY DEFINER consumers
-- owned by the installer (autospy_competitor_reserve, the launch stop drill)
-- run as the owner and need no grant.
DO $$
DECLARE g record;
BEGIN
  FOR g IN SELECT DISTINCT a.grantee FROM pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) a
    WHERE p.oid = 'public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb)'::pg_catalog.regprocedure
      AND a.grantee <> p.proowner LOOP
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb) FROM %s',
      CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.quote_ident(pg_catalog.pg_get_userbyid(g.grantee)) END);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb) TO service_role;

INSERT INTO public.provider_product_catalog (account_ref, product_key, billing_product, label, endpoint, bundled_fields, rate_usd, rate_status, update_cadence, freshness_days, evidence)
SELECT 'marketcheck_primary', 'syndication', 'dealer_inventory_syndication', 'Dealer inventory syndication', '/v2/dealerships/inventory',
  ARRAY['competitor_inventory'], 1.00, 'list_price_estimate', 'freshness', 1,
  'Owner MarketCheck dashboard 2026-11-03: $1.00 per call. Planning price, not the contracted rate; mark verified only from the contract.'
WHERE EXISTS (SELECT 1 FROM public.provider_accounts WHERE account_ref = 'marketcheck_primary')
ON CONFLICT (account_ref, product_key) DO NOTHING;
