-- Behaviour of the PROPOSED Get Ready delivery tracking (20261220120000).
\ir ../../proposed/20261220120000_getready_notification_deliveries.sql
\ir ../../proposed/20261220120000_getready_notification_deliveries.sql

CREATE FUNCTION pg_temp.expect_error(sql text, needle text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
  RAISE EXCEPTION 'FAIL expected error containing "%": %', needle, sql;
EXCEPTION WHEN raise_exception OR insufficient_privilege OR check_violation OR unique_violation THEN
  IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
  IF position(needle in SQLERRM) = 0 THEN RAISE EXCEPTION 'FAIL wrong error "%" for %', SQLERRM, sql; END IF;
  RAISE NOTICE 'PASS refused: %', needle;
END $$;
CREATE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;
CREATE FUNCTION pg_temp.claim(wo uuid, dept text, email text, attempt uuid DEFAULT 'a0000000-0000-0000-0000-000000000001')
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.getready_delivery_claim('11111111-1111-1111-1111-111111111111', '5n1dl1fs0tc330815', wo, attempt, dept, email, NULL, 'Detail', NULL) $$;

INSERT INTO public.dept_signoff_tokens (id, tenant_id, vin, purpose, token) VALUES
  ('b0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'get_ready', 'tok-a'),
  ('b0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'get_ready', 'tok-b'),
  ('b0000000-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330899', 'get_ready', 'tok-c'),
  ('b0000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'detail_signoff', 'tok-d');

-- D1 a claim records one sending row with a stable key, a masked hint and the active episode; no address is stored.
SELECT pg_temp.ok((SELECT (r->>'claimed')::boolean AND r->>'state' = 'claimed' AND r->>'recipient_hint' = 'b***@example.com'
    AND r->>'recipient_key' = 'email:' || encode(sha256(convert_to('bob@example.com', 'UTF8')), 'hex')
  FROM pg_temp.claim('b0000000-0000-0000-0000-000000000001', 'detail', 'Bob@Example.com') r), 'D1 claim returns key and masked hint');
SELECT pg_temp.ok((SELECT count(*) = 1 AND bool_and(status = 'sending' AND vin = '5N1DL1FS0TC330815'
    AND vehicle_instance_id = '99999999-9999-9999-9999-999999999999' AND recipient_label = 'Detail')
  FROM public.getready_notification_deliveries), 'D1 one sending row on the active episode');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.getready_notification_deliveries d WHERE to_jsonb(d)::text ILIKE '%bob@example.com%'), 'D1 the address is not stored');

-- D2 a replay while the first send is in flight does not claim again.
SELECT pg_temp.ok((SELECT r->>'state' = 'in_flight' AND NOT (r->>'claimed')::boolean
  FROM pg_temp.claim('b0000000-0000-0000-0000-000000000001', 'detail', 'bob@example.com') r), 'D2 concurrent replay is in_flight');

-- D3 finish records the outcome once; afterwards the recipient reads already_sent, whatever the spelling.
SELECT pg_temp.ok(public.getready_delivery_finish((SELECT id FROM public.getready_notification_deliveries LIMIT 1), true, 200), 'D3 finish sent');
SELECT pg_temp.ok(NOT public.getready_delivery_finish((SELECT id FROM public.getready_notification_deliveries LIMIT 1), false, 500, 'late'), 'D3 a second finish changes nothing');
SELECT pg_temp.ok((SELECT status = 'sent' AND provider_status = 200 AND error IS NULL AND finished_at IS NOT NULL
  FROM public.getready_notification_deliveries LIMIT 1), 'D3 row reads sent');
SELECT pg_temp.ok((SELECT r->>'state' = 'already_sent' FROM pg_temp.claim('b0000000-0000-0000-0000-000000000001', 'detail', '  BOB@example.COM ') r), 'D3 replay after success is already_sent');

-- D4 a failed send does not block a retry; the retry is a new row.
SELECT pg_temp.ok((SELECT r->>'state' = 'claimed' FROM pg_temp.claim('b0000000-0000-0000-0000-000000000001', 'detail', 'ann@example.com') r), 'D4 claim ann');
SELECT pg_temp.ok(public.getready_delivery_finish((SELECT id FROM public.getready_notification_deliveries WHERE recipient_hint = 'a***@example.com'), false, 503, 'mail_transport_disabled'), 'D4 finish failed');
SELECT pg_temp.ok((SELECT r->>'state' = 'claimed' FROM pg_temp.claim('b0000000-0000-0000-0000-000000000001', 'detail', 'ann@example.com', 'a0000000-0000-0000-0000-000000000002') r), 'D4 retry after failure claims again');
SELECT pg_temp.ok((SELECT count(*) = 2 AND count(*) FILTER (WHERE status = 'failed' AND provider_status = 503 AND error = 'mail_transport_disabled') = 1
  FROM public.getready_notification_deliveries WHERE recipient_hint = 'a***@example.com'), 'D4 failed row kept, new row sending');

-- D5 a claim left sending for 15 minutes is marked abandoned and the recipient can be claimed again.
ALTER TABLE public.getready_notification_deliveries DISABLE TRIGGER trg_getready_delivery_transition;
UPDATE public.getready_notification_deliveries SET claimed_at = now() - interval '20 minutes' WHERE recipient_hint = 'a***@example.com' AND status = 'sending';
ALTER TABLE public.getready_notification_deliveries ENABLE TRIGGER trg_getready_delivery_transition;
SELECT pg_temp.ok((SELECT r->>'state' = 'claimed' FROM pg_temp.claim('b0000000-0000-0000-0000-000000000001', 'detail', 'ann@example.com', 'a0000000-0000-0000-0000-000000000003') r), 'D5 stale claim is reclaimed');
SELECT pg_temp.ok((SELECT count(*) FILTER (WHERE error LIKE 'abandoned%') = 1 AND count(*) FILTER (WHERE status = 'sending') = 1
  FROM public.getready_notification_deliveries WHERE recipient_hint = 'a***@example.com'), 'D5 old claim reads abandoned');

-- D6 the scope is the work order and the department.
SELECT pg_temp.ok((SELECT r->>'state' = 'claimed' FROM pg_temp.claim('b0000000-0000-0000-0000-000000000001', 'service', 'bob@example.com') r), 'D6 another department is independent');
SELECT pg_temp.ok((SELECT r->>'state' = 'claimed' FROM pg_temp.claim('b0000000-0000-0000-0000-000000000002', 'detail', 'bob@example.com') r), 'D6 a new work order is independent');

-- D7 refusals.
SELECT pg_temp.expect_error($$SELECT pg_temp.claim('b0000000-0000-0000-0000-000000000003', 'detail', 'x@example.com')$$, 'unknown_work_order');
SELECT pg_temp.expect_error($$SELECT pg_temp.claim('b0000000-0000-0000-0000-000000000004', 'detail', 'x@example.com')$$, 'unknown_work_order');
SELECT pg_temp.expect_error($$SELECT public.getready_delivery_claim('11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330899', 'b0000000-0000-0000-0000-000000000001', gen_random_uuid(), 'detail', 'x@example.com')$$, 'unknown_work_order');
SELECT pg_temp.expect_error($$SELECT pg_temp.claim('b0000000-0000-0000-0000-000000000001', 'detail', 'not-an-address')$$, 'invalid_recipient');
SELECT pg_temp.expect_error($$SELECT public.getready_delivery_claim(NULL, '5N1DL1FS0TC330815', 'b0000000-0000-0000-0000-000000000001', gen_random_uuid(), 'detail', 'x@example.com')$$, 'invalid_arguments');
SELECT pg_temp.expect_error($$SELECT pg_temp.claim('b0000000-0000-0000-0000-000000000001', 'sales', 'x@example.com')$$, 'dept_check');

-- D8 the record is append-only apart from finishing a sending row.
SELECT pg_temp.expect_error($$UPDATE public.getready_notification_deliveries SET status = 'failed' WHERE status = 'sent'$$, 'only a sending record');
SELECT pg_temp.expect_error($$UPDATE public.getready_notification_deliveries SET recipient_label = 'x', status = 'sent' WHERE status = 'sending'$$, 'only a sending record');
SELECT pg_temp.expect_error($$DELETE FROM public.getready_notification_deliveries$$, 'cannot be deleted');
SELECT pg_temp.expect_error($$INSERT INTO public.getready_notification_deliveries (tenant_id, vin, work_order_id, attempt_id, dept, recipient_key, recipient_hint)
  SELECT tenant_id, vin, work_order_id, attempt_id, dept, recipient_key, recipient_hint FROM public.getready_notification_deliveries WHERE status = 'sent' LIMIT 1$$, 'getready_deliveries_one_live');

-- D9 privileges: clients cannot claim or finish; members read only their store's rows.
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.getready_delivery_claim(uuid, text, uuid, uuid, text, text, uuid, text, uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.getready_delivery_claim(uuid, text, uuid, uuid, text, text, uuid, text, uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.getready_delivery_finish(uuid, boolean, integer, text)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.getready_delivery_claim(uuid, text, uuid, uuid, text, text, uuid, text, uuid)', 'EXECUTE'), 'D9 only the service role claims and finishes');
SELECT pg_temp.ok(NOT has_table_privilege('authenticated', 'public.getready_notification_deliveries', 'INSERT')
  AND NOT has_table_privilege('anon', 'public.getready_notification_deliveries', 'SELECT'), 'D9 no client writes, no anon reads');
INSERT INTO public.tenant_members (tenant_id, user_id, role, accepted_at) VALUES
  ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'service_manager', now()),
  ('11111111-1111-1111-1111-111111111111', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'service_manager', NULL),
  ('22222222-2222-2222-2222-222222222222', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'owner', now());
SELECT count(*) AS store_rows FROM public.getready_notification_deliveries WHERE tenant_id = '11111111-1111-1111-1111-111111111111' \gset
SET ROLE authenticated;
SELECT set_config('test.uid', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT pg_temp.ok((SELECT count(*) FROM public.getready_notification_deliveries) = :store_rows AND :store_rows > 0, 'D9 member reads own store rows');
SELECT set_config('test.uid', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', false);
SELECT pg_temp.ok((SELECT count(*) FROM public.getready_notification_deliveries) = 0, 'D9 another store reads nothing');
SELECT set_config('test.uid', 'cccccccc-cccc-cccc-cccc-cccccccccccc', false);
SELECT pg_temp.ok((SELECT count(*) FROM public.getready_notification_deliveries) = 0, 'D9 unaccepted member reads nothing');
RESET ROLE;

-- D10 rollback removes everything.
\ir ../../proposed/20261220120000_getready_notification_deliveries.rollback.sql
SELECT pg_temp.ok(to_regclass('public.getready_notification_deliveries') IS NULL
  AND to_regprocedure('public.getready_delivery_claim(uuid, text, uuid, uuid, text, text, uuid, text, uuid)') IS NULL
  AND to_regprocedure('public.getready_delivery_transition_guard()') IS NULL, 'D10 rollback removes all');
