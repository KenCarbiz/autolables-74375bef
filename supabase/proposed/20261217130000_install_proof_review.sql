-- PROPOSED, not applied. Install proof review: verify, or reject with a reason.
--
-- record_install_proof / record_getready_install_proof stamp verified_at and
-- is_verified at insert, so a vendor's own submission is the verification.
-- This adds a review state without touching those functions:
--   * install_proofs.review_state ('pending' | 'verified' | 'rejected'),
--     reviewed_by, reviewed_at, review_reason. Existing rows read 'verified',
--     which is what they are today.
--   * When a dealer turns on settings.require_install_review (OFF by default,
--     like require_install_verification), a BEFORE INSERT trigger lands every
--     new proof as pending: is_verified false, verified_at null. Nothing
--     changes for a dealer who has not turned it on.
--   * review_install_proof(proof, decision, reason) is the one path out of
--     pending, for the roles holding can_approve_service_work. Reject needs a
--     reason. A decision is final; a replay of the same decision is a no-op.
--   * is_verified stays the gate column (installs_block_finalize and
--     get_ready_installs_unverified already read it), so a rejected or
--     pending proof never clears an installed line.
-- Rollback: 20261217130000_install_proof_review.rollback.sql.

ALTER TABLE public.install_proofs
  ADD COLUMN IF NOT EXISTS review_state text NOT NULL DEFAULT 'verified',
  ADD COLUMN IF NOT EXISTS reviewed_by uuid,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_reason text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'install_proofs_review_state_check') THEN
    ALTER TABLE public.install_proofs ADD CONSTRAINT install_proofs_review_state_check
      CHECK (review_state IN ('pending', 'verified', 'rejected'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.install_proof_review_on_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_require boolean;
BEGIN
  SELECT (settings ->> 'require_install_review')::boolean INTO v_require
    FROM public.dealer_profiles WHERE tenant_id = NEW.tenant_id;
  IF v_require IS TRUE THEN
    NEW.review_state := 'pending';
    NEW.is_verified := false;
    NEW.verified_at := NULL;
    NEW.reviewed_by := NULL;
    NEW.reviewed_at := NULL;
    NEW.review_reason := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_install_proof_review_on_insert ON public.install_proofs;
CREATE TRIGGER trg_install_proof_review_on_insert
  BEFORE INSERT ON public.install_proofs
  FOR EACH ROW EXECUTE FUNCTION public.install_proof_review_on_insert();

CREATE OR REPLACE FUNCTION public.review_install_proof(p_proof_id uuid, p_decision text, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid    uuid := (SELECT auth.uid());
  v_proof  public.install_proofs%ROWTYPE;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_target text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  SELECT * INTO v_proof FROM public.install_proofs WHERE id = p_proof_id FOR UPDATE;
  IF NOT FOUND OR NOT public.tenant_role_in(v_proof.tenant_id, ARRAY['owner','general_manager','gsm','admin',
      'manager','sales_manager','used_car_manager','service_manager']) THEN
    RAISE EXCEPTION 'not_permitted';
  END IF;
  v_target := CASE p_decision WHEN 'verify' THEN 'verified' WHEN 'reject' THEN 'rejected' END;
  IF v_target IS NULL THEN RAISE EXCEPTION 'invalid_decision'; END IF;
  IF v_target = 'rejected' AND (v_reason IS NULL OR length(v_reason) > 500) THEN RAISE EXCEPTION 'reason_required'; END IF;

  IF v_proof.review_state <> 'pending' THEN
    IF v_proof.review_state = v_target THEN
      RETURN jsonb_build_object('ok', true, 'replayed', true, 'review_state', v_proof.review_state);
    END IF;
    RAISE EXCEPTION 'already_reviewed';
  END IF;

  UPDATE public.install_proofs
     SET review_state = v_target,
         is_verified = (v_target = 'verified'),
         verified_at = CASE WHEN v_target = 'verified' THEN now() END,
         reviewed_by = v_uid, reviewed_at = now(), review_reason = v_reason
   WHERE id = v_proof.id;

  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES ('install_proof_' || v_target, 'vehicle', upper(btrim(v_proof.vehicle_vin)), v_proof.tenant_id::text, v_uid,
    jsonb_build_object('proof_id', v_proof.id, 'product_name', v_proof.product_name,
      'vehicle_instance_id', v_proof.vehicle_instance_id, 'reason', v_reason));

  RETURN jsonb_build_object('ok', true, 'replayed', false, 'review_state', v_target);
END;
$$;

REVOKE ALL ON FUNCTION public.install_proof_review_on_insert() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.review_install_proof(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_install_proof(uuid, text, text) TO authenticated, service_role;
