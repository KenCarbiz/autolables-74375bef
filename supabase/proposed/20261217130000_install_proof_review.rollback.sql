-- Rollback for 20261217130000_install_proof_review.sql. A proof still pending
-- or rejected keeps is_verified = false, so it keeps blocking its installed
-- line; review the list below before dropping the columns.
--   SELECT id, tenant_id, vehicle_vin, product_name, review_state
--     FROM public.install_proofs WHERE review_state <> 'verified';
DROP FUNCTION IF EXISTS public.review_install_proof(uuid, text, text);
DROP TRIGGER IF EXISTS trg_install_proof_review_on_insert ON public.install_proofs;
DROP FUNCTION IF EXISTS public.install_proof_review_on_insert();
ALTER TABLE public.install_proofs DROP CONSTRAINT IF EXISTS install_proofs_review_state_check;
ALTER TABLE public.install_proofs
  DROP COLUMN IF EXISTS review_reason,
  DROP COLUMN IF EXISTS reviewed_at,
  DROP COLUMN IF EXISTS reviewed_by,
  DROP COLUMN IF EXISTS review_state;
