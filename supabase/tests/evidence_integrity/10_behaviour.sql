-- Behaviour tests for 20261206230000_evidence_integrity.sql. Each block
-- raises 'FAILED ...' on a defect and prints 'ok ...' otherwise.
\set ON_ERROR_STOP 1
SET client_min_messages = notice;

CREATE FUNCTION pg_temp.try_as(p_role text, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('SET ROLE %I', p_role);
  EXECUTE p_sql;
  RESET ROLE;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  RETURN SQLERRM;
END $$;

DO $$ BEGIN
  IF has_table_privilege('anon', 'public.evidence_integrity_tables', 'SELECT')
     OR has_table_privilege('authenticated', 'public.evidence_integrity_tables', 'SELECT') THEN
    RAISE EXCEPTION 'FAILED client role can read evidence registry';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.evidence_integrity_tables', 'SELECT') THEN
    RAISE EXCEPTION 'FAILED service role cannot read evidence registry';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.evidence_integrity_tables'::regclass) THEN
    RAISE EXCEPTION 'FAILED evidence registry still has a client access policy';
  END IF;
  RAISE NOTICE 'ok  evidence registry is server-only';
END $$;

INSERT INTO public.tenants VALUES ('10000000-0000-4000-8000-000000000001'), ('10000000-0000-4000-8000-000000000002');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'general_manager'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'salesperson'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003', 'owner');
INSERT INTO public.addendums (id) VALUES ('30000000-0000-4000-8000-000000000001');

-- 1. Inserts are hashed into a per-tenant chain; the session time zone does
--    not change the hash; the server, not the client, records the IP.
DO $$
DECLARE v jsonb; r text;
BEGIN
  PERFORM set_config('TimeZone', 'America/New_York', false);
  PERFORM set_config('request.headers', '{"cf-connecting-ip":"203.0.113.7","x-forwarded-for":"198.51.100.1, 10.0.0.1"}', false);
  INSERT INTO public.signature_evidence (id, tenant_id, vin, role, signer_name, signed_at, ip_address)
    VALUES ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '1HGCM82633A004352',
            'customer', 'Pat Buyer', '2026-12-06 15:00:00-05', '1.2.3.4');
  INSERT INTO public.addendum_signings (id, tenant_id, addendum_id, vin, signer_type, signer_name, content_hash, signed_at, created_at)
    VALUES ('40000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
            '30000000-0000-4000-8000-000000000001', '1HGCM82633A004352', 'customer', 'Pat Buyer', 'abc', now(), now());
  INSERT INTO public.advertised_prices (id, tenant_id, vin, advertised_price)
    VALUES ('40000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', '1HGCM82633A004352', 32995);
  INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, installer_ip, photo_path, installer_signature_data, server_ip, server_ip_source)
    VALUES ('40000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001', '1HGCM82633A004352', 'PPF', '9.9.9.9', 'tok/p.jpg', 'sig', '6.6.6.6', 'client');
  PERFORM set_config('request.headers', '', false);
  IF (SELECT server_ip FROM public.install_proofs WHERE id = '40000000-0000-4000-8000-000000000004') <> '203.0.113.7' THEN
    RAISE EXCEPTION 'FAILED client chose its own server_ip';
  END IF;
  PERFORM set_config('TimeZone', 'UTC', false);

  IF (SELECT count(*) FROM public.evidence_ledger WHERE tenant_id = '10000000-0000-4000-8000-000000000001') <> 4 THEN
    RAISE EXCEPTION 'FAILED expected 4 ledger entries';
  END IF;
  IF (SELECT count(*) FROM public.evidence_ledger WHERE prev_hash IS NULL AND tenant_id = '10000000-0000-4000-8000-000000000001') <> 1 THEN
    RAISE EXCEPTION 'FAILED chain must have exactly one genesis entry';
  END IF;
  IF (SELECT server_ip FROM public.signature_evidence WHERE id = '40000000-0000-4000-8000-000000000001') <> '203.0.113.7'
     OR (SELECT ip_address FROM public.signature_evidence WHERE id = '40000000-0000-4000-8000-000000000001') <> '1.2.3.4' THEN
    RAISE EXCEPTION 'FAILED server IP not stamped from request headers, or client IP lost';
  END IF;
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);
  v := public.evidence_verify_ledger('10000000-0000-4000-8000-000000000001');
  IF NOT (v->>'ok')::boolean OR (v->>'intact')::int <> 4 THEN RAISE EXCEPTION 'FAILED fresh chain not verified: %', v; END IF;
  RAISE NOTICE 'ok  inserts hashed into a verified per-tenant chain, time-zone independent, server IP stamped';
