-- PROPOSED, not applied. Install proof review: verify, or reject with a reason.
--
-- record_install_proof / record_getready_install_proof stamp verified_at at
-- insert, and is_verified is generated from the photo and the installer
-- signature, so a vendor's own submission is the verification. This adds a
-- review state without touching those functions:
--   * install_proofs.review_state ('pending' | 'verified' | 'rejected'),
--     reviewed_by, reviewed_at, review_reason. Existing rows read 'verified',
--     which is what they are today.
--   * is_verified stays the gate column (installs_block_finalize,
--     get_ready_installs_unverified and the screens read it). Its generated
--     rule gains review_state = 'verified', so a pending or rejected proof
--     never clears an installed line. Needs PostgreSQL 17 (SET EXPRESSION).
--   * When a dealer turns on settings.require_install_review (OFF by default),
--     a BEFORE INSERT trigger lands every new proof as pending. Nothing
--     changes for a dealer who has not turned it on.
--   * review_install_proof(proof, decision, reason) is the one path out of
--     pending, for the roles holding can_approve_service_work. Reject needs a
--     reason; verify needs the photo and the installer signature. A decision
--     is final; a replay of the same decision is a no-op.
--   * install_proofs is append-only evidence. review_state and is_verified are
--     registered as workflow columns and verified_at and the reviewer fields
--     as set-once, before any proof is hashed into the evidence ledger; a
--     transition guard allows only pending -> verified | rejected, with a
--     reviewer, a time and, to reject, a reason. The registration refuses,
--     changing nothing, once a proof is in the ledger: its recorded hash
--     covers these columns.
-- Corrected 2026-12-20: the first version set is_verified (a generated
-- column) and updated a guarded table, so every review failed on the hosted
-- schema and a pending proof still counted as verified.
-- Apply in one transaction. Idempotent.
-- Rollback: 20261217130000_install_proof_review.rollback.sql.

DO $$
DECLARE
  v_cfg  record;
  v_live bigint := 0;
BEGIN
  IF to_regclass('public.evidence_integrity_tables') IS NULL THEN RETURN; END IF;
  LOCK TABLE public.install_proofs IN SHARE ROW EXCLUSIVE MODE;
  SELECT mutable_columns, set_once_columns INTO v_cfg
    FROM public.evidence_integrity_tables WHERE table_name = 'install_proofs' FOR UPDATE;
  IF NOT FOUND OR (v_cfg.mutable_columns @> ARRAY['is_verified', 'review_state']
                   AND v_cfg.set_once_columns @> ARRAY['verified_at', 'reviewed_by', 'reviewed_at', 'review_reason']) THEN
    RETURN;
  END IF;
  IF to_regclass('public.evidence_ledger') IS NOT NULL THEN
    SELECT count(*) INTO v_live FROM public.evidence_ledger e
     WHERE e.source_table = 'install_proofs' AND e.event <> 'purged'
       AND NOT EXISTS (SELECT 1 FROM public.evidence_ledger p
                        WHERE p.source_table = e.source_table AND p.source_id = e.source_id AND p.event = 'purged');
  END IF;
  IF v_live > 0 THEN
    RAISE EXCEPTION 'install_proof_review: % install proof(s) are already in the evidence ledger, hashed with the review columns; nothing was changed', v_live;
  END IF;
  UPDATE public.evidence_integrity_tables
     SET mutable_columns = mutable_columns
           || ARRAY(SELECT c FROM unnest(ARRAY['is_verified', 'review_state']) c WHERE c <> ALL (mutable_columns)),
         set_once_columns = set_once_columns
           || ARRAY(SELECT c FROM unnest(ARRAY['verified_at', 'reviewed_by', 'reviewed_at', 'review_reason']) c WHERE c <> ALL (set_once_columns))
   WHERE table_name = 'install_proofs';
END $$;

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

DO $$
DECLARE v_generated "char"; v_expr text;
BEGIN
  SELECT a.attgenerated, pg_get_expr(d.adbin, d.adrelid) INTO v_generated, v_expr
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE a.attrelid = 'public.install_proofs'::regclass AND a.attname = 'is_verified' AND NOT a.attisdropped;
  IF v_generated IS DISTINCT FROM 's' THEN
    RAISE EXCEPTION 'install_proof_review: install_proofs.is_verified is expected to be a stored generated column';
  END IF;
  IF position('review_state' in v_expr) = 0 THEN
    ALTER TABLE public.install_proofs ALTER COLUMN is_verified SET EXPRESSION AS (photo_path IS NOT NULL AND photo_path <> '' AND installer_signature_data IS NOT NULL AND installer_signature_data <> '' AND review_state = 'verified');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.install_proof_review_on_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_require boolean;
