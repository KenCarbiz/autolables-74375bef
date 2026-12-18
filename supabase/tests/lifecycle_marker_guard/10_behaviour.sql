-- Behaviour of the PROPOSED lifecycle marker guard (20261217120000).
\ir ../../proposed/20261217120000_lifecycle_marker_event_guard.sql

CREATE FUNCTION pg_temp.expect_error(sql text, needle text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
  RAISE EXCEPTION 'FAIL expected error containing "%": %', needle, sql;
EXCEPTION WHEN raise_exception OR insufficient_privilege THEN
  IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
  IF position(needle in SQLERRM) = 0 THEN RAISE EXCEPTION 'FAIL wrong error "%" for %', SQLERRM, sql; END IF;
  RAISE NOTICE 'PASS refused: %', needle;
END $$;
CREATE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;
CREATE FUNCTION pg_temp.as_user(u text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('test.uid', u, false) $$;

INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
  ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'inventory_manager'),
  ('11111111-1111-1111-1111-111111111111', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'salesperson'),
  ('11111111-1111-1111-1111-111111111111', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'detail');
INSERT INTO public.user_roles VALUES ('99999999-9999-9999-9999-999999999999', 'admin');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
  ('11111111-1111-1111-1111-111111111111', '99999999-9999-9999-9999-999999999999', 'readonly');

SET ROLE authenticated;
-- M1 a salesperson and a detailer cannot write either marker; they can still write ordinary events.
SELECT pg_temp.as_user('dddddddd-dddd-dddd-dddd-dddddddddddd');
SELECT pg_temp.expect_error($$INSERT INTO public.document_lifecycle_events (tenant_id, event_type, actor_id)
  VALUES ('11111111-1111-1111-1111-111111111111', 'get_ready_authorized', 'dddddddd-dddd-dddd-dddd-dddddddddddd')$$, 'lifecycle_marker_not_permitted');
SELECT pg_temp.as_user('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');
SELECT pg_temp.expect_error($$INSERT INTO public.document_lifecycle_events (tenant_id, event_type, actor_id)
  VALUES ('11111111-1111-1111-1111-111111111111', 'lot_addendum_batch_printed', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee')$$, 'lifecycle_marker_not_permitted');
INSERT INTO public.document_lifecycle_events (tenant_id, event_type, actor_id)
  VALUES ('11111111-1111-1111-1111-111111111111', 'manager_note', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');
SELECT pg_temp.ok(true, 'M1 ordinary event still writable by any member');

-- M2 a manager role writes the marker only as itself.
SELECT pg_temp.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
SELECT pg_temp.expect_error($$INSERT INTO public.document_lifecycle_events (tenant_id, event_type, actor_id)
  VALUES ('11111111-1111-1111-1111-111111111111', 'get_ready_authorized', 'dddddddd-dddd-dddd-dddd-dddddddddddd')$$, 'lifecycle_marker_actor_mismatch');
INSERT INTO public.document_lifecycle_events (id, tenant_id, event_type, actor_id) VALUES
  ('c0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'get_ready_authorized', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('c0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'lot_addendum_batch_printed', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
SELECT pg_temp.ok(true, 'M2 manager writes both markers');

-- M3 append-only: no member, manager included, can edit, retype or delete a marker.
SELECT pg_temp.expect_error($$DELETE FROM public.document_lifecycle_events WHERE id = 'c0000000-0000-0000-0000-000000000001'$$, 'lifecycle_marker_append_only');
SELECT pg_temp.expect_error($$UPDATE public.document_lifecycle_events SET event_type = 'manager_note' WHERE id = 'c0000000-0000-0000-0000-000000000001'$$, 'lifecycle_marker_append_only');
SELECT pg_temp.as_user('dddddddd-dddd-dddd-dddd-dddddddddddd');
SELECT pg_temp.expect_error($$UPDATE public.document_lifecycle_events SET metadata = '{}' WHERE id = 'c0000000-0000-0000-0000-000000000002'$$, 'lifecycle_marker_append_only');
-- M4 an ordinary event cannot be retyped into a marker (markers are insert-only).
SELECT pg_temp.expect_error($$UPDATE public.document_lifecycle_events SET event_type = 'get_ready_authorized', actor_id = 'dddddddd-dddd-dddd-dddd-dddddddddddd' WHERE event_type = 'manager_note'$$, 'lifecycle_marker_append_only');

-- M5 platform admin and service role pass.
SELECT pg_temp.as_user('99999999-9999-9999-9999-999999999999');
INSERT INTO public.document_lifecycle_events (tenant_id, event_type, actor_id)
  VALUES ('11111111-1111-1111-1111-111111111111', 'get_ready_authorized', NULL);
RESET ROLE;
SELECT pg_temp.as_user('');
DELETE FROM public.document_lifecycle_events WHERE id = 'c0000000-0000-0000-0000-000000000002';
SELECT pg_temp.ok((SELECT count(*) FROM public.document_lifecycle_events WHERE event_type = 'get_ready_authorized') = 2, 'M5 admin insert and service delete pass');

-- M6 grants and rollback.
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.lifecycle_marker_event_guard()', 'EXECUTE'), 'M6 guard not client-callable');
\ir ../../proposed/20261217120000_lifecycle_marker_event_guard.rollback.sql
SELECT pg_temp.ok(to_regprocedure('public.lifecycle_marker_event_guard()') IS NULL, 'M6 rollback drops guard');