END $$;

-- 2. Service-role inserts do not pretend to know the customer's IP.
DO $$
BEGIN
  PERFORM set_config('request.headers', '{"x-forwarded-for":"10.1.1.1"}', false);
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', false);
  INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name)
    VALUES ('40000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000002', 'JTDKB20U793460000', 'Tint');
  PERFORM set_config('request.jwt.claims', '', false);
  PERFORM set_config('request.headers', '', false);
  IF (SELECT server_ip_source FROM public.install_proofs WHERE id = '40000000-0000-4000-8000-000000000009') <> 'server_function'
     OR (SELECT server_ip FROM public.install_proofs WHERE id = '40000000-0000-4000-8000-000000000009') IS NOT NULL THEN
    RAISE EXCEPTION 'FAILED service-role insert recorded an IP as the customer''s';
  END IF;
  RAISE NOTICE 'ok  server-function inserts are labelled, not given a customer IP';
END $$;

-- 3. Append-only: evidence columns, deletes and tenant cascades are refused;
--    workflow columns, FK clearing and audit chain fill-in still work.
DO $$
DECLARE r text;
BEGIN
  r := pg_temp.try_as('authenticated', $q$UPDATE public.signature_evidence SET signer_name = 'Someone Else' WHERE id = '40000000-0000-4000-8000-000000000001'$q$);
  IF r NOT LIKE 'evidence_append_only%' THEN RAISE EXCEPTION 'FAILED signer name edit allowed: %', r; END IF;
  r := pg_temp.try_as('authenticated', $q$UPDATE public.advertised_prices SET advertised_price = 29995 WHERE id = '40000000-0000-4000-8000-000000000003'$q$);
  IF r NOT LIKE 'evidence_append_only%' THEN RAISE EXCEPTION 'FAILED advertised price edit allowed: %', r; END IF;
  r := pg_temp.try_as('authenticated', $q$UPDATE public.addendum_signings SET server_ip = '8.8.8.8' WHERE id = '40000000-0000-4000-8000-000000000002'$q$);
  IF r NOT LIKE 'evidence_append_only%' THEN RAISE EXCEPTION 'FAILED server IP edit allowed: %', r; END IF;
  r := pg_temp.try_as('authenticated', $q$DELETE FROM public.install_proofs WHERE id = '40000000-0000-4000-8000-000000000004'$q$);
  IF r NOT LIKE 'evidence_append_only%' THEN RAISE EXCEPTION 'FAILED client delete allowed: %', r; END IF;
  -- Even the owner role cannot delete outside the purge, or by setting the flag itself.
  PERFORM set_config('evidence.retention_purge', 'on', false);
  r := pg_temp.try_as('authenticated', $q$DELETE FROM public.install_proofs WHERE id = '40000000-0000-4000-8000-000000000004'$q$);
  PERFORM set_config('evidence.retention_purge', 'off', false);
  IF r NOT LIKE 'evidence_append_only%' THEN RAISE EXCEPTION 'FAILED client delete with purge flag allowed: %', r; END IF;
  BEGIN
    DELETE FROM public.tenants WHERE id = '10000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'FAILED tenant delete cascaded through evidence';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  r := pg_temp.try_as('authenticated', $q$UPDATE public.advertised_prices SET listing_promotion = 'Holiday' WHERE id = '40000000-0000-4000-8000-000000000003'$q$);
  IF r <> 'ok' THEN RAISE EXCEPTION 'FAILED workflow column refused: %', r; END IF;
  r := pg_temp.try_as('authenticated', $q$UPDATE public.addendum_signings SET return_status = 'requested', return_requested_at = now() WHERE id = '40000000-0000-4000-8000-000000000002'$q$);
  IF r <> 'ok' THEN RAISE EXCEPTION 'FAILED SB 766 return status refused: %', r; END IF;
  r := pg_temp.try_as('authenticated', $q$UPDATE public.addendum_signings SET addendum_id = gen_random_uuid() WHERE id = '40000000-0000-4000-8000-000000000002'$q$);
  IF r NOT LIKE 'evidence_append_only%' THEN RAISE EXCEPTION 'FAILED signing re-pointed at another addendum: %', r; END IF;
  INSERT INTO public.audit_log (id, action) VALUES ('50000000-0000-4000-8000-000000000001', 'x');
  r := pg_temp.try_as('authenticated', $q$UPDATE public.audit_log SET row_hash = 'h1' WHERE id = '50000000-0000-4000-8000-000000000001'$q$);
  IF r <> 'ok' THEN RAISE EXCEPTION 'FAILED audit chain fill-in refused: %', r; END IF;
  r := pg_temp.try_as('authenticated', $q$UPDATE public.audit_log SET row_hash = 'h2' WHERE id = '50000000-0000-4000-8000-000000000001'$q$);
  IF r NOT LIKE 'evidence_append_only%' THEN RAISE EXCEPTION 'FAILED audit hash overwritten: %', r; END IF;
  DELETE FROM public.addendums WHERE id = '30000000-0000-4000-8000-000000000001';
  IF (SELECT addendum_id FROM public.addendum_signings WHERE id = '40000000-0000-4000-8000-000000000002') IS NOT NULL THEN
    RAISE EXCEPTION 'FAILED ON DELETE SET NULL did not clear the link';
  END IF;
  r := pg_temp.try_as('authenticated', $q$UPDATE public.evidence_ledger SET row_hash = 'x'$q$);
  IF r NOT LIKE '%evidence_append_only%' AND r NOT LIKE 'permission denied%' THEN RAISE EXCEPTION 'FAILED ledger editable: %', r; END IF;
  BEGIN
    UPDATE public.evidence_ledger SET row_hash = 'x';
    RAISE EXCEPTION 'FAILED ledger editable by owner';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);
  IF NOT (public.evidence_verify_ledger('10000000-0000-4000-8000-000000000001')->>'ok')::boolean THEN
    RAISE EXCEPTION 'FAILED allowed workflow changes broke verification';
  END IF;
  RAISE NOTICE 'ok  evidence is append-only; workflow columns, FK clearing and audit fill-in still work';
