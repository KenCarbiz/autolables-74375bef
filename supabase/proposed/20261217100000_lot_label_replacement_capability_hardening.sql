-- PROPOSED, NOT APPLIED. Needs Ken's explicit, operation-specific approval.
--
-- Follow-up to 20261217000000_lot_label_replacement_tasks.sql, which Ken
-- applied to the live database on 2026-12-17 through the Lovable SQL editor.
-- That version lets ANY accepted tenant member open, print-confirm and
-- replace-confirm a lot-label task (a salesperson, a read-only user, an
-- invited vendor). This replaces the three RPC bodies so that:
--
-- 1. Only roles that hold can_print in src/lib/permissions/dealerRoleCapabilities.ts
--    may write (owner, general_manager, gsm, admin, manager, sales_manager,
--    used_car_manager, inventory_manager). Checked with the existing
--    tenant_role_in(), never a client-supplied role.
-- 2. Print confirmation needs a recorded print (printed_at) of the exact target
--    version, and no newer live addendum version for the vehicle.
-- 3. Print and placement confirmations only count while the task's episode is
--    still the vehicle's active episode (a reacquired VIN cannot close an old task).
-- 4. A concurrent open that loses the unique-index race applies its change to
--    the winning task instead of silently dropping it.
--
-- Not addressed here (needs a separate decision): same-tenant cross-rooftop
-- isolation (vehicle_instances.store_id vs the caller's rooftop) and a
-- server-computed fingerprint; the client still supplies p_fingerprint.

CREATE OR REPLACE FUNCTION public.lot_label_print_role(p_tenant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.tenant_role_in(p_tenant, ARRAY['owner','general_manager','gsm','admin','manager','sales_manager','used_car_manager','inventory_manager']);
$$;
REVOKE EXECUTE ON FUNCTION public.lot_label_print_role(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.lot_label_episode_active(p_instance uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.vehicle_instances WHERE id = p_instance AND status = 'active');
$$;
REVOKE EXECUTE ON FUNCTION public.lot_label_episode_active(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.open_lot_label_replacement(
  p_vehicle_id uuid, p_reason text, p_target_version integer, p_fingerprint text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tenant uuid; v_vin text; v_inst uuid; v_task public.lot_label_replacement_tasks;
BEGIN
  SELECT tenant_id, vin INTO v_tenant, v_vin FROM public.vehicle_listings WHERE id = p_vehicle_id;
  IF v_tenant IS NULL THEN RAISE EXCEPTION 'vehicle not found'; END IF;
  IF NOT public.lot_label_print_role(v_tenant) THEN RAISE EXCEPTION 'not permitted to manage lot labels'; END IF;
  SELECT id INTO v_inst FROM public.vehicle_instances
   WHERE tenant_id = v_tenant AND vin = upper(btrim(v_vin)) AND status = 'active'
   ORDER BY created_at DESC LIMIT 1;
  IF v_inst IS NULL THEN RAISE EXCEPTION 'no active inventory episode for this vehicle'; END IF;

  FOR attempt IN 1..2 LOOP
    SELECT * INTO v_task FROM public.lot_label_replacement_tasks
     WHERE tenant_id = v_tenant AND vehicle_instance_id = v_inst AND replaced_at IS NULL
     FOR UPDATE;
    IF FOUND THEN
      IF v_task.target_fingerprint = p_fingerprint THEN
        RETURN jsonb_build_object('action', 'unchanged', 'task_id', v_task.id);
      END IF;
      UPDATE public.lot_label_replacement_tasks
         SET reason = p_reason, target_version = greatest(target_version, p_target_version),
             target_fingerprint = p_fingerprint, updated_at = now(),
             print_document_id = NULL, print_confirmed_by = NULL, print_confirmed_at = NULL
       WHERE id = v_task.id;
      RETURN jsonb_build_object('action', 'updated', 'task_id', v_task.id);
    END IF;
    BEGIN
      INSERT INTO public.lot_label_replacement_tasks
        (tenant_id, vehicle_id, vehicle_instance_id, reason, target_version, target_fingerprint, opened_by)
      VALUES (v_tenant, p_vehicle_id, v_inst, p_reason, p_target_version, p_fingerprint, (SELECT auth.uid()))
      RETURNING * INTO v_task;
      RETURN jsonb_build_object('action', 'created', 'task_id', v_task.id);
    EXCEPTION WHEN unique_violation THEN
      NULL; -- a concurrent caller opened it first: loop once to update that task
    END;
  END LOOP;
  RAISE EXCEPTION 'could not open the replacement task, try again';
END; $$;

CREATE OR REPLACE FUNCTION public.confirm_lot_label_replacement_print(
  p_task_id uuid, p_document_id uuid, p_fingerprint text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_task public.lot_label_replacement_tasks; v_doc record;
BEGIN
  SELECT * INTO v_task FROM public.lot_label_replacement_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found'; END IF;
  IF NOT public.lot_label_print_role(v_task.tenant_id) THEN RAISE EXCEPTION 'not permitted to manage lot labels'; END IF;
  IF v_task.replaced_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'already_replaced'); END IF;
  IF NOT public.lot_label_episode_active(v_task.vehicle_instance_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'episode_closed');
  END IF;
  IF p_fingerprint IS DISTINCT FROM v_task.target_fingerprint THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale_version');
  END IF;
  SELECT id, tenant_id, vehicle_id, version, document_status, printed_at INTO v_doc
    FROM public.generated_documents WHERE id = p_document_id;
  IF NOT FOUND OR v_doc.tenant_id <> v_task.tenant_id OR v_doc.vehicle_id <> v_task.vehicle_id
     OR v_doc.version <> v_task.target_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale_version');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.generated_documents g
     WHERE g.tenant_id = v_task.tenant_id AND g.vehicle_id = v_task.vehicle_id
       AND g.document_type ILIKE '%addendum%' AND g.version > v_doc.version
       AND coalesce(g.document_status, '') NOT IN ('archived', 'superseded', 'void', 'voided', 'retired', 'rejected')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale_version');
  END IF;
  IF v_doc.printed_at IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'print_not_confirmed');
  END IF;
  IF v_task.print_confirmed_at IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'replayed', true); END IF;
  UPDATE public.lot_label_replacement_tasks
     SET print_document_id = p_document_id, print_confirmed_by = (SELECT auth.uid()),
         print_confirmed_at = now(), updated_at = now()
   WHERE id = p_task_id;
  RETURN jsonb_build_object('ok', true);
END; $$;

CREATE OR REPLACE FUNCTION public.confirm_lot_label_replaced(p_task_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_task public.lot_label_replacement_tasks;
BEGIN
  SELECT * INTO v_task FROM public.lot_label_replacement_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found'; END IF;
  IF NOT public.lot_label_print_role(v_task.tenant_id) THEN RAISE EXCEPTION 'not permitted to manage lot labels'; END IF;
  IF v_task.print_confirmed_at IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'print_not_confirmed'); END IF;
  IF v_task.replaced_at IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'replayed', true); END IF;
  IF NOT public.lot_label_episode_active(v_task.vehicle_instance_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'episode_closed');
  END IF;
  UPDATE public.lot_label_replacement_tasks
     SET replaced_by = (SELECT auth.uid()), replaced_at = now(), updated_at = now()
   WHERE id = p_task_id;
  RETURN jsonb_build_object('ok', true);
END; $$;

-- Supabase's default privileges grant EXECUTE to anon directly (live check
-- 2026-12-17 showed anon on confirm_lot_label_replaced), so revoke it by name too.
REVOKE EXECUTE ON FUNCTION public.open_lot_label_replacement(uuid, text, integer, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.confirm_lot_label_replacement_print(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.confirm_lot_label_replaced(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.lot_label_print_role(uuid) FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.lot_label_episode_active(uuid) FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.lot_label_member(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.open_lot_label_replacement(uuid, text, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_lot_label_replacement_print(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_lot_label_replaced(uuid) TO authenticated;
