-- F&I price gate (owner decision 2026-12-06): a failed or unexplained price
-- reconciliation blocks final customer signing and delivery clearance. A
-- legitimate negotiated difference is cleared only by a documented approval
-- from an authorized manager who did not record the reconciliation.
--
-- Only a recorded reconciliation that blocks can stop a deal; a deal with no
-- reconciliation is not blocked by this migration. A revised addendum needs
-- its own reconciliation, because its terms are new.
--
-- Requires 20261207000000_fi_price_reconciliation.sql. Idempotent.

DO $$
BEGIN
  IF to_regclass('public.deal_price_reconciliations') IS NULL THEN
    RAISE EXCEPTION 'precondition: apply 20261207000000_fi_price_reconciliation.sql first';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.deal_price_reconciliation_approvals (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL,
  reconciliation_id  uuid NOT NULL UNIQUE REFERENCES public.deal_price_reconciliations(id),
  addendum_id        uuid NOT NULL,
  vin                text NOT NULL,
  approved_by        uuid NOT NULL,
  approver_role      text NOT NULL,
  reason             text NOT NULL CHECK (length(trim(reason)) >= 20),
  created_at         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_deal_price_reconciliation_approvals_addendum
  ON public.deal_price_reconciliation_approvals (addendum_id);

ALTER TABLE public.deal_price_reconciliation_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.deal_price_reconciliation_approvals FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.deal_price_reconciliation_approvals FROM authenticated;
GRANT SELECT ON public.deal_price_reconciliation_approvals TO authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.deal_price_reconciliation_approvals FROM sandbox_exec;
  END IF;
END $$;
DROP POLICY IF EXISTS "deal_price_reconciliation_approvals_tenant_read" ON public.deal_price_reconciliation_approvals;
CREATE POLICY "deal_price_reconciliation_approvals_tenant_read" ON public.deal_price_reconciliation_approvals
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM public.tenant_members WHERE user_id = (SELECT auth.uid())));

INSERT INTO public.evidence_integrity_tables (table_name, vin_column, time_column, guarded, ledgered, purgeable)
VALUES ('deal_price_reconciliation_approvals', 'vin', 'created_at', true, true, true)
ON CONFLICT (table_name) DO UPDATE SET vin_column = EXCLUDED.vin_column, time_column = EXCLUDED.time_column,
  guarded = EXCLUDED.guarded, ledgered = EXCLUDED.ledgered, purgeable = EXCLUDED.purgeable;
DROP TRIGGER IF EXISTS trg_evidence_append_only ON public.deal_price_reconciliation_approvals;
CREATE TRIGGER trg_evidence_append_only BEFORE UPDATE OR DELETE ON public.deal_price_reconciliation_approvals
  FOR EACH ROW EXECUTE FUNCTION public.evidence_append_only_guard();
DROP TRIGGER IF EXISTS trg_evidence_ledger_record ON public.deal_price_reconciliation_approvals;
CREATE TRIGGER trg_evidence_ledger_record AFTER INSERT ON public.deal_price_reconciliation_approvals
  FOR EACH ROW EXECUTE FUNCTION public.evidence_ledger_record();

