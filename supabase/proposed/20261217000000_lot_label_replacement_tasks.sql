-- PROPOSED, NOT APPLIED. Owner approved writing this migration (2026-12-17);
-- applying it to any database needs a separate approval.
--
-- One open lot-label replacement task per vehicle inventory episode. A task
-- opens when verified equipment changes a label that already had a confirmed
-- print; a later change updates the same task; an identical replay is a no-op.
-- Printing the new version and putting it on the vehicle are two separate,
-- attributable confirmations, and the second cannot precede the first.
--
-- Writes go only through the SECURITY DEFINER functions below, each of which
-- re-checks accepted tenant membership. Members can read their own tenant's
-- tasks; nobody writes the table directly.

CREATE TABLE IF NOT EXISTS public.lot_label_replacement_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES public.vehicle_listings(id) ON DELETE CASCADE,
  vehicle_instance_id uuid NOT NULL REFERENCES public.vehicle_instances(id),
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  target_version integer NOT NULL CHECK (target_version > 1),
  target_fingerprint text NOT NULL CHECK (target_fingerprint ~ '^[0-9a-f]{16}$'),
  owner_role text NOT NULL DEFAULT 'lot_addendum',
  opened_by uuid,
  opened_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  print_document_id uuid,
  print_confirmed_by uuid,
  print_confirmed_at timestamptz,
  replaced_by uuid,
  replaced_at timestamptz,
  CONSTRAINT lot_label_replacement_print_before_replace
    CHECK (replaced_at IS NULL OR print_confirmed_at IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS lot_label_replacement_one_open
  ON public.lot_label_replacement_tasks (tenant_id, vehicle_instance_id)
  WHERE replaced_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_lot_label_replacement_vehicle
  ON public.lot_label_replacement_tasks (tenant_id, vehicle_id);

ALTER TABLE public.lot_label_replacement_tasks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "lot_label_replacement_read" ON public.lot_label_replacement_tasks;
CREATE POLICY "lot_label_replacement_read"
  ON public.lot_label_replacement_tasks FOR SELECT
  TO authenticated
  USING (
    tenant_id IN (
      SELECT tenant_id FROM public.tenant_members
      WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL
    )
  );

REVOKE ALL ON public.lot_label_replacement_tasks FROM anon, authenticated;
GRANT SELECT ON public.lot_label_replacement_tasks TO authenticated;

CREATE OR REPLACE FUNCTION public.lot_label_member(p_tenant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tenant_members
     WHERE tenant_id = p_tenant AND user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL
  );
$$;

-- Opens or updates the vehicle's one open task for its ACTIVE episode.
-- Returns {action: created|updated|unchanged, task_id}.
CREATE OR REPLACE FUNCTION public.open_lot_label_replacement(
  p_vehicle_id uuid, p_reason text, p_target_version integer, p_fingerprint text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tenant uuid; v_vin text; v_inst uuid; v_task public.lot_label_replacement_tasks;
BEGIN
  SELECT tenant_id, vin INTO v_tenant, v_vin FROM public.vehicle_listings WHERE id = p_vehicle_id;
  IF v_tenant IS NULL THEN RAISE EXCEPTION 'vehicle not found'; END IF;
  IF NOT public.lot_label_member(v_tenant) THEN RAISE EXCEPTION 'not a member of this dealership'; END IF;
  SELECT id INTO v_inst FROM public.vehicle_instances
   WHERE tenant_id = v_tenant AND vin = upper(btrim(v_vin)) AND status = 'active'
   ORDER BY created_at DESC LIMIT 1;
  IF v_inst IS NULL THEN RAISE EXCEPTION 'no active inventory episode for this vehicle'; END IF;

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
  EXCEPTION WHEN unique_violation THEN
    -- A concurrent caller opened it first: report that task rather than a second one.
    SELECT * INTO v_task FROM public.lot_label_replacement_tasks
     WHERE tenant_id = v_tenant AND vehicle_instance_id = v_inst AND replaced_at IS NULL;
    RETURN jsonb_build_object('action', 'unchanged', 'task_id', v_task.id);
  END;
  RETURN jsonb_build_object('action', 'created', 'task_id', v_task.id);
END; $$;

-- Records that the task's exact version came off the printer. The document
-- must be this tenant's, this vehicle's, at the target version, and already
-- marked printed through the human-confirmed print path.
CREATE OR REPLACE FUNCTION public.confirm_lot_label_replacement_print(
  p_task_id uuid, p_document_id uuid, p_fingerprint text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_task public.lot_label_replacement_tasks; v_doc record;
BEGIN
  SELECT * INTO v_task FROM public.lot_label_replacement_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found'; END IF;
  IF NOT public.lot_label_member(v_task.tenant_id) THEN RAISE EXCEPTION 'not a member of this dealership'; END IF;
  IF v_task.replaced_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'already_replaced'); END IF;
  IF p_fingerprint IS DISTINCT FROM v_task.target_fingerprint THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale_version');
  END IF;
  SELECT id, tenant_id, vehicle_id, version, document_status INTO v_doc
    FROM public.generated_documents WHERE id = p_document_id;
  IF NOT FOUND OR v_doc.tenant_id <> v_task.tenant_id OR v_doc.vehicle_id <> v_task.vehicle_id
     OR v_doc.version <> v_task.target_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale_version');
  END IF;
  IF v_doc.document_status <> 'printed' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'print_not_confirmed');
  END IF;
  IF v_task.print_confirmed_at IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'replayed', true); END IF;
  UPDATE public.lot_label_replacement_tasks
     SET print_document_id = p_document_id, print_confirmed_by = (SELECT auth.uid()),
         print_confirmed_at = now(), updated_at = now()
   WHERE id = p_task_id;
  RETURN jsonb_build_object('ok', true);
END; $$;

-- The lot employee's separate confirmation that the new label is on the car.
CREATE OR REPLACE FUNCTION public.confirm_lot_label_replaced(p_task_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_task public.lot_label_replacement_tasks;
BEGIN
  SELECT * INTO v_task FROM public.lot_label_replacement_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found'; END IF;
  IF NOT public.lot_label_member(v_task.tenant_id) THEN RAISE EXCEPTION 'not a member of this dealership'; END IF;
  IF v_task.print_confirmed_at IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'print_not_confirmed'); END IF;
  IF v_task.replaced_at IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'replayed', true); END IF;
  UPDATE public.lot_label_replacement_tasks
     SET replaced_by = (SELECT auth.uid()), replaced_at = now(), updated_at = now()
   WHERE id = p_task_id;
  RETURN jsonb_build_object('ok', true);
END; $$;

REVOKE EXECUTE ON FUNCTION public.lot_label_member(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.open_lot_label_replacement(uuid, text, integer, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.confirm_lot_label_replacement_print(uuid, uuid, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.confirm_lot_label_replaced(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.open_lot_label_replacement(uuid, text, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_lot_label_replacement_print(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_lot_label_replaced(uuid) TO authenticated;
