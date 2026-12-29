-- Plain (no evidence registry): proofs recorded before the review keep their state, and the rollback restores the old rule.
INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, photo_path, installer_signature_data, verified_at) VALUES
  ('f0000000-0000-0000-0000-0000000000b1', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'Legacy tint', 'p/b1.jpg', 'sig', now()),
  ('f0000000-0000-0000-0000-0000000000b2', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'Legacy locks', 'p/b2.jpg', NULL, NULL);
\ir ../../proposed/20261217130000_install_proof_review.sql
SELECT pg_temp.ok((SELECT bool_and(review_state = 'verified') AND bool_and(is_verified = (id = 'f0000000-0000-0000-0000-0000000000b1'))
  FROM public.install_proofs), 'P1 existing proofs read verified, is_verified unchanged');
SELECT pg_temp.ok(public.line_cleared('11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'Legacy tint'), 'P1 existing verified proof still clears its line');
\ir ../../proposed/20261217130000_install_proof_review.rollback.sql
SELECT pg_temp.ok(to_regprocedure('public.review_install_proof(uuid, text, text)') IS NULL
  AND to_regprocedure('public.install_proof_review_transition_guard()') IS NULL
  AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'install_proofs' AND column_name = 'review_state')
  AND (SELECT bool_and(is_verified = (id = 'f0000000-0000-0000-0000-0000000000b1')) FROM public.install_proofs), 'P2 rollback removes all and keeps is_verified');
