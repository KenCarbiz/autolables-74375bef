-- Guarded: a proof already in the ledger before the review is applied. The migration must refuse and change nothing.
INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, photo_path, installer_signature_data, verified_at) VALUES
  ('f0000000-0000-0000-0000-0000000000a1', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330899', 'Legacy tint', 'p/a1.jpg', 'sig', now());
\set ON_ERROR_STOP 0
BEGIN;
\ir ../../proposed/20261217130000_install_proof_review.sql
COMMIT;
\set ON_ERROR_STOP 1
SELECT pg_temp.ok((SELECT mutable_columns = '{}' AND set_once_columns = '{}' FROM public.evidence_integrity_tables WHERE table_name = 'install_proofs')
  AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'install_proofs' AND column_name = 'review_state')
  AND to_regprocedure('public.review_install_proof(uuid, text, text)') IS NULL, 'L1 refused: registry, columns and functions untouched');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES ('11111111-1111-1111-1111-111111111111', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'owner');
SELECT pg_temp.as_user('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
SELECT pg_temp.ok((SELECT (v->>'ok')::boolean AND (v->>'intact')::int = 1 FROM public.evidence_verify_ledger('11111111-1111-1111-1111-111111111111') v), 'L1 existing proof still verifies intact');
