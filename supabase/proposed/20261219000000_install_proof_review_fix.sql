-- PROPOSED, not applied. Repairs the APPLIED install proof review
-- (20261217130000), which can never record a decision on the hosted table:
--
--   1. install_proofs.is_verified is a GENERATED column (photo + signature).
--      review_install_proof sets it in an UPDATE, which Postgres refuses, and
--      the insert trigger's "is_verified := false" is ignored, so a pending
--      proof still reads verified and clears its installed line.
--   2. install_proofs is registered in evidence_integrity_tables with no
--      changeable columns, so trg_evidence_append_only refuses any UPDATE.
--
-- Hosted on Dec 19 2026: 0 install_proofs rows and require_install_review off
-- for every dealer, so nothing has been mis-gated yet.
--
-- The repair:
--   * is_verified also requires review_state = 'verified'. Every reader
--     (installs_block_finalize, get_ready_installs_unverified,
--     sweep_getready_install_safety_net, record_getready_install_proof) keeps
--     reading is_verified, so pending and rejected proofs never clear a line.
--     Existing rows default to 'verified', so their value does not change.
--   * The evidence registry lets review_state change and lets reviewed_by,
--     reviewed_at, review_reason and verified_at be filled once.
--   * A new BEFORE UPDATE trigger allows those five columns to change only
--     inside review_install_proof (a transaction-local flag that only the
--     function owner can make count) and only from pending to verified or
--     rejected. A client with UPDATE rights cannot review a proof directly.
--   * review_install_proof no longer writes is_verified.
-- Needs Postgres 17 (ALTER COLUMN ... SET EXPRESSION); hosted runs 17.6.
-- Rollback: 20261219000000_install_proof_review_fix.rollback.sql.

DO $$
BEGIN
  IF to_regprocedure('public.review_install_proof(uuid, text, text)') IS NULL THEN
    RAISE EXCEPTION 'precheck: install proof review (20261217130000) is not applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.evidence_integrity_tables WHERE table_name = 'install_proofs') THEN
    RAISE EXCEPTION 'precheck: install_proofs is not registered in evidence_integrity_tables';
  END IF;
  IF (SELECT attgenerated FROM pg_attribute
       WHERE attrelid = 'public.install_proofs'::regclass AND attname = 'is_verified' AND NOT attisdropped) IS DISTINCT FROM 's' THEN
    RAISE EXCEPTION 'precheck: install_proofs.is_verified is not a stored generated column';
  END IF;
END $$;

ALTER TABLE public.install_proofs ALTER COLUMN is_verified SET EXPRESSION AS (
  photo_path IS NOT NULL AND photo_path <> '' AND installer_signature_data IS NOT NULL
  AND installer_signature_data <> '' AND review_state = 'verified');

UPDATE public.evidence_integrity_tables
   SET mutable_columns = (SELECT array_agg(DISTINCT c ORDER BY c) FROM unnest(mutable_columns || ARRAY['review_state']) c),
       set_once_columns = (SELECT array_agg(DISTINCT c ORDER BY c)
                             FROM unnest(set_once_columns || ARRAY['reviewed_by', 'reviewed_at', 'review_reason', 'verified_at']) c)
 WHERE table_name = 'install_proofs';

CREATE OR REPLACE FUNCTION public.install_proof_review_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF (NEW.review_state, NEW.reviewed_by, NEW.reviewed_at, NEW.review_reason, NEW.verified_at)
     IS NOT DISTINCT FROM (OLD.review_state, OLD.reviewed_by, OLD.reviewed_at, OLD.review_reason, OLD.verified_at) THEN
    RETURN NEW;
  END IF;
  -- current_user is the function owner inside review_install_proof (SECURITY
  -- DEFINER); a client that sets the flag itself still runs as its own role.
  IF coalesce(current_setting('install_proof.review', true), '') <> 'on'
     OR current_user IN ('anon', 'authenticated', 'sandbox_exec') THEN
    RAISE EXCEPTION 'install_proof_review: review fields change only through review_install_proof'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.review_state <> 'pending' OR NEW.review_state NOT IN ('verified', 'rejected') THEN
    RAISE EXCEPTION 'install_proof_review: % to % is not a review decision', OLD.review_state, NEW.review_state
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_install_proof_review_guard ON public.install_proofs;
CREATE TRIGGER trg_install_proof_review_guard
  BEFORE UPDATE ON public.install_proofs
  FOR EACH ROW EXECUTE FUNCTION public.install_proof_review_guard();

CREATE OR REPLACE FUNCTION public.install_proof_review_on_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_require boolean;
BEGIN
  SELECT (settings ->> 'require_install_review')::boolean INTO v_require
    FROM public.dealer_profiles WHERE tenant_id = NEW.tenant_id;
  IF v_require IS TRUE THEN
    NEW.review_state := 'pending';
    NEW.verified_at := NULL;
    NEW.reviewed_by := NULL;
    NEW.reviewed_at := NULL;
    NEW.review_reason := NULL;
  END IF;
  RETURN NEW;
END;
$$;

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

  PERFORM set_config('install_proof.review', 'on', true);
  UPDATE public.install_proofs
     SET review_state = v_target,
         verified_at = CASE WHEN v_target = 'verified' THEN now() END,
         reviewed_by = v_uid, reviewed_at = now(), review_reason = v_reason
   WHERE id = v_proof.id;
  PERFORM set_config('install_proof.review', '', true);

  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES ('install_proof_' || v_target, 'vehicle', upper(btrim(v_proof.vehicle_vin)), v_proof.tenant_id::text, v_uid,
    jsonb_build_object('proof_id', v_proof.id, 'product_name', v_proof.product_name,
      'vehicle_instance_id', v_proof.vehicle_instance_id, 'reason', v_reason));

  RETURN jsonb_build_object('ok', true, 'replayed', false, 'review_state', v_target);
END;
$$;

REVOKE ALL ON FUNCTION public.install_proof_review_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.install_proof_review_on_insert() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.review_install_proof(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_install_proof(uuid, text, text) TO authenticated, service_role;
