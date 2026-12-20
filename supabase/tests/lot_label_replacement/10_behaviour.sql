-- Behaviour of the proposed lot-label replacement tasks. Raises on the first failure.
INSERT INTO public.tenants VALUES ('11111111-1111-1111-1111-111111111111', 'Harte'), ('22222222-2222-2222-2222-222222222222', 'Other');
INSERT INTO public.tenant_members (tenant_id, user_id) VALUES
  ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('22222222-2222-2222-2222-222222222222', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
INSERT INTO public.tenant_members (tenant_id, user_id, accepted_at) VALUES
  ('11111111-1111-1111-1111-111111111111', 'cccccccc-cccc-cccc-cccc-cccccccccccc', NULL);
INSERT INTO public.vehicle_listings VALUES ('10000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815');
INSERT INTO public.vehicle_instances (id, tenant_id, vin, status, created_at) VALUES
  ('e0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'closed', now() - interval '1 year');
INSERT INTO public.generated_documents (id, tenant_id, vehicle_id, document_type, document_status, version) VALUES
  ('d0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', '10000000-0000-0000-0000-000000000001', 'addendum', 'approved', 2),
  ('d0000000-0000-0000-0000-000000000009', '22222222-2222-2222-2222-222222222222', '10000000-0000-0000-0000-000000000001', 'addendum', 'printed', 2);

CREATE FUNCTION pg_temp.expect_error(sql text, needle text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
  RAISE EXCEPTION 'FAIL expected error containing "%": %', needle, sql;
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
  IF position(needle in SQLERRM) = 0 THEN RAISE EXCEPTION 'FAIL wrong error "%" for %', SQLERRM, sql; END IF;
END $$;
CREATE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;

SET ROLE authenticated;

-- 1. Only the active episode: with only a closed (prior) episode, no task can open.
SELECT FROM set_config('test.uid', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT pg_temp.expect_error($$SELECT public.open_lot_label_replacement('10000000-0000-0000-0000-000000000001', 'x', 2, '00000000000000aa')$$, 'no active inventory episode');
RESET ROLE;
INSERT INTO public.vehicle_instances (id, tenant_id, vin) VALUES ('e0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815');
SET ROLE authenticated;

-- 2. Non-member and unaccepted member are refused.
SELECT FROM set_config('test.uid', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', false);
SELECT pg_temp.expect_error($$SELECT public.open_lot_label_replacement('10000000-0000-0000-0000-000000000001', 'x', 2, '00000000000000aa')$$, 'not a member');
SELECT FROM set_config('test.uid', 'cccccccc-cccc-cccc-cccc-cccccccccccc', false);
SELECT pg_temp.expect_error($$SELECT public.open_lot_label_replacement('10000000-0000-0000-0000-000000000001', 'x', 2, '00000000000000aa')$$, 'not a member');

-- 3. Create once; identical replay unchanged; a second change updates the same task.
SELECT FROM set_config('test.uid', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT pg_temp.ok((public.open_lot_label_replacement('10000000-0000-0000-0000-000000000001', 'Paint protection verified', 2, '00000000000000aa'))->>'action' = 'created', 'first change creates one task');
SELECT pg_temp.ok((public.open_lot_label_replacement('10000000-0000-0000-0000-000000000001', 'Paint protection verified', 2, '00000000000000aa'))->>'action' = 'unchanged', 'identical replay is a no-op');
SELECT pg_temp.ok((public.open_lot_label_replacement('10000000-0000-0000-0000-000000000001', 'Tint verified', 2, '00000000000000bb'))->>'action' = 'updated', 'second change updates the open task');
SELECT pg_temp.ok((SELECT count(*) FROM public.lot_label_replacement_tasks) = 1, 'exactly one task row');
SELECT pg_temp.ok((SELECT vehicle_instance_id FROM public.lot_label_replacement_tasks) = 'e0000000-0000-0000-0000-000000000002', 'task bound to the active episode');

-- 4. Direct writes are refused.
CREATE FUNCTION pg_temp.direct_write_denied() RETURNS boolean LANGUAGE plpgsql AS $f$
BEGIN
  UPDATE public.lot_label_replacement_tasks SET replaced_at = now();
  RETURN false;
EXCEPTION WHEN insufficient_privilege THEN RETURN true;
END $f$;
SELECT pg_temp.ok(pg_temp.direct_write_denied(), 'direct table writes refused');

-- 5. Physical replacement cannot precede the print confirmation.
SELECT pg_temp.ok((public.confirm_lot_label_replaced((SELECT id FROM public.lot_label_replacement_tasks)))->>'error' = 'print_not_confirmed', 'replace before print refused');

-- 6. Print confirmation needs the exact version, this tenant's document, and a printed status.
SELECT pg_temp.ok((public.confirm_lot_label_replacement_print((SELECT id FROM public.lot_label_replacement_tasks), 'd0000000-0000-0000-0000-000000000002', '00000000000000aa'))->>'error' = 'stale_version', 'stale fingerprint refused');
SELECT pg_temp.ok((public.confirm_lot_label_replacement_print((SELECT id FROM public.lot_label_replacement_tasks), 'd0000000-0000-0000-0000-000000000009', '00000000000000bb'))->>'error' = 'stale_version', 'other tenant document refused');
SELECT pg_temp.ok((public.confirm_lot_label_replacement_print((SELECT id FROM public.lot_label_replacement_tasks), 'd0000000-0000-0000-0000-000000000002', '00000000000000bb'))->>'error' = 'print_not_confirmed', 'opening print does not count as printed');
RESET ROLE;
UPDATE public.generated_documents SET document_status = 'printed' WHERE id = 'd0000000-0000-0000-0000-000000000002';
SET ROLE authenticated;
SELECT pg_temp.ok((public.confirm_lot_label_replacement_print((SELECT id FROM public.lot_label_replacement_tasks), 'd0000000-0000-0000-0000-000000000002', '00000000000000bb'))->>'ok' = 'true', 'confirmed print recorded');
SELECT pg_temp.ok((public.confirm_lot_label_replacement_print((SELECT id FROM public.lot_label_replacement_tasks), 'd0000000-0000-0000-0000-000000000002', '00000000000000bb'))->>'replayed' = 'true', 'print confirmation replay is a no-op');
SELECT pg_temp.ok((SELECT print_confirmed_by FROM public.lot_label_replacement_tasks) = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'print confirmation attributed');

-- 7. Physical replacement is its own attributed event; then a new change opens a fresh task.
SELECT pg_temp.ok((public.confirm_lot_label_replaced((SELECT id FROM public.lot_label_replacement_tasks)))->>'ok' = 'true', 'label replaced recorded');
SELECT pg_temp.ok((SELECT replaced_at IS NOT NULL AND replaced_by IS NOT NULL FROM public.lot_label_replacement_tasks), 'replacement attributed');
SELECT pg_temp.ok((public.open_lot_label_replacement('10000000-0000-0000-0000-000000000001', 'Wheel locks verified', 3, '00000000000000cc'))->>'action' = 'created', 'later change opens a new task');

-- 8. Members of another tenant cannot read the tasks.
SELECT FROM set_config('test.uid', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', false);
SELECT pg_temp.ok((SELECT count(*) FROM public.lot_label_replacement_tasks) = 0, 'other tenant reads nothing');
RESET ROLE;
