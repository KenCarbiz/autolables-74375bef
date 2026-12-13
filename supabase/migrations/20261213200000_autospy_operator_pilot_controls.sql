-- Complimentary pilot and emergency stop, for platform operators only.
--
-- A pilot is an operator_pilot entitlement with a finite end at most seven
-- days out. It never touches billing: no billing event, no billing_ref, and a
-- live billing entitlement is never replaced. A live pilot is not extended in
-- place; it must be ended first, so a new seven-day window is always an
-- explicit, audited operator decision. Access ends by itself at paid_through.
--
-- The stop can only take access away: it turns the global switch off or a
-- tenant off, or clears a tenant stop. Turning the global switch on stays an
-- owner operation outside this function. Every change is written to the
-- append-only autospy_audit. Service role only. Idempotent: safe to re-run.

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
  IF p_days IS NULL OR p_days < 1 OR p_days > 7 THEN RAISE EXCEPTION 'pilot_days_invalid'; END IF;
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
  IF FOUND AND v_existing.source = 'operator_pilot' AND v_existing.status = 'active' AND v_existing.paid_through > now() THEN
    RAISE EXCEPTION 'pilot_already_active';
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
  VALUES (p_tenant, p_rooftop, p_actor, 'operator', 'pilot_started', v_oem,
          CASE WHEN v_existing.id IS NULL THEN NULL ELSE jsonb_build_object('status', v_existing.status, 'source', v_existing.source, 'paid_through', v_existing.paid_through) END,
          jsonb_build_object('status', 'active', 'source', 'operator_pilot', 'paid_through', v_until, 'days', p_days, 'reason', v_reason));
  RETURN jsonb_build_object('oem', v_oem, 'endsAt', v_until);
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
  VALUES (p_tenant, p_rooftop, p_actor, 'operator', 'pilot_ended', v_oem,
          jsonb_build_object('status', v_existing.status, 'paid_through', v_existing.paid_through),
          jsonb_build_object('status', 'revoked', 'reason', v_reason));
  RETURN 'ended';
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
GRANT EXECUTE ON FUNCTION public.autospy_operator_pilot_start(uuid, uuid, text, text, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.autospy_operator_pilot_end(uuid, uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.autospy_operator_release_stop(uuid, text, boolean, text) TO service_role;

NOTIFY pgrst, 'reload schema';