END $$;

-- 4. Tampering that bypasses triggers is detected.
DO $$
DECLARE v jsonb; saved public.install_proofs;
BEGIN
  SELECT * INTO saved FROM public.install_proofs WHERE id = '40000000-0000-4000-8000-000000000004';
  SET session_replication_role = replica;
  UPDATE public.advertised_prices SET advertised_price = 1 WHERE id = '40000000-0000-4000-8000-000000000003';
  DELETE FROM public.install_proofs WHERE id = '40000000-0000-4000-8000-000000000004';
  SET session_replication_role = origin;
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);
  v := public.evidence_verify_ledger('10000000-0000-4000-8000-000000000001');
  IF (v->>'ok')::boolean OR (v->>'changed')::int <> 1 OR (v->>'missing')::int <> 1 THEN
    RAISE EXCEPTION 'FAILED tampering not detected: %', v;
  END IF;
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000002', false);
  BEGIN
    PERFORM public.evidence_verify_ledger('10000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'FAILED salesperson ran verification';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'not_authorized' THEN RAISE; END IF;
  END;
  -- restore for the next blocks
  SET session_replication_role = replica;
  UPDATE public.advertised_prices SET advertised_price = 32995 WHERE id = '40000000-0000-4000-8000-000000000003';
  INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, installer_ip, photo_path, installer_signature_data,
      vehicle_instance_id, vehicle_instance_link, created_at, server_ip, server_ip_source)
    SELECT (saved).id, (saved).tenant_id, (saved).vehicle_vin, (saved).product_name, (saved).installer_ip, (saved).photo_path,
      (saved).installer_signature_data, (saved).vehicle_instance_id, (saved).vehicle_instance_link, (saved).created_at,
      (saved).server_ip, (saved).server_ip_source;
  SET session_replication_role = origin;
  RAISE NOTICE 'ok  changed and missing evidence detected; verification is manager-only';
END $$;

