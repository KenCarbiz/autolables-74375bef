-- Both modes: apply, roll back on an empty table, apply again.
\ir ../../proposed/20261217130000_install_proof_review.sql
\ir ../../proposed/20261217130000_install_proof_review.rollback.sql
SELECT pg_temp.ok(to_regprocedure('public.review_install_proof(uuid, text, text)') IS NULL
  AND to_regprocedure('public.install_proof_review_on_insert()') IS NULL
  AND to_regprocedure('public.install_proof_review_transition_guard()') IS NULL
  AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'install_proofs'
                   AND column_name IN ('review_state', 'reviewed_by', 'reviewed_at', 'review_reason'))
  AND (SELECT is_generated = 'ALWAYS' AND position('review_state' in generation_expression) = 0
         FROM information_schema.columns WHERE table_name = 'install_proofs' AND column_name = 'is_verified'),
  'B1 rollback removes all and restores the generated rule');
\if :guarded
SELECT pg_temp.ok((SELECT mutable_columns = '{}' AND set_once_columns = '{}' FROM public.evidence_integrity_tables WHERE table_name = 'install_proofs'), 'B1 rollback restores the registry');
\endif
\ir ../../proposed/20261217130000_install_proof_review.sql
SELECT pg_temp.ok(to_regprocedure('public.review_install_proof(uuid, text, text)') IS NOT NULL, 'B2 re-applies after rollback');
