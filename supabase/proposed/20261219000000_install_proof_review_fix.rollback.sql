-- Rollback of 20261219000000_install_proof_review_fix.sql. Returns the table
-- and functions to exactly what 20261217130000 left (which cannot record a
-- review on the hosted table; see the fix's header). Refuses while any proof
-- carries a review decision, since the old expression would then mark a
-- pending or rejected proof as verified.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.install_proofs WHERE review_state <> 'verified') THEN
    RAISE EXCEPTION 'rollback refused: install proofs are pending or rejected; the old is_verified would clear their lines';
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_install_proof_review_guard ON public.install_proofs;
DROP FUNCTION IF EXISTS public.install_proof_review_guard();

UPDATE public.evidence_integrity_tables
   SET mutable_columns = array_remove(mutable_columns, 'review_state'),
       set_once_columns = (SELECT coalesce(array_agg(c ORDER BY c), '{}') FROM unnest(set_once_columns) c
                            WHERE c NOT IN ('reviewed_by', 'reviewed_at', 'review_reason', 'verified_at'))
 WHERE table_name = 'install_proofs';

ALTER TABLE public.install_proofs ALTER COLUMN is_verified SET EXPRESSION AS (
  photo_path IS NOT NULL AND photo_path <> '' AND installer_signature_data IS NOT NULL
  AND installer_signature_data <> '');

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