-- 5. Legal hold, retention floor and purge.
DO $$
DECLARE v jsonb; h uuid; r text;
BEGIN
  SET session_replication_role = replica;
  INSERT INTO public.evidence_receipts (id, tenant_id, vin, chain_root, manifest, created_at) VALUES
    ('60000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '1HGCM82633A004352', 'r', '{}', now() - interval '9 years'),
    ('60000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '5YJ3E1EA7KF000000', 'r', '{}', now() - interval '9 years'),
    ('60000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', '5YJ3E1EA7KF000000', 'r', '{}', now() - interval '2 years');
  SET session_replication_role = origin;
  PERFORM set_config('test.operator', 'on', false);
  v := public.evidence_ledger_backfill('10000000-0000-4000-8000-000000000001');
  IF (v->>'evidence_receipts')::int <> 3 THEN RAISE EXCEPTION 'FAILED backfill did not hash old rows: %', v; END IF;
  PERFORM set_config('test.operator', '', false);

  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000002', false);
  BEGIN
    PERFORM public.evidence_place_legal_hold('10000000-0000-4000-8000-000000000001', '1HGCM82633A004352', 'Litigation hold for deal 42');
    RAISE EXCEPTION 'FAILED salesperson placed a legal hold';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'not_authorized' THEN RAISE; END IF;
  END;
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);
  h := public.evidence_place_legal_hold('10000000-0000-4000-8000-000000000001', ' 1hgcm82633a004352 ', 'Litigation hold for deal 42');
  BEGIN
    PERFORM public.evidence_set_retention_years('10000000-0000-4000-8000-000000000001', 3);
    RAISE EXCEPTION 'FAILED retention shortened';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT IN ('not_authorized', 'retention_years_out_of_range') THEN RAISE; END IF;
  END;

  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000003', false);
  BEGIN
    PERFORM public.evidence_set_retention_years('10000000-0000-4000-8000-000000000001', 3);
    RAISE EXCEPTION 'FAILED retention below 7 years accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'retention_years_out_of_range' THEN RAISE; END IF;
  END;
  v := public.evidence_retention_purge('10000000-0000-4000-8000-000000000001', false);
  IF (v#>>'{tables,evidence_receipts,eligible}')::int <> 1 OR (v#>>'{tables,evidence_receipts,held}')::int <> 1
     OR (SELECT count(*) FROM public.evidence_receipts) <> 3 THEN
    RAISE EXCEPTION 'FAILED dry run wrong or wrote: %', v;
  END IF;
  BEGIN
    PERFORM public.evidence_retention_purge('10000000-0000-4000-8000-000000000001', true);
    RAISE EXCEPTION 'FAILED owner applied a purge without platform authority';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'not_authorized' THEN RAISE; END IF;
  END;
  PERFORM set_config('test.operator', 'on', false);
  v := public.evidence_retention_purge('10000000-0000-4000-8000-000000000001', true);
  PERFORM set_config('test.operator', '', false);
  IF (v#>>'{tables,evidence_receipts,purged}')::int <> 1
     OR NOT EXISTS (SELECT 1 FROM public.evidence_receipts WHERE id = '60000000-0000-4000-8000-000000000001')
     OR EXISTS (SELECT 1 FROM public.evidence_receipts WHERE id = '60000000-0000-4000-8000-000000000002')
     OR NOT EXISTS (SELECT 1 FROM public.evidence_receipts WHERE id = '60000000-0000-4000-8000-000000000003') THEN
    RAISE EXCEPTION 'FAILED purge removed the wrong rows: %', v;
  END IF;
  IF current_setting('evidence.retention_purge', true) = 'on' THEN RAISE EXCEPTION 'FAILED purge flag left on'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.evidence_ledger WHERE source_id = '60000000-0000-4000-8000-000000000002' AND event = 'purged') THEN
    RAISE EXCEPTION 'FAILED purge left no ledger entry';
  END IF;
  v := public.evidence_verify_ledger('10000000-0000-4000-8000-000000000001');
  IF NOT (v->>'ok')::boolean OR (v->>'purged')::int <> 1 THEN RAISE EXCEPTION 'FAILED chain after purge: %', v; END IF;

  r := pg_temp.try_as('authenticated', format($q$DELETE FROM public.evidence_legal_holds WHERE id = %L$q$, h));
  IF r NOT LIKE 'permission denied%' THEN RAISE EXCEPTION 'FAILED client could delete a hold: %', r; END IF;
  BEGIN
    DELETE FROM public.evidence_legal_holds WHERE id = h;
    RAISE EXCEPTION 'FAILED hold deleted by owner';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.evidence_release_legal_hold(h, 'Matter settled, counsel released');
  BEGIN
    PERFORM public.evidence_release_legal_hold(h, 'Matter settled, counsel released');
    RAISE EXCEPTION 'FAILED hold released twice';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'hold_already_released' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'ok  legal hold blocks purge; 7-year floor; dry run writes nothing; purge is platform-only and chained';
END $$;