-- The latest reconciliation of this exact addendum decides, unless approved.
CREATE OR REPLACE FUNCTION public.fi_reconciliation_blocking(p_addendum_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((
    SELECT r.blocks_finalization
           AND NOT EXISTS (SELECT 1 FROM public.deal_price_reconciliation_approvals ap WHERE ap.reconciliation_id = r.id)
      FROM public.deal_price_reconciliations r
     WHERE r.addendum_id = p_addendum_id
     ORDER BY r.created_at DESC, r.id DESC LIMIT 1), false);
$$;
REVOKE ALL ON FUNCTION public.fi_reconciliation_blocking(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fi_approve_price_reconciliation(p_reconciliation_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_r public.deal_price_reconciliations%ROWTYPE;
  v_uid uuid := (SELECT auth.uid());
  v_role text;
  v_latest uuid;
  v_id uuid;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
BEGIN
  SELECT * INTO v_r FROM public.deal_price_reconciliations WHERE id = p_reconciliation_id FOR UPDATE;
  IF v_r.id IS NULL THEN RAISE EXCEPTION 'reconciliation_not_found'; END IF;
  IF NOT public._evidence_is_tenant_role(v_r.tenant_id, ARRAY['owner','admin','general_manager','gsm']) THEN
    RAISE EXCEPTION 'not_authorized';
  END IF;
  IF v_r.recorded_by IS NOT DISTINCT FROM v_uid THEN RAISE EXCEPTION 'approver_must_differ_from_recorder'; END IF;
  IF NOT v_r.blocks_finalization THEN RAISE EXCEPTION 'reconciliation_not_blocking'; END IF;
  SELECT id INTO v_latest FROM public.deal_price_reconciliations
   WHERE addendum_id = v_r.addendum_id ORDER BY created_at DESC, id DESC LIMIT 1;
  IF v_latest IS DISTINCT FROM v_r.id THEN RAISE EXCEPTION 'reconciliation_superseded'; END IF;
  IF v_reason IS NULL OR length(v_reason) < 20 THEN RAISE EXCEPTION 'approval_reason_required'; END IF;
  SELECT role INTO v_role FROM public.tenant_members
   WHERE tenant_id = v_r.tenant_id AND user_id = v_uid ORDER BY role LIMIT 1;
  INSERT INTO public.deal_price_reconciliation_approvals
    (tenant_id, reconciliation_id, addendum_id, vin, approved_by, approver_role, reason)
  VALUES (v_r.tenant_id, v_r.id, v_r.addendum_id, v_r.vin, v_uid, coalesce(v_role, 'platform_operator'), v_reason)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'reconciliation_id', v_r.id, 'blocks_finalization', false);
END $$;
REVOKE ALL ON FUNCTION public.fi_approve_price_reconciliation(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fi_approve_price_reconciliation(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fi_price_blocks(p_addendum_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN r.id IS NULL
    THEN jsonb_build_object('reconciled', false, 'blocks_finalization', null)
    ELSE jsonb_build_object('reconciled', true,
                            'blocks_finalization', r.blocks_finalization AND ap.id IS NULL,
                            'outcome', r.outcome, 'recorded_at', r.created_at, 'reconciliation_id', r.id,
                            'approved', ap.id IS NOT NULL, 'approved_at', ap.created_at) END
    FROM (SELECT 1) one
    LEFT JOIN LATERAL (
      SELECT d.* FROM public.deal_price_reconciliations d
       WHERE d.addendum_id = p_addendum_id
         AND d.tenant_id IN (SELECT tenant_id FROM public.tenant_members WHERE user_id = (SELECT auth.uid()))
       ORDER BY d.created_at DESC, d.id DESC LIMIT 1) r ON true
    LEFT JOIN public.deal_price_reconciliation_approvals ap ON ap.reconciliation_id = r.id;
$$;
REVOKE ALL ON FUNCTION public.fi_price_blocks(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fi_price_blocks(uuid) TO authenticated;

-- Final customer signing: refused while this addendum's price check blocks.
CREATE OR REPLACE FUNCTION public.fi_signing_price_gate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.addendum_id IS NOT NULL AND NEW.signer_type IN ('customer', 'cobuyer')
     AND public.fi_reconciliation_blocking(NEW.addendum_id) THEN
    RAISE EXCEPTION 'price_reconciliation_blocked: addendum % has an unresolved price reconciliation', NEW.addendum_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_fi_signing_price_gate ON public.addendum_signings;
CREATE TRIGGER trg_fi_signing_price_gate BEFORE INSERT ON public.addendum_signings
  FOR EACH ROW EXECUTE FUNCTION public.fi_signing_price_gate();

-- Delivery clearance: a vehicle whose current deal is blocked is not cleared.
CREATE OR REPLACE FUNCTION public.fi_vin_price_blocked(p_tenant uuid, p_vin text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.addendums a
     WHERE a.tenant_id = p_tenant AND upper(a.vehicle_vin) = upper(p_vin)
       AND NOT EXISTS (SELECT 1 FROM public.addendums r WHERE r.revised_from_id = a.id)
       AND public.fi_reconciliation_blocking(a.id));
$$;
REVOKE ALL ON FUNCTION public.fi_vin_price_blocked(uuid, text) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.vehicle_delivery_clearance') IS NOT NULL THEN
    EXECUTE $f$
      CREATE OR REPLACE FUNCTION public.fi_clearance_price_gate()
      RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $g$
      BEGIN
        IF NEW.state = 'cleared_for_delivery' AND public.fi_vin_price_blocked(NEW.tenant_id, NEW.vin) THEN
          NEW.state := 'blocked_failed_items';
          NEW.reason_codes := array_append(coalesce(NEW.reason_codes, '{}'), 'PRICE_RECONCILIATION_BLOCKED');
        END IF;
        RETURN NEW;
      END $g$;
    $f$;
    EXECUTE 'DROP TRIGGER IF EXISTS trg_fi_clearance_price_gate ON public.vehicle_delivery_clearance';
    EXECUTE 'CREATE TRIGGER trg_fi_clearance_price_gate BEFORE INSERT OR UPDATE ON public.vehicle_delivery_clearance
               FOR EACH ROW EXECUTE FUNCTION public.fi_clearance_price_gate()';
  END IF;
END $$;

-- A new reconciliation or approval refreshes the vehicle's clearance at once.
CREATE OR REPLACE FUNCTION public.fi_refresh_clearance()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF to_regprocedure('public.recompute_delivery_clearance(uuid,text)') IS NOT NULL THEN
    BEGIN
      PERFORM public.recompute_delivery_clearance(NEW.tenant_id, NEW.vin);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'fi_refresh_clearance: recompute failed for %: %', NEW.vin, SQLERRM;
    END;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_fi_refresh_clearance ON public.deal_price_reconciliations;
CREATE TRIGGER trg_fi_refresh_clearance AFTER INSERT ON public.deal_price_reconciliations
  FOR EACH ROW EXECUTE FUNCTION public.fi_refresh_clearance();
DROP TRIGGER IF EXISTS trg_fi_refresh_clearance ON public.deal_price_reconciliation_approvals;
CREATE TRIGGER trg_fi_refresh_clearance AFTER INSERT ON public.deal_price_reconciliation_approvals
  FOR EACH ROW EXECUTE FUNCTION public.fi_refresh_clearance();

NOTIFY pgrst, 'reload schema';
