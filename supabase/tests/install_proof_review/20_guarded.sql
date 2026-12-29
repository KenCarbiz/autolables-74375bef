-- With the evidence guard only (-v guarded=1): the registry, the ledger and the guard after reviews.
SELECT pg_temp.ok((SELECT mutable_columns @> ARRAY['is_verified', 'review_state']
    AND set_once_columns @> ARRAY['verified_at', 'reviewed_by', 'reviewed_at', 'review_reason']
    AND cardinality(mutable_columns) = 2 AND cardinality(set_once_columns) = 4
  FROM public.evidence_integrity_tables WHERE table_name = 'install_proofs'), 'G1 review columns registered once');
SELECT pg_temp.ok((SELECT count(*) FROM public.evidence_ledger WHERE source_table = 'install_proofs') = 6, 'G2 every proof is in the ledger');
SELECT pg_temp.as_user('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');
SELECT pg_temp.ok((SELECT (v->>'ok')::boolean AND (v->>'intact')::int = 3 AND (v->>'changed')::int = 0
  FROM public.evidence_verify_ledger('22222222-2222-2222-2222-222222222222') v), 'G2 reviewed store ledger verifies intact');
SELECT pg_temp.as_user('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
SELECT pg_temp.ok((SELECT (v->>'ok')::boolean AND (v->>'intact')::int = 3
  FROM public.evidence_verify_ledger('11111111-1111-1111-1111-111111111111') v), 'G2 other store ledger verifies intact');
SELECT pg_temp.as_user('');
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET product_name = 'Something else' WHERE id = 'f0000000-0000-0000-0000-000000000002'$$, 'records cannot be changed');
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET photo_path = 'p/other.jpg' WHERE id = 'f0000000-0000-0000-0000-000000000003'$$, 'records cannot be changed');
SELECT pg_temp.expect_error($$DELETE FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000003'$$, 'records cannot be deleted');
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET reviewed_by = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' WHERE id = 'f0000000-0000-0000-0000-000000000003'$$, 'reviewed_by is already set');

-- G3 the rollback refuses while proofs are on record, and changes nothing.
\set ON_ERROR_STOP 0
BEGIN;
\ir ../../proposed/20261217130000_install_proof_review.rollback.sql
COMMIT;
\set ON_ERROR_STOP 1
SELECT pg_temp.ok(to_regprocedure('public.review_install_proof(uuid, text, text)') IS NOT NULL
  AND (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.install_proofs'::regclass AND tgname LIKE 'trg_install_proof_review%') = 2
  AND (SELECT cardinality(mutable_columns) = 2 FROM public.evidence_integrity_tables WHERE table_name = 'install_proofs'),
  'G3 refused rollback left everything in place');
