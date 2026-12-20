-- Complimentary access, competitor-call reservation and emergency stop, for
-- platform operators only. Service role only. Idempotent: safe to re-run.
--
-- Complimentary access is an operator_pilot entitlement: no billing event, no
-- billing_ref, no payment method, never converted to paid, and a live billing
-- entitlement is never replaced. It is not a seven-day account: the operator
-- sets an explicit review date up to 365 days out, may renew it, and may
-- revoke it at once. The finite seven-day collection pilot is a separate
-- control (autospy_v2_nightly_control) and is not changed here.
--
-- autospy_competitor_reserve is the only way an AutoSpy competitor call
-- reserves MarketCheck quota. It holds the account row lock that
-- provider_reserve also takes, so the AutoSpy monthly allowance is counted and
-- consumed atomically with the account reservation: two sessions racing for
-- the last AutoSpy slot cannot both win. It reserves at the lowest priority,
-- so the account's protected reserve and priority floors keep inventory
-- capacity, and only for a store with live AutoSpy access and an active
-- watchlist.
--
-- The stop can only take access away: it turns the global switch off or a
-- tenant off, or clears a tenant stop. Turning the global switch on stays an
-- owner operation outside this function. Every change is written to the
-- append-only autospy_audit.

CREATE OR REPLACE FUNCTION public.autospy_operator_pilot_start(
  p_actor uuid, p_tenant uuid, p_rooftop text, p_oem text, p_days integer, p_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_oem text := upper(trim(coalesce(p_oem, '')));
  v_reason text := trim(coalesce(p_reason, ''));
  v_existing public.autospy_entitlements%ROWTYPE;
  v_until timestamptz;
BEGIN
  IF p_actor IS NULL OR p_tenant IS NULL OR p_rooftop IS NULL OR v_oem !~ '^[A-Z][A-Z0-9 -]{1,39}$' THEN
    RAISE EXCEPTION 'pilot_scope_required';
  END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 365 THEN RAISE EXCEPTION 'pilot_days_invalid'; END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'reason_required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dealer_stores s
                  WHERE s.id::text = p_rooftop AND s.tenant_id = p_tenant AND s.status = 'active') THEN
    RAISE EXCEPTION 'pilot_store_not_active';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('autospy:pilot:' || p_tenant::text || ':' || p_rooftop || ':' || v_oem, 0));
  SELECT * INTO v_existing FROM public.autospy_entitlements
   WHERE tenant_id = p_tenant AND rooftop_id = p_rooftop AND oem = v_oem FOR UPDATE;
  IF FOUND AND v_existing.source = 'billing' AND v_existing.status IN ('active', 'canceled', 'past_due', 'pending_payment')
     AND coalesce(v_existing.paid_through > now(), true) THEN
    RAISE EXCEPTION 'billing_entitlement_exists';
  END IF;
  v_until := now() + make_interval(days => p_days);
  IF FOUND THEN
    UPDATE public.autospy_entitlements
       SET plan = 'autospy', status = 'active', paid_through = v_until, cancel_at_period_end = false,
           source = 'operator_pilot', billing_ref = NULL, version = version + 1, updated_at = now()
     WHERE id = v_existing.id;
  ELSE
    INSERT INTO public.autospy_entitlements (tenant_id, rooftop_id, oem, plan, status, paid_through, cancel_at_period_end, source)
    VALUES (p_tenant, p_rooftop, v_oem, 'autospy', 'active', v_until, false, 'operator_pilot');
  END IF;
  INSERT INTO public.autospy_audit (tenant_id, rooftop_id, actor_id, actor_kind, action, subject, before, after)
  VALUES (p_tenant, p_rooftop, p_actor, 'operator', CASE WHEN v_existing.source = 'operator_pilot' AND v_existing.status = 'active' THEN 'complimentary_renewed' ELSE 'complimentary_started' END, v_oem,
          CASE WHEN v_existing.id IS NULL THEN NULL ELSE jsonb_build_object('status', v_existing.status, 'source', v_existing.source, 'paid_through', v_existing.paid_through) END,
          jsonb_build_object('status', 'active', 'source', 'operator_pilot', 'billing', false, 'review_at', v_until, 'days', p_days, 'reason', v_reason));
  RETURN jsonb_build_object('oem', v_oem, 'reviewAt', v_until);
END;
$$;

