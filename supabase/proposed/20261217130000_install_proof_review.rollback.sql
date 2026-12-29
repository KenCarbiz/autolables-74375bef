-- Rollback for 20261217130000_install_proof_review.sql (corrected 2026-12-20).
-- Apply in one transaction. Refuses, changing nothing, while any install
-- proof is pending or rejected (the old rule would clear its line) or is in
-- the evidence ledger (the old hash coverage would report it as changed).
-- With proofs on record, turn require_install_review off instead: the review
-- is inert while it is off.
DO $$
DECLARE v_open bigint := 0; v_live bigint := 0;
BEGIN
  LOCK TABLE public.install_proofs IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'install_proofs' AND column_name = 'review_state') THEN
    EXECUTE 'SELECT count(*) FROM public.install_proofs WHERE review_state <> ''verified''' INTO v_open;
  END IF;
  IF to_regclass('public.evidence_ledger') IS NOT NULL THEN
    SELECT count(*) INTO v_live FROM public.evidence_ledger e
     WHERE e.source_table = 'install_proofs' AND e.event <> 'purged'
       AND NOT EXISTS (SELECT 1 FROM public.evidence_ledger p
                        WHERE p.source_table = e.source_table AND p.source_id = e.source_id AND p.event = 'purged');
  END IF;
  IF v_open > 0 OR v_live > 0 THEN
    RAISE EXCEPTION 'install_proof_review rollback: % pending or rejected and % ledgered install proof(s); nothing was changed', v_open, v_live;
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_install_proof_review_transition ON public.install_proofs;
DROP FUNCTION IF EXISTS public.install_proof_review_transition_guard();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
              WHERE a.attrelid = 'public.install_proofs'::regclass AND a.attname = 'is_verified'
                AND position('review_state' in pg_get_expr(d.adbin, d.adrelid)) > 0) THEN
    ALTER TABLE public.install_proofs ALTER COLUMN is_verified SET EXPRESSION AS (photo_path IS NOT NULL AND photo_path <> '' AND installer_signature_data IS NOT NULL AND installer_signature_data <> '');
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.evidence_integrity_tables') IS NULL THEN RETURN; END IF;
  UPDATE public.evidence_integrity_tables
     SET mutable_columns = ARRAY(SELECT c FROM unnest(mutable_columns) WITH ORDINALITY u(c, n)
                                  WHERE c <> ALL (ARRAY['is_verified', 'review_state']) ORDER BY n),
         set_once_columns = ARRAY(SELECT c FROM unnest(set_once_columns) WITH ORDINALITY u(c, n)
                                   WHERE c <> ALL (ARRAY['verified_at', 'reviewed_by', 'reviewed_at', 'review_reason']) ORDER BY n)
   WHERE table_name = 'install_proofs';
END $$;

DROP FUNCTION IF EXISTS public.review_install_proof(uuid, text, text);
DROP TRIGGER IF EXISTS trg_install_proof_review_on_insert ON public.install_proofs;
DROP FUNCTION IF EXISTS public.install_proof_review_on_insert();
ALTER TABLE public.install_proofs DROP CONSTRAINT IF EXISTS install_proofs_review_state_check;
ALTER TABLE public.install_proofs
  DROP COLUMN IF EXISTS review_reason,
  DROP COLUMN IF EXISTS reviewed_at,
  DROP COLUMN IF EXISTS reviewed_by,
  DROP COLUMN IF EXISTS review_state;
