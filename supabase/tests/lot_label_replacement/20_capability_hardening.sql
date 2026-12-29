-- Behaviour of the PROPOSED capability hardening (20261217100000). Load order:
-- 00_stub.sql, the applied 20261217000000 migration, this file's stub block,
-- the hardening migration, then the checks below. Raises on the first failure.

-- Stub additions: the hosted tenant_role_in() and generated_documents.printed_at.
CREATE OR REPLACE FUNCTION public.tenant_role_in(p_tenant_id uuid, p_roles text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT EXISTS (SELECT 1 FROM public.tenant_members tm WHERE tm.tenant_id = p_tenant_id
     AND tm.user_id = (SELECT auth.uid()) AND tm.accepted_at IS NOT NULL
     AND lower(trim(coalesce(tm.role, ''))) = ANY (p_roles));
$f$;
ALTER TABLE public.generated_documents ADD COLUMN IF NOT EXISTS printed_at timestamptz;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;

\ir ../../proposed/20261217100000_lot_label_replacement_capability_hardening.sql

INSERT INTO public.tenants VALUES ('11111111-1111-1111-1111-111111111111', 'Synthetic'), ('22222222-2222-2222-2222-222222222222', 'Other');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
  ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'inventory_manager'),
  ('11111111-1111-1111-1111-111111111111', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'salesperson'),
  ('11111111-1111-1111-1111-111111111111', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'third_party_vendor'),
  ('22222222-2222-2222-2222-222222222222', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'owner');
INSERT INTO public.tenant_members (tenant_id, user_id, role, accepted_at) VALUES
  ('11111111-1111-1111-1111-111111111111', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'owner', NULL);
INSERT INTO public.vehicle_listings VALUES ('10000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815');
INSERT INTO public.vehicle_instances (id, tenant_id, vin) VALUES ('e0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815');
INSERT INTO public.generated_documents (id, tenant_id, vehicle_id, document_type, document_status, version, printed_at) VALUES
  ('d0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', '10000000-0000-0000-0000-000000000001', 'addendum', 'approved', 2, NULL);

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
CREATE FUNCTION pg_temp.as_user(u text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('test.uid', u, false) $$;

SET ROLE authenticated;

-- H1. Roles without can_print, unaccepted members and other tenants cannot open a task.
SELECT pg_temp.as_user('dddddddd-dddd-dddd-dddd-dddddddddddd');
SELECT pg_temp.expect_error($$SELECT public.open_lot_label_replacement('10000000-0000-0000-0000-000000000001', 'x', 2, '00000000000000aa')$$, 'not permitted');
SELECT pg_temp.as_user('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');
SELECT pg_temp.expect_error($$SELECT public.open_lot_label_replacement('10000000-0000-0000-0000-000000000001', 'x', 2, '00000000000000aa')$$, 'not permitted');
SELECT pg_temp.as_user('cccccccc-cccc-cccc-cccc-cccccccccccc');
SELECT pg_temp.expect_error($$SELECT public.open_lot_label_replacement('10000000-0000-0000-0000-000000000001', 'x', 2, '00000000000000aa')$$, 'not permitted');
SELECT pg_temp.as_user('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
SELECT pg_temp.expect_error($$SELECT public.open_lot_label_replacement('10000000-0000-0000-0000-000000000001', 'x', 2, '00000000000000aa')$$, 'not permitted');

-- H2. A print role opens exactly one task.
SELECT pg_temp.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
SELECT pg_temp.ok((public.open_lot_label_replacement('10000000-0000-0000-0000-000000000001', 'Paint protection verified', 2, '00000000000000aa'))->>'action' = 'created', 'print role opens the task');
SELECT pg_temp.ok((public.open_lot_label_replacement('10000000-0000-0000-0000-000000000001', 'Paint protection verified', 2, '00000000000000aa'))->>'action' = 'unchanged', 'replay is a no-op');

-- H3. A salesperson cannot confirm print or placement on an existing task.
SELECT pg_temp.as_user('dddddddd-dddd-dddd-dddd-dddddddddddd');
SELECT pg_temp.expect_error($$SELECT public.confirm_lot_label_replacement_print((SELECT id FROM public.lot_label_replacement_tasks LIMIT 1), 'd0000000-0000-0000-0000-000000000002', '00000000000000aa')$$, 'not permitted');
SELECT pg_temp.expect_error($$SELECT public.confirm_lot_label_replaced((SELECT id FROM public.lot_label_replacement_tasks LIMIT 1))$$, 'not permitted');

-- H4. An unprinted target version is not a print confirmation.
SELECT pg_temp.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
SELECT pg_temp.ok((public.confirm_lot_label_replacement_print((SELECT id FROM public.lot_label_replacement_tasks LIMIT 1), 'd0000000-0000-0000-0000-000000000002', '00000000000000aa'))->>'error' = 'print_not_confirmed', 'unprinted version refused');

-- H5. A newer live addendum makes the target version stale even when printed.
RESET ROLE;
UPDATE public.generated_documents SET printed_at = now(), document_status = 'published' WHERE id = 'd0000000-0000-0000-0000-000000000002';
INSERT INTO public.generated_documents (id, tenant_id, vehicle_id, document_type, document_status, version) VALUES
  ('d0000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', '10000000-0000-0000-0000-000000000001', 'addendum', 'approved', 3);
SET ROLE authenticated;
SELECT pg_temp.ok((public.confirm_lot_label_replacement_print((SELECT id FROM public.lot_label_replacement_tasks LIMIT 1), 'd0000000-0000-0000-0000-000000000002', '00000000000000aa'))->>'error' = 'stale_version', 'newer live version makes v2 stale');

-- H6. With the newer version retired, a printed (even later published) v2 confirms.
RESET ROLE;
UPDATE public.generated_documents SET document_status = 'archived' WHERE id = 'd0000000-0000-0000-0000-000000000003';
SET ROLE authenticated;
SELECT pg_temp.ok((public.confirm_lot_label_replacement_print((SELECT id FROM public.lot_label_replacement_tasks LIMIT 1), 'd0000000-0000-0000-0000-000000000002', '00000000000000aa'))->>'ok' = 'true', 'printed target version confirms');

-- H7. A closed episode cannot be confirmed as replaced.
RESET ROLE;
UPDATE public.vehicle_instances SET status = 'closed' WHERE id = 'e0000000-0000-0000-0000-000000000002';
SET ROLE authenticated;
SELECT pg_temp.ok((public.confirm_lot_label_replaced((SELECT id FROM public.lot_label_replacement_tasks LIMIT 1)))->>'error' = 'episode_closed', 'closed episode refused');
RESET ROLE;
UPDATE public.vehicle_instances SET status = 'active' WHERE id = 'e0000000-0000-0000-0000-000000000002';
SET ROLE authenticated;
SELECT pg_temp.ok((public.confirm_lot_label_replaced((SELECT id FROM public.lot_label_replacement_tasks LIMIT 1)))->>'ok' = 'true', 'print role confirms placement');

-- H8. Direct table writes stay refused.
CREATE FUNCTION pg_temp.direct_write_denied() RETURNS boolean LANGUAGE plpgsql AS $f$
BEGIN
  UPDATE public.lot_label_replacement_tasks SET reason = 'x';
  RETURN false;
EXCEPTION WHEN insufficient_privilege THEN RETURN true;
END $f$;
SELECT pg_temp.ok(pg_temp.direct_write_denied(), 'direct update refused');
RESET ROLE;
