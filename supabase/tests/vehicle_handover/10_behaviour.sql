-- Behaviour of the PROPOSED record_vehicle_handover (20261217110000).
\ir ../../proposed/20261217110000_record_vehicle_handover.sql

CREATE FUNCTION pg_temp.expect_error(sql text, needle text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
  RAISE EXCEPTION 'FAIL expected error containing "%": %', needle, sql;
EXCEPTION WHEN raise_exception OR check_violation OR insufficient_privilege THEN
  IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
  IF position(needle in SQLERRM) = 0 THEN RAISE EXCEPTION 'FAIL wrong error "%" for %', SQLERRM, sql; END IF;
  RAISE NOTICE 'PASS refused: %', needle;
END $$;
CREATE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;
CREATE FUNCTION pg_temp.as_user(u text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('test.uid', u, false) $$;

-- T1 synthetic store, T2 another store. a = sales_manager, s = salesperson, f = finance, o = owner of T2.
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
  ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'sales_manager'),
  ('11111111-1111-1111-1111-111111111111', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'salesperson'),
  ('11111111-1111-1111-1111-111111111111', 'ffffffff-ffff-ffff-ffff-ffffffffffff', 'finance'),
  ('22222222-2222-2222-2222-222222222222', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'owner');
INSERT INTO public.tenant_members (tenant_id, user_id, role, accepted_at) VALUES
  ('11111111-1111-1111-1111-111111111111', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'owner', NULL);
INSERT INTO public.vehicle_instances (id, tenant_id, vin) VALUES
  ('e0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815');
INSERT INTO public.vehicle_files (tenant_id, vin) VALUES
  ('11111111-1111-1111-1111-111111111111', '5n1dl1fs0tc330815'),
  ('22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330815');
-- A1 signed, current episode. Lineage: A0 (superseded) -> A1.
INSERT INTO public.addendums (id, tenant_id, vehicle_vin, status, customer_signed_at, revised_from_id, vehicle_instance_id) VALUES
  ('a0000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'signed', now() - interval '2 days', NULL, 'e0000000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'signed', now() - interval '1 day', 'a0000000-0000-0000-0000-000000000000', 'e0000000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'draft', NULL, NULL, 'e0000000-0000-0000-0000-000000000001');
INSERT INTO public.deal_versions VALUES
  ('b0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'a0000000-0000-0000-0000-000000000000', 1),
  ('b0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'a0000000-0000-0000-0000-000000000000', 2);
INSERT INTO public.addendum_signings (deal_version_id, signer_type) VALUES ('b0000000-0000-0000-0000-000000000001', 'customer');
INSERT INTO public.vehicle_delivery_clearance (tenant_id, vin, state, vehicle_instance_id) VALUES
  ('11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'blocked_failed_items', 'e0000000-0000-0000-0000-000000000001');

SET ROLE authenticated;
-- H0: the current client path (plain UPDATE on a signed addendum) is refused, as on the hosted DB.
SELECT pg_temp.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
SELECT pg_temp.expect_error($$UPDATE public.addendums SET delivered_at = now() WHERE id = 'a0000000-0000-0000-0000-000000000001'$$, 'immutable');

-- H1 permission: anonymous, salesperson, unaccepted owner, other store's owner.
SELECT pg_temp.as_user('');
SELECT pg_temp.expect_error($$SELECT public.record_vehicle_handover('a0000000-0000-0000-0000-000000000001', 'R-1')$$, 'not_authenticated');
SELECT pg_temp.as_user('dddddddd-dddd-dddd-dddd-dddddddddddd');
SELECT pg_temp.expect_error($$SELECT public.record_vehicle_handover('a0000000-0000-0000-0000-000000000001', 'R-1')$$, 'not_permitted');
SELECT pg_temp.as_user('cccccccc-cccc-cccc-cccc-cccccccccccc');
SELECT pg_temp.expect_error($$SELECT public.record_vehicle_handover('a0000000-0000-0000-0000-000000000001', 'R-1')$$, 'not_permitted');
SELECT pg_temp.as_user('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
SELECT pg_temp.expect_error($$SELECT public.record_vehicle_handover('a0000000-0000-0000-0000-000000000001', 'R-1')$$, 'not_permitted');
SELECT pg_temp.expect_error($$SELECT public.record_vehicle_handover('a0000000-0000-0000-0000-00000000dead', 'R-1')$$, 'not_permitted');

-- H2 receipt, unsigned, superseded revision.
SELECT pg_temp.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
SELECT pg_temp.expect_error($$SELECT public.record_vehicle_handover('a0000000-0000-0000-0000-000000000001', '   ')$$, 'receipt_required');
SELECT pg_temp.expect_error($$SELECT public.record_vehicle_handover('a0000000-0000-0000-0000-000000000001', repeat('x', 201))$$, 'receipt_required');
SELECT pg_temp.expect_error($$SELECT public.record_vehicle_handover('a0000000-0000-0000-0000-000000000002', 'R-1')$$, 'not_signed');
SELECT pg_temp.expect_error($$SELECT public.record_vehicle_handover('a0000000-0000-0000-0000-000000000000', 'R-1')$$, 'superseded_revision');

-- H3 consent: newest deal version (v2) has no customer signing.
SELECT pg_temp.expect_error($$SELECT public.record_vehicle_handover('a0000000-0000-0000-0000-000000000001', 'R-1')$$, 'reconsent_required');
RESET ROLE;
INSERT INTO public.addendum_signings (deal_version_id, signer_type) VALUES ('b0000000-0000-0000-0000-000000000002', 'cobuyer');
SET ROLE authenticated;
SELECT pg_temp.expect_error($$SELECT public.record_vehicle_handover('a0000000-0000-0000-0000-000000000001', 'R-1')$$, 'reconsent_required');
RESET ROLE;
INSERT INTO public.addendum_signings (deal_version_id, signer_type) VALUES ('b0000000-0000-0000-0000-000000000002', 'customer');
SET ROLE authenticated;

-- H4 clearance: blocked, then cleared for another episode.
SELECT pg_temp.expect_error($$SELECT public.record_vehicle_handover('a0000000-0000-0000-0000-000000000001', 'R-1')$$, 'clearance_not_met');
RESET ROLE;
UPDATE public.vehicle_delivery_clearance SET state = 'cleared_for_delivery', vehicle_instance_id = 'e0000000-0000-0000-0000-0000000000ff';
SET ROLE authenticated;
SELECT pg_temp.expect_error($$SELECT public.record_vehicle_handover('a0000000-0000-0000-0000-000000000001', 'R-1')$$, 'clearance_not_met');

-- H5 closed episode: the addendum's episode is no longer active.
RESET ROLE;
UPDATE public.vehicle_delivery_clearance SET vehicle_instance_id = 'e0000000-0000-0000-0000-000000000001';
UPDATE public.vehicle_instances SET status = 'closed';
SET ROLE authenticated;
SELECT pg_temp.expect_error($$SELECT public.record_vehicle_handover('a0000000-0000-0000-0000-000000000001', 'R-1')$$, 'episode_closed');
RESET ROLE;
UPDATE public.vehicle_instances SET status = 'active';
SET ROLE authenticated;
SELECT pg_temp.ok((SELECT count(*) FROM public.addendums WHERE delivered_at IS NOT NULL) = 0, 'H1-H5 nothing delivered by refused calls');

-- H6 success: stamps the server actor, marks only this tenant's file, audits once.
SELECT pg_temp.ok((public.record_vehicle_handover('a0000000-0000-0000-0000-000000000001', ' R-1 ')->>'replayed') = 'false', 'H6 handover recorded');
RESET ROLE;
SELECT pg_temp.ok((SELECT delivered_by FROM public.addendums WHERE id = 'a0000000-0000-0000-0000-000000000001') = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'H6 delivered_by is auth.uid()');
SELECT pg_temp.ok((SELECT deal_status FROM public.vehicle_files WHERE tenant_id = '11111111-1111-1111-1111-111111111111') = 'delivered', 'H6 own vehicle file delivered (case-insensitive VIN)');
SELECT pg_temp.ok((SELECT deal_status FROM public.vehicle_files WHERE tenant_id = '22222222-2222-2222-2222-222222222222') = 'signed', 'H6 other store untouched');
SELECT pg_temp.ok((SELECT count(*) FROM public.audit_log WHERE action = 'vehicle_handover_recorded'
  AND details->>'receipt_ref' = 'R-1' AND details->>'deal_version_no' = '2') = 1, 'H6 one audit row with receipt and version');
SELECT pg_temp.ok(current_setting('app.allow_lifecycle_update', true) IS DISTINCT FROM 'on', 'H6 lifecycle bypass not left on');

-- H7 replay: finance replays, nothing changes.
SET ROLE authenticated;
SELECT pg_temp.as_user('ffffffff-ffff-ffff-ffff-ffffffffffff');
SELECT pg_temp.ok((public.record_vehicle_handover('a0000000-0000-0000-0000-000000000001', 'R-2')->>'replayed') = 'true', 'H7 replay returns replayed');
RESET ROLE;
SELECT pg_temp.ok((SELECT delivered_by FROM public.addendums WHERE id = 'a0000000-0000-0000-0000-000000000001') = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  AND (SELECT count(*) FROM public.audit_log) = 1, 'H7 replay changed nothing');

-- H8 grants: anon cannot execute; the role helper is not callable by clients.
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.record_vehicle_handover(uuid, text)', 'EXECUTE'), 'H8 anon denied');
SELECT pg_temp.ok(has_function_privilege('authenticated', 'public.record_vehicle_handover(uuid, text)', 'EXECUTE'), 'H8 authenticated allowed');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.vehicle_handover_role(uuid)', 'EXECUTE'), 'H8 helper not client-callable');

-- H9 rollback removes both functions.
\ir ../../proposed/20261217110000_record_vehicle_handover.rollback.sql
SELECT pg_temp.ok(to_regprocedure('public.record_vehicle_handover(uuid, text)') IS NULL
  AND to_regprocedure('public.vehicle_handover_role(uuid)') IS NULL, 'H9 rollback drops functions');