CREATE OR REPLACE FUNCTION public.autospy_operator_pilot_end(
  p_actor uuid, p_tenant uuid, p_rooftop text, p_oem text, p_reason text
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_oem text := upper(trim(coalesce(p_oem, '')));
  v_reason text := trim(coalesce(p_reason, ''));
  v_existing public.autospy_entitlements%ROWTYPE;
BEGIN
  IF p_actor IS NULL OR p_tenant IS NULL OR p_rooftop IS NULL OR v_oem = '' THEN RAISE EXCEPTION 'pilot_scope_required'; END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'reason_required'; END IF;
  SELECT * INTO v_existing FROM public.autospy_entitlements
   WHERE tenant_id = p_tenant AND rooftop_id = p_rooftop AND oem = v_oem FOR UPDATE;
  IF NOT FOUND OR v_existing.source <> 'operator_pilot' THEN RAISE EXCEPTION 'pilot_not_found'; END IF;
  IF v_existing.status = 'revoked' THEN RETURN 'already_ended'; END IF;
  UPDATE public.autospy_entitlements SET status = 'revoked', version = version + 1, updated_at = now() WHERE id = v_existing.id;
  INSERT INTO public.autospy_audit (tenant_id, rooftop_id, actor_id, actor_kind, action, subject, before, after)
  VALUES (p_tenant, p_rooftop, p_actor, 'operator', 'complimentary_revoked', v_oem,
          jsonb_build_object('status', v_existing.status, 'paid_through', v_existing.paid_through),
          jsonb_build_object('status', 'revoked', 'reason', v_reason));
  RETURN 'ended';
END;
$$;

CREATE OR REPLACE FUNCTION public.autospy_competitor_reserve(
  p_limit integer, p_store_id uuid, p_product_key text, p_reason text, p_dedupe_key text,
  p_estimated_cost_usd numeric, p_provider_event_id bigint, p_context jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tenant uuid;
  v_used bigint;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 THEN RETURN jsonb_build_object('reserved', false, 'reason', 'autospy_not_budgeted'); END IF;
  SELECT s.tenant_id INTO v_tenant FROM public.dealer_stores s
   WHERE s.id = p_store_id AND s.status = 'active'
     AND EXISTS (SELECT 1 FROM public.autospy_entitlements e JOIN public.autospy_watchlists w
                   ON w.tenant_id = e.tenant_id AND w.rooftop_id = e.rooftop_id AND w.oem = e.oem
                  WHERE e.tenant_id = s.tenant_id AND e.rooftop_id = s.id::text AND e.status = 'active'
                    AND e.paid_through > now() AND w.status = 'active');
  IF v_tenant IS NULL THEN RETURN jsonb_build_object('reserved', false, 'reason', 'autospy_store_not_entitled'); END IF;
  PERFORM 1 FROM public.provider_accounts WHERE account_ref = 'marketcheck_primary' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('reserved', false, 'reason', 'unknown_account'); END IF;
  SELECT coalesce(sum(r.quota_units), 0) INTO v_used
    FROM public.provider_requests r, public.provider_period('marketcheck_primary') p
   WHERE r.account_ref = 'marketcheck_primary' AND r.caller = 'autospy-collect' AND r.reserved_at >= p.period_start
     AND (r.status IN ('consumed', 'billing_uncertain') OR (r.status = 'reserved' AND (r.expires_at IS NULL OR r.expires_at > now())));
  IF v_used >= p_limit THEN
    RETURN jsonb_build_object('reserved', false, 'reason', 'autospy_monthly_limit', 'used', v_used, 'limit', p_limit);
  END IF;
  RETURN public.provider_reserve('marketcheck_primary', p_product_key, 'autospy-collect', coalesce(p_reason, 'autospy_competitor'), 4,
    v_tenant, p_store_id, NULL, p_dedupe_key, p_estimated_cost_usd, false, p_provider_event_id, 300, coalesce(p_context, '{}'::jsonb));
END;
$$;

-- p_scope 'global' may only be turned off here. A tenant scope may be turned
-- off (stop that dealer group) or back on (clear its own stop; it never grants).
CREATE OR REPLACE FUNCTION public.autospy_operator_release_stop(
  p_actor uuid, p_scope text, p_enabled boolean, p_reason text
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_reason text := trim(coalesce(p_reason, ''));
  v_before boolean;
BEGIN
  IF p_actor IS NULL OR p_enabled IS NULL OR p_scope IS NULL
     OR NOT (p_scope = 'global' OR p_scope ~ '^tenant:[0-9a-f-]{36}$') THEN RAISE EXCEPTION 'stop_scope_invalid'; END IF;
  IF p_scope = 'global' AND p_enabled THEN RAISE EXCEPTION 'global_release_is_owner_only'; END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'reason_required'; END IF;
  SELECT enabled INTO v_before FROM public.autospy_release_controls WHERE scope = p_scope FOR UPDATE;
  INSERT INTO public.autospy_release_controls (scope, enabled, reason, updated_by, updated_at)
  VALUES (p_scope, p_enabled, v_reason, p_actor, now())
  ON CONFLICT (scope) DO UPDATE SET enabled = excluded.enabled, reason = excluded.reason,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  INSERT INTO public.autospy_audit (tenant_id, rooftop_id, actor_id, actor_kind, action, subject, before, after)
  VALUES (CASE WHEN p_scope LIKE 'tenant:%' THEN substr(p_scope, 8)::uuid END, NULL, p_actor, 'operator',
          CASE WHEN p_enabled THEN 'release_stop_cleared' ELSE 'release_stopped' END, p_scope,
          jsonb_build_object('enabled', v_before), jsonb_build_object('enabled', p_enabled, 'reason', v_reason));
  RETURN CASE WHEN p_enabled THEN 'cleared' ELSE 'stopped' END;
END;
$$;

REVOKE ALL ON FUNCTION public.autospy_operator_pilot_start(uuid, uuid, text, text, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.autospy_operator_pilot_end(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.autospy_operator_release_stop(uuid, text, boolean, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.autospy_competitor_reserve(integer, uuid, text, text, text, numeric, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_operator_pilot_start(uuid, uuid, text, text, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.autospy_operator_pilot_end(uuid, uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.autospy_operator_release_stop(uuid, text, boolean, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.autospy_competitor_reserve(integer, uuid, text, text, text, numeric, bigint, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
