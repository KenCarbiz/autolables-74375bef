-- Command Center counts an approved price difference as resolved
-- (AutoLabels handoff V2, Phase E).
--
-- 20261207010000 built command_center_snapshot before approvals existed, so
-- a price difference a manager approved under 20261207020000 still showed as
-- a price exception and kept the deal out of the Delivery ready count. Staging
-- regression on Dec 6 caught it. This redefines the snapshot with the same
-- body except those two predicates, which now honour an approval.
--
-- Idempotent: CREATE OR REPLACE only. Rollback: re-run 20261207010000.

DO $$
BEGIN
  IF to_regprocedure('public.fi_reconciliation_blocking(uuid)') IS NULL THEN
    RAISE EXCEPTION 'apply 20261207020000_fi_price_gate.sql first';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.command_center_snapshot(p_tenant uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d text[] := public.command_center_departments_for(p_tenant);
  has_inv boolean; has_ucm boolean; has_svc boolean; has_det boolean; has_sales boolean; has_fin boolean;
  v_queues jsonb; v_price jsonb; v_install jsonb; v_reconsent jsonb; v_feed jsonb := '[]'::jsonb; v_held jsonb;
  v_install_vins text[];
  k jsonb;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'not_a_member'; END IF;
  has_inv := 'inventory' = ANY (d); has_ucm := 'used_car_manager' = ANY (d); has_svc := 'service' = ANY (d);
  has_det := 'detail' = ANY (d); has_sales := 'sales' = ANY (d); has_fin := 'finance' = ANY (d);

  SELECT coalesce(array_agg(l.vin ORDER BY l.vin), '{}') INTO v_install_vins
    FROM public.vehicle_listings l
   WHERE l.tenant_id = p_tenant AND l.status = 'published' AND l.vin IS NOT NULL
     AND (has_det OR has_fin) AND public.installs_block_finalize(p_tenant, l.vin);

  k := jsonb_build_object(
    'inventory', CASE WHEN has_inv OR has_sales THEN
      (SELECT count(*) FROM public.vehicle_listings WHERE tenant_id = p_tenant AND status = 'published') END,
    'get_ready', CASE WHEN has_svc OR has_ucm THEN
      (SELECT count(*) FROM public.vehicle_lifecycle WHERE tenant_id = p_tenant
         AND public.command_center_department(state) IN ('service','detail','used_car_manager')
         AND state NOT IN ('ON_HOLD','WHOLESALE')) END,
    'awaiting_approval', CASE WHEN has_ucm THEN
      (SELECT count(*) FROM public.vehicle_lifecycle WHERE tenant_id = p_tenant
         AND state IN ('AWAITING_MANAGER_AUTHORIZATION','WAITING_FOR_MANAGER_DECISION','FINAL_READY_VERIFICATION')) END,
    'safety_pending', CASE WHEN has_svc OR has_ucm THEN
      (SELECT count(*) FROM public.vehicle_delivery_clearance c WHERE c.tenant_id = p_tenant AND c.state LIKE 'blocked%'
         AND EXISTS (SELECT 1 FROM public.vehicle_listings l WHERE l.tenant_id = c.tenant_id AND upper(trim(l.vin)) = c.vin AND l.status <> 'archived')) END,
    'detail_pending', CASE WHEN has_det OR has_ucm THEN
      (SELECT count(*) FROM public.vehicle_lifecycle WHERE tenant_id = p_tenant AND state IN ('DETAIL_PENDING','DETAIL_IN_PROGRESS')) END,
    'installation_proof', CASE WHEN has_det OR has_fin THEN coalesce(array_length(v_install_vins, 1), 0) END,
    'consent_pending', CASE WHEN has_fin OR has_sales THEN
      (SELECT count(*) FROM public.addendums WHERE tenant_id = p_tenant AND delivered_at IS NULL
         AND lifecycle_status IN ('ready_for_signature','awaiting_customer','customer_opened','partially_signed')) END,
    'delivery_ready', CASE WHEN has_fin OR has_sales THEN
      (SELECT count(*) FROM public.addendums a WHERE a.tenant_id = p_tenant AND a.delivered_at IS NULL
         AND a.customer_signed_at IS NOT NULL AND a.revision_required_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM public.vehicle_delivery_clearance c
                          WHERE c.tenant_id = a.tenant_id AND c.vin = upper(trim(a.vehicle_vin)) AND c.state <> 'cleared_for_delivery')
         AND NOT public.fi_reconciliation_blocking(a.id)) END
  );

  SELECT coalesce(jsonb_agg(q ORDER BY q->>'changed_at'), '[]'::jsonb) INTO v_queues FROM (
    SELECT jsonb_build_object('vin', v.vin, 'vehicle_id', v.vehicle_id, 'state', v.state,
             'department', public.command_center_department(v.state), 'changed_at', v.state_changed_at,
             'age_hours', floor(extract(epoch FROM now() - v.state_changed_at) / 3600)::int,
             'gate_reason', v.gate_reason) AS q
      FROM public.vehicle_lifecycle v
     WHERE v.tenant_id = p_tenant AND v.state NOT IN ('RETAIL_READY','REMOVED','WHOLESALE')
       AND public.command_center_department(v.state) = ANY (d)
     ORDER BY v.state_changed_at LIMIT 500) s;

  IF has_fin OR has_sales THEN
    SELECT coalesce(jsonb_agg(x), '[]'::jsonb) INTO v_price FROM (
      SELECT jsonb_build_object('addendum_id', a.id, 'vin', a.vehicle_vin, 'source', 'signing_price_check',
               'detail', CASE WHEN a.price_verification_delta IS NULL THEN 'Deal total does not match the advertised price'
                              ELSE 'Deal total differs from the advertised price by ' || to_char(abs(a.price_verification_delta), 'FM$999,999,990.00') END) AS x
        FROM public.addendums a
       WHERE a.tenant_id = p_tenant AND a.price_verification_status = 'mismatch' AND a.customer_signed_at IS NULL
      UNION ALL
      SELECT jsonb_build_object('addendum_id', r.addendum_id, 'vin', r.vin, 'source', 'fi_reconciliation',
               'detail', CASE r.outcome WHEN 'above_advertised' THEN 'Agreed price is above the advertised price'
                                        ELSE 'No advertised-price evidence and no recorded resolution' END)
        FROM (SELECT DISTINCT ON (addendum_id) * FROM public.deal_price_reconciliations
               WHERE tenant_id = p_tenant ORDER BY addendum_id, created_at DESC, id DESC) r
        JOIN public.addendums a ON a.id = r.addendum_id
       WHERE r.blocks_finalization AND a.delivered_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM public.deal_price_reconciliation_approvals ap WHERE ap.reconciliation_id = r.id)
       LIMIT 200) s;
    SELECT coalesce(jsonb_agg(jsonb_build_object('addendum_id', addendum_id, 'vin', vin,
             'detail', coalesce(revision_reason, 'Terms changed after the customer signed'))), '[]'::jsonb)
      INTO v_reconsent FROM public.deal_reconsent_required WHERE tenant_id = p_tenant;
  END IF;

  IF has_det OR has_fin THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('vin', x, 'detail', 'Installed product has no verified installation proof')), '[]'::jsonb)
      INTO v_install FROM unnest(v_install_vins) x;
  END IF;

  IF has_inv OR has_ucm THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('vin', r.vin, 'kind', 'vin_reappeared', 'since', r.detected_at,
             'detail', 'This VIN came back into inventory; decide whether it is the same stay or a new one')), '[]'::jsonb)
      INTO v_feed FROM public.vehicle_reappearance_reviews r WHERE r.tenant_id = p_tenant AND r.status = 'open';
    IF to_regclass('public.inventory_store_snapshots') IS NOT NULL AND to_regclass('public.dealer_stores') IS NOT NULL THEN
      EXECUTE $q$
        SELECT coalesce(jsonb_agg(jsonb_build_object('store_id', s.store_id, 'kind', 'feed_held', 'since', s.created_at,
                 'detail', 'Inventory file held for review: ' || coalesce(s.reason, 'held'))), '[]'::jsonb)
          FROM public.inventory_store_snapshots s JOIN public.dealer_stores ds ON ds.id = s.store_id
         WHERE ds.tenant_id = $1 AND s.status = 'held'$q$ INTO v_held USING p_tenant;
      v_feed := v_feed || coalesce(v_held, '[]'::jsonb);
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'generated_at', now(),
    'departments', to_jsonb(d),
    'kpis', k,
    'queues', v_queues,
    'exceptions', jsonb_build_object(
      'price_mismatch', CASE WHEN has_fin OR has_sales THEN v_price END,
      'installation_evidence_missing', CASE WHEN has_det OR has_fin THEN v_install END,
      'reconsent_required', CASE WHEN has_fin OR has_sales THEN v_reconsent END,
      'feed_conflicts', CASE WHEN has_inv OR has_ucm THEN v_feed END));
END $$;

REVOKE ALL ON FUNCTION public.command_center_snapshot(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.command_center_snapshot(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
