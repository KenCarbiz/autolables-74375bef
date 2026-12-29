-- Behaviour of the corrected install proof review (20261217130000) on the
-- hosted table shape. Runs plain, and with the evidence guard (drizzle 0042
-- plus 20261207040000) when psql is given -v guarded=1.
\ir ../../proposed/20261217130000_install_proof_review.sql
\ir ../../proposed/20261217130000_install_proof_review.sql
SELECT pg_temp.ok((SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.install_proofs'::regclass
  AND tgname IN ('trg_install_proof_review_on_insert', 'trg_install_proof_review_transition')) = 2, 'H0 applies twice cleanly');
SELECT pg_temp.ok(position('review_state' in (SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d JOIN pg_attribute a
  ON a.attrelid = d.adrelid AND a.attnum = d.adnum WHERE d.adrelid = 'public.install_proofs'::regclass AND a.attname = 'is_verified')) > 0,
  'H0 is_verified rule includes review_state');

INSERT INTO public.dealer_profiles VALUES ('11111111-1111-1111-1111-111111111111', '{}'), ('22222222-2222-2222-2222-222222222222', '{"require_install_review": true}');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
  ('22222222-2222-2222-2222-222222222222', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'service_manager'),
  ('22222222-2222-2222-2222-222222222222', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'third_party_vendor'),
  ('22222222-2222-2222-2222-222222222222', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'inventory_manager'),
  ('11111111-1111-1111-1111-111111111111', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'owner');

