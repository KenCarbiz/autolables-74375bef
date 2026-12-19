-- B: the APPLIED review (20261217130000) on the hosted table shape.
INSERT INTO public.tenants VALUES ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
INSERT INTO public.dealer_profiles VALUES ('11111111-1111-1111-1111-111111111111', '{}'), ('22222222-2222-2222-2222-222222222222', '{"require_install_review": true}');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
  ('22222222-2222-2222-2222-222222222222', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'service_manager'),
  ('22222222-2222-2222-2222-222222222222', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'third_party_vendor'),
  ('11111111-1111-1111-1111-111111111111', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'owner');
INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, photo_path, installer_signature_data, verified_at) VALUES
  ('f0000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'Legacy tint', 'p/0.jpg', 'sig', now());
\ir c.sql
INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, photo_path, installer_signature_data, verified_at) VALUES
  ('f0000000-0000-0000-0000-000000000009', '22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330899', 'Bug probe', 'p/9.jpg', 'sig', now());
SELECT pg_temp.ok((SELECT review_state = 'pending' AND is_verified FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000009'),
  'B1 bug reproduced: a pending proof still reads is_verified and clears its line');
SET ROLE authenticated;
SELECT pg_temp.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000009', 'verify')$$, 'is_verified');
RESET ROLE;
DO $$ BEGIN RAISE NOTICE 'PASS B2 bug reproduced: verify is refused on the generated column'; END $$;
-- Even without the generated column, the evidence guard refuses the review fields.
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET review_state = 'verified' WHERE id = 'f0000000-0000-0000-0000-000000000009'$$, 'evidence_append_only');

-- F: the fix.
\ir fix.sql
SELECT pg_temp.ok((SELECT review_state = 'verified' AND is_verified FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000000'), 'F1 existing proof still verified');
SELECT pg_temp.ok(public.line_cleared('11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'Legacy tint'), 'F1 existing proof still clears its line');
SELECT pg_temp.ok((SELECT NOT is_verified FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000009'), 'F2 the pending probe now reads unverified');

INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, photo_path, installer_signature_data, verified_at) VALUES
  ('f0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'Paint protection', 'p/1.jpg', 'sig', now()),
  ('f0000000-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Paint protection', 'p/2.jpg', 'sig', now()),
  ('f0000000-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Wheel locks', 'p/3.jpg', 'sig', now());
SELECT pg_temp.ok((SELECT review_state = 'verified' AND is_verified AND verified_at IS NOT NULL FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000001'), 'F3 setting off: unchanged');
SELECT pg_temp.ok((SELECT bool_and(review_state = 'pending' AND NOT is_verified AND verified_at IS NULL) FROM public.install_proofs
  WHERE id IN ('f0000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000003')), 'F4 setting on: lands pending and unverified');
SELECT pg_temp.ok(NOT public.line_cleared('22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Paint protection'), 'F4 pending never clears the line');

SET ROLE authenticated;
SELECT pg_temp.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
-- F5 a client with UPDATE rights cannot review directly, even with the flag set.
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET review_state = 'verified' WHERE id = 'f0000000-0000-0000-0000-000000000002'$$, 'only through review_install_proof');
SELECT set_config('install_proof.review', 'on', false);
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET review_state = 'verified', reviewed_at = now() WHERE id = 'f0000000-0000-0000-0000-000000000002'$$, 'only through review_install_proof');
SELECT set_config('install_proof.review', '', false);
-- F6 the vendor and another store's owner are refused.
SELECT pg_temp.as_user('dddddddd-dddd-dddd-dddd-dddddddddddd');
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000002', 'verify')$$, 'not_permitted');
SELECT pg_temp.as_user('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000002', 'verify')$$, 'not_permitted');
-- F7 verify and reject now record.
SELECT pg_temp.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000003', 'reject', ' ')$$, 'reason_required');
SELECT pg_temp.ok((public.review_install_proof('f0000000-0000-0000-0000-000000000002', 'verify')->>'review_state') = 'verified', 'F7 verify records');
SELECT pg_temp.ok((public.review_install_proof('f0000000-0000-0000-0000-000000000003', 'reject', 'Photo shows the wrong VIN')->>'review_state') = 'rejected', 'F7 reject records');
RESET ROLE;
SELECT pg_temp.ok(public.line_cleared('22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Paint protection'), 'F7 verified proof clears its line');
SELECT pg_temp.ok(NOT public.line_cleared('22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Wheel locks'), 'F7 rejected proof keeps its line blocked');
SELECT pg_temp.ok((SELECT reviewed_by = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' AND review_reason = 'Photo shows the wrong VIN' AND verified_at IS NULL AND NOT is_verified
  FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000003'), 'F7 reject records reviewer and reason');
SELECT pg_temp.ok((SELECT verified_at IS NOT NULL AND reviewed_at IS NOT NULL FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000002'), 'F7 verify stamps verified_at');
SELECT pg_temp.ok((SELECT count(*) FROM public.audit_log WHERE action IN ('install_proof_verified', 'install_proof_rejected')) = 2, 'F7 two audit rows');
SELECT pg_temp.ok(coalesce(current_setting('install_proof.review', true), '') = '', 'F7 the review flag does not outlive the call');

-- F8 a decision is final, even for the function owner; replay is a no-op.
SET ROLE authenticated;
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000003', 'verify')$$, 'already_reviewed');
SELECT pg_temp.ok((public.review_install_proof('f0000000-0000-0000-0000-000000000002', 'verify')->>'replayed') = 'true', 'F8 replay is a no-op');
RESET ROLE;
BEGIN;
SELECT set_config('install_proof.review', 'on', true);
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET review_state = 'verified', review_reason = 'x' WHERE id = 'f0000000-0000-0000-0000-000000000003'$$, 'is already set');
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET review_state = 'verified' WHERE id = 'f0000000-0000-0000-0000-000000000003'$$, 'rejected to verified');
ROLLBACK;

-- F9 the rest of the evidence guard still holds.
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET photo_path = 'p/x.jpg' WHERE id = 'f0000000-0000-0000-0000-000000000002'$$, 'cannot be changed');
SELECT pg_temp.expect_error($$DELETE FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000002'$$, 'cannot be deleted');
SELECT pg_temp.expect_error($$INSERT INTO public.install_proofs (tenant_id, vehicle_vin, is_verified) VALUES ('11111111-1111-1111-1111-111111111111', 'X', true)$$, 'non-DEFAULT');

-- F10 grants. (run.sh then checks that the rollback refuses here.)
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.review_install_proof(uuid, text, text)', 'EXECUTE'), 'F10 anon denied');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.install_proof_review_guard()', 'EXECUTE'), 'F10 guard not client-callable');