BEGIN
  SELECT (settings ->> 'require_install_review')::boolean INTO v_require
    FROM public.dealer_profiles WHERE tenant_id = NEW.tenant_id;
  NEW.review_state := CASE WHEN v_require IS TRUE OR NEW.review_state = 'pending' THEN 'pending' ELSE 'verified' END;
  IF NEW.review_state = 'pending' THEN NEW.verified_at := NULL; END IF;
  NEW.reviewed_by := NULL;
  NEW.reviewed_at := NULL;
  NEW.review_reason := NULL;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_install_proof_review_on_insert ON public.install_proofs;
CREATE TRIGGER trg_install_proof_review_on_insert
  BEFORE INSERT ON public.install_proofs
  FOR EACH ROW EXECUTE FUNCTION public.install_proof_review_on_insert();

CREATE OR REPLACE FUNCTION public.install_proof_review_transition_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.review_state IS NOT DISTINCT FROM OLD.review_state THEN
    IF (NEW.verified_at, NEW.reviewed_by, NEW.reviewed_at, NEW.review_reason)
       IS DISTINCT FROM (OLD.verified_at, OLD.reviewed_by, OLD.reviewed_at, OLD.review_reason) THEN
      RAISE EXCEPTION 'install_proof_review: review fields change only with a review decision'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.review_state <> 'pending' OR NEW.review_state NOT IN ('verified', 'rejected') THEN
    RAISE EXCEPTION 'install_proof_review: % to % is not allowed', OLD.review_state, NEW.review_state
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.reviewed_by IS NULL OR NEW.reviewed_at IS NULL
     OR (NEW.review_state = 'verified' AND NEW.verified_at IS NULL)
     OR (NEW.review_state = 'rejected'
         AND (NEW.verified_at IS NOT NULL OR nullif(btrim(coalesce(NEW.review_reason, '')), '') IS NULL)) THEN
    RAISE EXCEPTION 'install_proof_review: a decision needs a reviewer and a time, a verified time to verify and a reason to reject'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_install_proof_review_transition ON public.install_proofs;
CREATE TRIGGER trg_install_proof_review_transition
  BEFORE UPDATE ON public.install_proofs
  FOR EACH ROW EXECUTE FUNCTION public.install_proof_review_transition_guard();

CREATE OR REPLACE FUNCTION public.review_install_proof(p_proof_id uuid, p_decision text, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid      uuid := (SELECT auth.uid());
  v_proof    public.install_proofs%ROWTYPE;
  v_reason   text := nullif(btrim(coalesce(p_reason, '')), '');
  v_target   text;
  v_verified boolean;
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
      RETURN jsonb_build_object('ok', true, 'replayed', true, 'review_state', v_proof.review_state,
        'is_verified', coalesce(v_proof.is_verified, false));
    END IF;
    RAISE EXCEPTION 'already_reviewed';
  END IF;
  IF v_target = 'verified' AND (coalesce(v_proof.photo_path, '') = '' OR coalesce(v_proof.installer_signature_data, '') = '') THEN
    RAISE EXCEPTION 'proof_incomplete';
  END IF;

  UPDATE public.install_proofs
     SET review_state = v_target,
         verified_at = CASE WHEN v_target = 'verified' THEN now() END,
         reviewed_by = v_uid, reviewed_at = now(), review_reason = v_reason
   WHERE id = v_proof.id
  RETURNING is_verified INTO v_verified;

  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES ('install_proof_' || v_target, 'vehicle', upper(btrim(v_proof.vehicle_vin)), v_proof.tenant_id::text, v_uid,
    jsonb_build_object('proof_id', v_proof.id, 'product_name', v_proof.product_name,
      'vehicle_instance_id', v_proof.vehicle_instance_id, 'reason', v_reason));

  RETURN jsonb_build_object('ok', true, 'replayed', false, 'review_state', v_target, 'is_verified', coalesce(v_verified, false));
END;
$$;

REVOKE ALL ON FUNCTION public.install_proof_review_on_insert() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.install_proof_review_transition_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.review_install_proof(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_install_proof(uuid, text, text) TO authenticated, service_role;
