-- PROPOSED, not applied. Gated vehicle handover (lifecycle Increment B).
--
-- Today SavedAddendums updates addendums.delivered_at and vehicle_files
-- directly from the browser, with no role, clearance, consent or receipt
-- check. On the hosted database that update is also refused for every
-- non-platform-admin once the addendum is signed (block_signed_addendum_update),
-- so the only signed addendums that can be delivered are a platform admin's.
--
-- record_vehicle_handover() is the one server path for a handover:
--   * the caller holds a deal role in the addendum's tenant (the server
--     mirror of can_manage_deals);
--   * the addendum is customer-signed, is the newest revision of its lineage,
--     has no pending re-consent, and when deal_versions exist the newest
--     version carries a customer signing;
--   * the addendum belongs to the active custody episode for its VIN;
--   * vehicle_delivery_clearance is cleared_for_delivery for that episode;
--   * a receipt reference is given (1-200 characters);
--   * a replay on an already-delivered addendum returns replayed=true and
--     changes nothing.
-- It stamps delivered_at / delivered_by (auth.uid(), never client text),
-- marks the tenant's vehicle file delivered and appends an audit_log row.
-- Rollback: 20261217110000_record_vehicle_handover.rollback.sql.

CREATE OR REPLACE FUNCTION public.vehicle_handover_role(p_tenant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.tenant_role_in(p_tenant, ARRAY['owner','general_manager','gsm','admin','manager',
    'sales_manager','used_car_manager','finance']);
$$;

CREATE OR REPLACE FUNCTION public.record_vehicle_handover(p_addendum_id uuid, p_receipt_ref text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid      uuid := (SELECT auth.uid());
  v_add      public.addendums%ROWTYPE;
  v_vin      text;
  v_receipt  text := nullif(btrim(coalesce(p_receipt_ref, '')), '');
  v_root     uuid;
  v_version  public.deal_versions%ROWTYPE;
  v_instance uuid;
  v_clear    public.vehicle_delivery_clearance%ROWTYPE;
  v_now      timestamptz := now();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;

  SELECT * INTO v_add FROM public.addendums WHERE id = p_addendum_id FOR UPDATE;
  IF NOT FOUND OR v_add.tenant_id IS NULL OR NOT public.vehicle_handover_role(v_add.tenant_id) THEN
    RAISE EXCEPTION 'not_permitted';
  END IF;

  IF v_add.delivered_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'replayed', true, 'addendum_id', v_add.id,
      'delivered_at', v_add.delivered_at);
  END IF;

  IF v_receipt IS NULL OR length(v_receipt) > 200 THEN RAISE EXCEPTION 'receipt_required'; END IF;
  v_vin := upper(btrim(coalesce(v_add.vehicle_vin, '')));
  IF v_vin = '' THEN RAISE EXCEPTION 'vin_missing'; END IF;
  IF v_add.customer_signed_at IS NULL THEN RAISE EXCEPTION 'not_signed'; END IF;
  IF v_add.revision_required_at IS NOT NULL THEN RAISE EXCEPTION 'reconsent_required'; END IF;
  IF EXISTS (SELECT 1 FROM public.addendums r WHERE r.revised_from_id = v_add.id) THEN
    RAISE EXCEPTION 'superseded_revision';
  END IF;

  v_root := coalesce(public.addendum_lineage_root(v_add.id), v_add.id);
  SELECT * INTO v_version FROM public.deal_versions
   WHERE lineage_root_id = v_root ORDER BY version_no DESC LIMIT 1;
  IF FOUND AND NOT EXISTS (
    SELECT 1 FROM public.addendum_signings s
     WHERE s.deal_version_id = v_version.id AND s.signer_type = 'customer') THEN
    RAISE EXCEPTION 'reconsent_required';
  END IF;

  v_instance := public.active_vehicle_instance(v_add.tenant_id, v_vin);
  IF v_instance IS NULL OR (v_add.vehicle_instance_id IS NOT NULL AND v_add.vehicle_instance_id <> v_instance) THEN
    RAISE EXCEPTION 'episode_closed';
  END IF;

  SELECT * INTO v_clear FROM public.vehicle_delivery_clearance
   WHERE tenant_id = v_add.tenant_id AND vin = v_vin;
  IF NOT FOUND OR v_clear.state <> 'cleared_for_delivery' THEN RAISE EXCEPTION 'clearance_not_met'; END IF;
  IF v_clear.vehicle_instance_id IS NOT NULL AND v_clear.vehicle_instance_id <> v_instance THEN
    RAISE EXCEPTION 'clearance_not_met';
  END IF;

  PERFORM set_config('app.allow_lifecycle_update', 'on', true);
  UPDATE public.addendums SET delivered_at = v_now, delivered_by = v_uid::text WHERE id = v_add.id;
  PERFORM set_config('app.allow_lifecycle_update', 'off', true);

  UPDATE public.vehicle_files SET deal_status = 'delivered', sold_at = coalesce(sold_at, v_now)
   WHERE tenant_id = v_add.tenant_id AND upper(btrim(vin)) = v_vin;

  INSERT INTO public.audit_log (action, entity_type, entity_id, user_id, details)
  VALUES ('vehicle_handover_recorded', 'addendum', v_add.id::text, v_uid, jsonb_build_object(
    'tenant_id', v_add.tenant_id, 'vin', v_vin, 'vehicle_instance_id', v_instance,
    'deal_version_id', v_version.id, 'deal_version_no', v_version.version_no,
    'receipt_ref', v_receipt, 'clearance_computed_at', v_clear.computed_at));

  RETURN jsonb_build_object('ok', true, 'replayed', false, 'addendum_id', v_add.id, 'delivered_at', v_now);
END;
$$;

REVOKE ALL ON FUNCTION public.vehicle_handover_role(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_vehicle_handover(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_vehicle_handover(uuid, text) TO authenticated, service_role;