-- R1 setting off (default): today's behaviour. A complete proof clears its line, an unsigned one does not.
INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, photo_path, installer_signature_data, verified_at) VALUES
  ('f0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'Paint protection', 'p/1.jpg', 'sig', now()),
  ('f0000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'Wheel locks', 'p/4.jpg', NULL, NULL);
SELECT pg_temp.ok((SELECT review_state = 'verified' AND is_verified AND verified_at IS NOT NULL FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000001'), 'R1 setting off: complete proof verified');
SELECT pg_temp.ok((SELECT review_state = 'verified' AND NOT is_verified FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000004'), 'R1 setting off: unsigned proof still not verified');

-- R2 setting on: lands pending and does not clear the line, even with a photo, a signature and a forged reviewer.
INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, photo_path, installer_signature_data, verified_at,
    review_state, reviewed_by, reviewed_at, review_reason) VALUES
  ('f0000000-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Paint protection', 'p/2.jpg', 'sig', now(),
    'verified', 'dddddddd-dddd-dddd-dddd-dddddddddddd', now(), 'self-approved'),
  ('f0000000-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Wheel locks', 'p/3.jpg', 'sig', now(),
    DEFAULT, NULL, NULL, NULL),
  ('f0000000-0000-0000-0000-000000000005', '22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Tint', 'p/5.jpg', NULL, NULL,
    DEFAULT, NULL, NULL, NULL);
SELECT pg_temp.ok((SELECT bool_and(review_state = 'pending' AND is_verified = false AND verified_at IS NULL
    AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_reason IS NULL)
  FROM public.install_proofs WHERE tenant_id = '22222222-2222-2222-2222-222222222222'), 'R2 setting on: lands pending, unverified, no reviewer');
SELECT pg_temp.ok(NOT public.line_cleared('22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Paint protection'), 'R2 pending never clears the line');
INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, photo_path, installer_signature_data, review_state) VALUES
  ('f0000000-0000-0000-0000-000000000006', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'Mats', 'p/6.jpg', 'sig', 'rejected');
SELECT pg_temp.ok((SELECT review_state = 'verified' FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000006'), 'R2 a decision cannot be inserted');

SET ROLE authenticated;
-- R3 permission: anonymous, the vendor, a role without can_approve_service_work, another store's owner.
SELECT pg_temp.as_user('');
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000002', 'verify')$$, 'not_authenticated');
SELECT pg_temp.as_user('dddddddd-dddd-dddd-dddd-dddddddddddd');
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000002', 'verify')$$, 'not_permitted');
SELECT pg_temp.as_user('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000002', 'verify')$$, 'not_permitted');
SELECT pg_temp.as_user('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000002', 'verify')$$, 'not_permitted');

-- R4 input: a bad decision, a reject without a reason, verifying a proof with no installer signature.
SELECT pg_temp.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000002', 'approve')$$, 'invalid_decision');
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000003', 'reject', '  ')$$, 'reason_required');
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000005', 'verify')$$, 'proof_incomplete');

-- R5 verify clears the line; reject keeps it blocked with the reason. Both go through the real guards.
SELECT pg_temp.ok((SELECT r->>'review_state' = 'verified' AND (r->>'is_verified')::boolean
  FROM public.review_install_proof('f0000000-0000-0000-0000-000000000002', 'verify') r), 'R5 verify');
SELECT pg_temp.ok((SELECT r->>'review_state' = 'rejected' AND NOT (r->>'is_verified')::boolean
  FROM public.review_install_proof('f0000000-0000-0000-0000-000000000003', 'reject', 'Photo shows the wrong VIN') r), 'R5 reject');
RESET ROLE;
SELECT pg_temp.ok(public.line_cleared('22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Paint protection'), 'R5 verified proof clears its line');
SELECT pg_temp.ok(NOT public.line_cleared('22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Wheel locks'), 'R5 rejected proof keeps its line blocked');
SELECT pg_temp.ok((SELECT reviewed_by = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' AND reviewed_at IS NOT NULL AND verified_at IS NOT NULL
  FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000002'), 'R5 verify records reviewer and verified time');
SELECT pg_temp.ok((SELECT reviewed_by = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' AND review_reason = 'Photo shows the wrong VIN' AND verified_at IS NULL
  FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000003'), 'R5 reject records reviewer and reason');
SELECT pg_temp.ok((SELECT count(*) FROM public.audit_log WHERE action IN ('install_proof_verified', 'install_proof_rejected')) = 2, 'R5 two audit rows');

-- R6 a decision is final; the same decision again is a no-op.
SET ROLE authenticated;
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000003', 'verify')$$, 'already_reviewed');
SELECT pg_temp.ok((public.review_install_proof('f0000000-0000-0000-0000-000000000002', 'verify')->>'replayed') = 'true', 'R6 replay is a no-op');
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM public.audit_log) = 2, 'R6 replay wrote nothing');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'install_proofs_review_state_check'), 'R6 review_state check constraint in place');

-- R7 a write that skips review_install_proof is refused by the transition guard.
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET review_state = 'rejected' WHERE id = 'f0000000-0000-0000-0000-000000000002'$$, 'verified to rejected is not allowed');
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET review_state = 'pending' WHERE id = 'f0000000-0000-0000-0000-000000000001'$$, 'verified to pending is not allowed');
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET review_reason = 'later note' WHERE id = 'f0000000-0000-0000-0000-000000000001'$$, 'only with a review decision');
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET verified_at = now() WHERE id = 'f0000000-0000-0000-0000-000000000003'$$, 'only with a review decision');
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET review_state = 'verified', verified_at = now() WHERE id = 'f0000000-0000-0000-0000-000000000005'$$, 'needs a reviewer');
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET review_state = 'rejected', reviewed_by = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', reviewed_at = now() WHERE id = 'f0000000-0000-0000-0000-000000000005'$$, 'reason to reject');
SELECT pg_temp.expect_error($$UPDATE public.install_proofs SET is_verified = true WHERE id = 'f0000000-0000-0000-0000-000000000003'$$, 'is_verified');
UPDATE public.install_proofs SET vehicle_instance_id = gen_random_uuid(), vehicle_instance_link = 'backfill' WHERE id IN ('f0000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000003');
SELECT pg_temp.ok((SELECT count(*) FROM public.install_proofs WHERE vehicle_instance_link = 'backfill') = 2, 'R7 episode link still writable on reviewed proofs');

-- R8 grants.
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.review_install_proof(uuid, text, text)', 'EXECUTE'), 'R8 anon cannot review');
SELECT pg_temp.ok(has_function_privilege('authenticated', 'public.review_install_proof(uuid, text, text)', 'EXECUTE'), 'R8 signed-in can call (role checked inside)');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.install_proof_review_on_insert()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.install_proof_review_transition_guard()', 'EXECUTE'), 'R8 trigger functions not client-callable');
