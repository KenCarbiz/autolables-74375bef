-- Owner decision 2026-12-16: keep every existing MarketCheck service running
-- under its existing budgets while the launch switch is OFF, except dealer
-- inventory syndication, which stays refused. Syndication can only ever run
-- through an active launch plan that names it. The emergency stop still
-- refuses everything. Once START activates a plan, the launch gate governs
-- all MarketCheck calls again.

ALTER TABLE public.marketcheck_launch_control
  ADD COLUMN IF NOT EXISTS baseline_non_syndication boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.marketcheck_is_syndication(p_product text, p_catalog_product text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(p_product, '') ~* 'syndicat' OR COALESCE(p_catalog_product, '') ~* 'syndicat'
$$;

CREATE OR REPLACE FUNCTION public.marketcheck_baseline_allows(p_product text, p_catalog_product text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(p_product, '') <> ''
     AND NOT marketcheck_is_syndication(p_product, p_catalog_product)
     AND COALESCE((SELECT NOT c.emergency_stop AND c.baseline_non_syndication AND NOT marketcheck_launch_is_active_state(c.state)
                     FROM marketcheck_launch_control c WHERE c.id = 1), false)
$$;
REVOKE ALL ON FUNCTION public.marketcheck_baseline_allows(text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.provider_call_admit(
  p_provider text, p_product text, p_caller text, p_essential boolean DEFAULT false,
  p_tenant_id uuid DEFAULT NULL, p_vin text DEFAULT NULL, p_estimated_cost_usd numeric DEFAULT NULL
) RETURNS TABLE (admitted boolean, event_id bigint, month_calls integer, monthly_call_cap integer, reserve_for_essential integer, reason text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_provider = 'marketcheck' AND NOT public.marketcheck_baseline_allows(p_product, NULL) THEN
    RETURN QUERY SELECT * FROM public.provider_call_admit_refuse(p_provider, p_product, p_caller, p_essential, p_tenant_id, p_vin, p_estimated_cost_usd,
      CASE WHEN public.marketcheck_is_syndication(p_product, NULL) THEN 'syndication_paused' ELSE 'gate_upgrade_required' END);
    RETURN;
  END IF;
  RETURN QUERY SELECT * FROM public.provider_call_admit_core(p_provider, p_product, p_caller, p_essential, p_tenant_id, p_vin, p_estimated_cost_usd);
END $$;
REVOKE ALL ON FUNCTION public.provider_call_admit(text, text, text, boolean, uuid, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provider_call_admit(text, text, text, boolean, uuid, text, numeric) TO service_role;

CREATE OR REPLACE FUNCTION public.provider_call_admit_v2(
  p_provider text, p_product text, p_caller text, p_gate_version text, p_essential boolean DEFAULT false,
  p_tenant_id uuid DEFAULT NULL, p_vin text DEFAULT NULL, p_estimated_cost_usd numeric DEFAULT NULL,
  p_store_id uuid DEFAULT NULL, p_catalog_product text DEFAULT NULL
) RETURNS TABLE (admitted boolean, event_id bigint, month_calls integer, monthly_call_cap integer, reserve_for_essential integer, reason text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE g record; r record;
BEGIN
  IF p_gate_version IS NULL OR length(p_gate_version) NOT BETWEEN 1 AND 40 THEN
    RETURN QUERY SELECT * FROM public.provider_call_admit_refuse(p_provider, p_product, p_caller, p_essential, p_tenant_id, p_vin, p_estimated_cost_usd, 'gate_version_missing');
    RETURN;
  END IF;
  INSERT INTO public.provider_gate_heartbeats (caller, gate_version, last_seen) VALUES (left(p_caller, 80), p_gate_version, now())
  ON CONFLICT (caller) DO UPDATE SET gate_version = EXCLUDED.gate_version, last_seen = EXCLUDED.last_seen;
  IF p_provider <> 'marketcheck' THEN
    RETURN QUERY SELECT * FROM public.provider_call_admit_core(p_provider, p_product, p_caller, p_essential, p_tenant_id, p_vin, p_estimated_cost_usd);
    RETURN;
  END IF;
  IF public.marketcheck_is_syndication(p_product, p_catalog_product)
     AND NOT EXISTS (SELECT 1 FROM public.marketcheck_launch_control c WHERE c.id = 1 AND NOT c.emergency_stop AND public.marketcheck_launch_is_active_state(c.state)) THEN
    RETURN QUERY SELECT * FROM public.provider_call_admit_refuse(p_provider, p_product, p_caller, p_essential, p_tenant_id, p_vin, p_estimated_cost_usd, 'syndication_paused');
    RETURN;
  END IF;
  IF p_catalog_product IS NULL OR NOT EXISTS (SELECT 1 FROM public.provider_product_catalog pc WHERE pc.account_ref = 'marketcheck_primary'
       AND pc.product_key = p_catalog_product AND pc.billing_product = p_product) THEN
    RETURN QUERY SELECT * FROM public.provider_call_admit_refuse(p_provider, p_product, p_caller, p_essential, p_tenant_id, p_vin, p_estimated_cost_usd, 'launch_product_mismatch');
    RETURN;
  END IF;
  IF public.marketcheck_baseline_allows(p_product, p_catalog_product) THEN
    RETURN QUERY SELECT * FROM public.provider_call_admit_core(p_provider, p_product, p_caller, p_essential, p_tenant_id, p_vin, p_estimated_cost_usd);
    RETURN;
  END IF;
  SELECT * INTO g FROM public.marketcheck_launch_gate(p_caller, p_tenant_id, 'rest', p_store_id, p_catalog_product, p_vin, p_gate_version, NULL);
  IF g.reason IS NOT NULL THEN
    RETURN QUERY SELECT * FROM public.provider_call_admit_refuse(p_provider, p_product, p_caller, p_essential, p_tenant_id, p_vin, p_estimated_cost_usd, g.reason);
    RETURN;
  END IF;
  SELECT * INTO r FROM public.provider_call_admit_core(p_provider, p_product, p_caller, p_essential, p_tenant_id, p_vin, p_estimated_cost_usd);
  IF r.admitted AND r.event_id IS NOT NULL THEN
    UPDATE public.provider_call_events SET store_id = g.store_id, catalog_product = p_catalog_product, gate_version = p_gate_version WHERE id = r.event_id;
    UPDATE public.marketcheck_launch_work SET admissions = admissions + 1
     WHERE plan_version = (SELECT plan_version FROM public.marketcheck_launch_control WHERE id = 1)
       AND vin = upper(trim(p_vin)) AND product = p_catalog_product AND status = 'dispatched';
  END IF;
  RETURN QUERY SELECT r.admitted, r.event_id, r.month_calls, r.monthly_call_cap, r.reserve_for_essential, r.reason;
END $$;
REVOKE ALL ON FUNCTION public.provider_call_admit_v2(text, text, text, text, boolean, uuid, text, numeric, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provider_call_admit_v2(text, text, text, text, boolean, uuid, text, numeric, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.provider_requests_launch_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g record; e provider_call_events%ROWTYPE; v_reason text;
BEGIN
  IF NEW.account_ref <> 'marketcheck_primary' OR NEW.status <> 'reserved' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'reserved' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'launch_gate_closed: launch_reservation_reopen' USING ERRCODE = 'P0001';
  END IF;
  IF marketcheck_baseline_allows(COALESCE(NEW.billing_product, NEW.product_key), NEW.product_key) THEN RETURN NEW; END IF;
  SELECT CASE WHEN emergency_stop THEN 'emergency_stop' WHEN NOT marketcheck_launch_is_active_state(state) THEN
           CASE WHEN marketcheck_is_syndication(NEW.billing_product, NEW.product_key) THEN 'syndication_paused' ELSE 'launch_inactive' END END
    INTO v_reason FROM marketcheck_launch_control WHERE id = 1;
  IF v_reason IS NOT NULL THEN
    RAISE EXCEPTION 'launch_gate_closed: %', v_reason USING ERRCODE = 'P0001';
  END IF;
  IF NEW.channel = 'rest' THEN
    IF NEW.provider_event_id IS NULL THEN
      v_reason := 'launch_reservation_unbound';
    ELSE
      SELECT * INTO e FROM provider_call_events WHERE id = NEW.provider_event_id;
      IF e.id IS NULL OR e.provider <> 'marketcheck' OR e.outcome <> 'admitted' OR e.caller IS DISTINCT FROM NEW.caller
         OR e.catalog_product IS DISTINCT FROM NEW.product_key OR e.store_id IS NULL OR e.gate_version IS NULL
         OR e.tenant_id IS DISTINCT FROM NEW.tenant_id OR e.at < now() - interval '10 minutes'
         OR (NEW.store_id IS NOT NULL AND NEW.store_id <> e.store_id)
         OR upper(COALESCE(e.vin, '')) IS DISTINCT FROM upper(COALESCE(NEW.vin, '')) THEN
        v_reason := 'launch_reservation_unbound';
      ELSIF EXISTS (SELECT 1 FROM provider_requests r WHERE r.provider_event_id = NEW.provider_event_id
                     AND r.status NOT IN ('refused','joined','released')) THEN
        v_reason := 'launch_reservation_reused';
      END IF;
    END IF;
    IF v_reason IS NULL THEN
      SELECT * INTO g FROM marketcheck_launch_gate(NEW.caller, NEW.tenant_id, NEW.channel, e.store_id, NEW.product_key, NEW.vin, e.gate_version, NEW.provider_event_id);
      v_reason := g.reason;
    END IF;
  ELSE
    SELECT * INTO g FROM marketcheck_launch_gate(NEW.caller, NEW.tenant_id, NEW.channel, NEW.store_id, NEW.product_key, NEW.vin, NULL, NULL);
    v_reason := g.reason;
  END IF;
  IF v_reason IS NOT NULL THEN
    RAISE EXCEPTION 'launch_gate_closed: %', v_reason USING ERRCODE = 'P0001';
  END IF;
  NEW.store_id := g.store_id;
  NEW.group_id := (SELECT group_id FROM dealer_stores WHERE id = g.store_id);
  RETURN NEW;
END $$;
