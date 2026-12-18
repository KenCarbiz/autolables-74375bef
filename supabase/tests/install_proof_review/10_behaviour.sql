-- Behaviour of the PROPOSED install proof review (20261217130000).
-- A legacy proof exists before the migration, as on the hosted table.
INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, verified_at, is_verified) VALUES
  ('f0000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'Legacy tint', now(), true);
\ir ../../proposed/20261217130000_install_proof_review.sql

CREATE FUNCTION pg_temp.expect_error(sql text, needle text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
  RAISE EXCEPTION 'FAIL expected error containing "%": %', needle, sql;
EXCEPTION WHEN raise_exception OR insufficient_privilege OR check_violation THEN
  IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
  IF position(needle in SQLERRM) = 0 THEN RAISE EXCEPTION 'FAIL wrong error "%" for %', SQLERRM, sql; END IF;
  RAISE NOTICE 'PASS refused: %', needle;
END $$;
CREATE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;
CREATE FUNCTION pg_temp.as_user(u text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('test.uid', u, false) $$;

SELECT pg_temp.ok((SELECT review_state FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000000') = 'verified', 'R0 existing proof reads verified');

-- R1 setting off (default): a new proof keeps today's behaviour.
INSERT INTO public.dealer_profiles VALUES ('11111111-1111-1111-1111-111111111111', '{}'), ('22222222-2222-2222-2222-222222222222', '{"require_install_review": true}');
INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, verified_at, is_verified) VALUES
  ('f0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'Paint protection', now(), true);
SELECT pg_temp.ok((SELECT review_state = 'verified' AND is_verified FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000001'), 'R1 setting off: unchanged');

-- R2 setting on: the vendor's stamp is cleared and the proof waits for review.
INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, verified_at, is_verified) VALUES
  ('f0000000-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Paint protection', now(), true),
  ('f0000000-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Wheel locks', now(), true);
SELECT pg_temp.ok((SELECT bool_and(review_state = 'pending' AND is_verified = false AND verified_at IS NULL) FROM public.install_proofs WHERE tenant_id = '22222222-2222-2222-2222-222222222222'), 'R2 setting on: lands pending');
SELECT pg_temp.ok(NOT public.line_cleared('22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Paint protection'), 'R2 pending never clears the line');

INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
  ('22222222-2222-2222-2222-222222222222', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'service_manager'),
  ('22222222-2222-2222-2222-222222222222', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'third_party_vendor'),
  ('22222222-2222-2222-2222-222222222222', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'inventory_manager'),
  ('11111111-1111-1111-1111-111111111111', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'owner');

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

-- R4 input: a bad decision, a reject without a reason.
SELECT pg_temp.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000002', 'approve')$$, 'invalid_decision');
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000003', 'reject', '  ')$$, 'reason_required');

-- R5 verify clears the line; reject keeps it blocked with the reason.
SELECT pg_temp.ok((public.review_install_proof('f0000000-0000-0000-0000-000000000002', 'verify')->>'review_state') = 'verified', 'R5 verify');
SELECT pg_temp.ok((public.review_install_proof('f0000000-0000-0000-0000-000000000003', 'reject', 'Photo shows the wrong VIN')->>'review_state') = 'rejected', 'R5 reject');
RESET ROLE;
SELECT pg_temp.ok(public.line_cleared('22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Paint protection'), 'R5 verified proof clears its line');
SELECT pg_temp.ok(NOT public.line_cleared('22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Wheel locks'), 'R5 rejected proof keeps its line blocked');
SELECT pg_temp.ok((SELECT reviewed_by = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' AND review_reason = 'Photo shows the wrong VIN' AND verified_at IS NULL
  FROM public.install_proofs WHERE id = 'f0000000-0000-0000-0000-000000000003'), 'R5 reject records reviewer and reason');
SELECT pg_temp.ok((SELECT count(*) FROM public.audit_log WHERE action IN ('install_proof_verified', 'install_proof_rejected')) = 2, 'R5 two audit rows');

-- R6 a decision is final; the same decision again is a no-op.
SET ROLE authenticated;
SELECT pg_temp.expect_error($$SELECT public.review_install_proof('f0000000-0000-0000-0000-000000000003', 'verify')$$, 'already_reviewed');
SELECT pg_temp.ok((public.review_install_proof('f0000000-0000-0000-0000-000000000002', 'verify')->>'replayed') = 'true', 'R6 replay is a no-op');
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM public.audit_log) = 2, 'R6 replay wrote nothing');
SELECT pg_temp.expect_error($$INSERT INTO public.install_proofs (tenant_id, review_state) VALUES ('11111111-1111-1111-1111-111111111111', 'approved')$$, 'review_state_check');

-- R7 grants and rollback.
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.review_install_proof(uuid, text, text)', 'EXECUTE'), 'R7 anon denied');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.install_proof_review_on_insert()', 'EXECUTE'), 'R7 trigger fn not client-callable');
\ir ../../proposed/20261217130000_install_proof_review.rollback.sql
SELECT pg_temp.ok(to_regprocedure('public.review_install_proof(uuid, text, text)') IS NULL
  AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'install_proofs' AND column_name = 'review_state'), 'R7 rollback removes all');
