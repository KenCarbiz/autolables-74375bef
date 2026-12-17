-- Extra stand-ins for the Harte rollout runbook on top of the isolation stub:
-- the Get Ready record table, the episode backfill (copied from the hosted
-- definition, Dec 17 2026) and a Get Ready episode hook that does what the
-- hosted one does for a backfill episode (link only).
CREATE TABLE public.get_ready_records (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vin text,
  status text DEFAULT 'pending', created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE public.vehicle_history_audit (id bigserial PRIMARY KEY, tenant_id uuid, action text, details jsonb);
CREATE FUNCTION public.vehicle_history_is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = (SELECT auth.uid()) AND r.role::text = 'admin') $$;
CREATE FUNCTION public.vehicle_history_is_service() RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE(current_setting('role', true), '') = 'service_role'
      OR COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') = 'service_role' $$;
CREATE FUNCTION public.vehicle_history_audit_write(p_tenant uuid, p_action text, p_et text, p_eid text, p_reason text, p_before jsonb, p_after jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.vehicle_history_audit (tenant_id, action, details) VALUES (p_tenant, p_action, p_after) $$;
CREATE FUNCTION public.vehicle_history_backfill_tenant(p_tenant uuid, p_dry_run boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE
  v_valid integer; v_invalid integer; v_existing integer; v_created integer := 0;
BEGIN
  IF NOT (public.vehicle_history_is_platform_admin() OR public.vehicle_history_is_service()) THEN
    RAISE EXCEPTION 'not_authorized';
  END IF;
  SELECT count(*) FILTER (WHERE upper(trim(l.vin)) ~ '^[A-HJ-NPR-Z0-9]{17}$'),
         count(*) FILTER (WHERE upper(trim(coalesce(l.vin,''))) !~ '^[A-HJ-NPR-Z0-9]{17}$')
    INTO v_valid, v_invalid FROM public.vehicle_listings l WHERE l.tenant_id = p_tenant;
  SELECT count(*) INTO v_existing FROM public.vehicle_instances WHERE tenant_id = p_tenant;
  IF NOT p_dry_run THEN
    INSERT INTO public.vehicles (vin)
    SELECT DISTINCT upper(trim(l.vin)) FROM public.vehicle_listings l
     WHERE l.tenant_id = p_tenant AND upper(trim(l.vin)) ~ '^[A-HJ-NPR-Z0-9]{17}$'
    ON CONFLICT (vin) DO NOTHING;
    WITH ins AS (
      INSERT INTO public.vehicle_instances (tenant_id, vin, listing_id, opened_reason, custody_state, status)
      SELECT l.tenant_id, upper(trim(l.vin)), l.id, 'backfill',
             CASE WHEN l.status = 'archived' THEN 'archived' ELSE 'in_stock' END, 'active'
        FROM public.vehicle_listings l
       WHERE l.tenant_id = p_tenant AND upper(trim(l.vin)) ~ '^[A-HJ-NPR-Z0-9]{17}$'
         AND NOT EXISTS (SELECT 1 FROM public.vehicle_instances vi WHERE vi.tenant_id = l.tenant_id AND vi.vin = upper(trim(l.vin)))
      ON CONFLICT DO NOTHING
      RETURNING 1)
    SELECT count(*) INTO v_created FROM ins;
    PERFORM public.vehicle_history_audit_write(p_tenant, 'backfill.instances', 'tenant', p_tenant::text, 'custody backfill',
      NULL, jsonb_build_object('created', v_created));
  END IF;
  RETURN jsonb_build_object('dry_run', p_dry_run, 'listings_valid_vin', v_valid, 'listings_invalid_vin', v_invalid,
    'existing_instances', v_existing, 'created', v_created);
END; $function$;
REVOKE ALL ON FUNCTION public.vehicle_history_backfill_tenant(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vehicle_history_backfill_tenant(uuid, boolean) TO service_role;
