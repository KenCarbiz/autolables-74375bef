-- Test for fixes/01_replay_vinless.sql, on the synthetic staging dealers only. Run it
-- after the fix is applied; any failed expectation raises and rolls the run back.
-- The apply plan is the one the real planner (planApply) makes for an AutoFilm report
-- with no measurements, as gen_cases.ts records it.

DO $$
DECLARE
  ta constant uuid := '5ea90000-0000-4000-8000-00000000000a';
  tb constant uuid := '5ea90000-0000-4000-8000-00000000000b';
  af constant uuid := '5ea90000-0000-4000-8000-0000000000a2';
  ids uuid[] := '{}';
  v_id uuid;
  v_n int;
  r public.integration_inbox%ROWTYPE;
  v_out jsonb;
  v_errs text[] := '{}';
  ro text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.tenants WHERE slug NOT LIKE 'rooftopos-staging-%') THEN
    RAISE EXCEPTION 'fix test: refusing to run, non-synthetic tenants present';
  END IF;
  DELETE FROM public.inspection_evidence WHERE tenant_id = ta AND source_record_id LIKE 'fix-%';
  DELETE FROM public.integration_inbox WHERE tenant_id IN (ta, tb) AND source_record_id LIKE 'fix-%';
  DELETE FROM public.vehicle_external_refs WHERE tenant_id IN (ta, tb) AND external_id LIKE 'fix-ro-%';

  FOREACH ro IN ARRAY ARRAY['fix-ro-1', 'fix-ro-2'] LOOP
    INSERT INTO public.integration_inbox (connection_id, tenant_id, producer, event_id, event_type, schema_version,
      idempotency_key, payload_checksum, source_record_id, source_version, vin, adapter, envelope, status)
    VALUES (af, ta, 'autofilm', gen_random_uuid(), 'autofilm.inspection.completed', '1.0.0', 'fix-' || ro, 'fix',
      'fix-inspection:' || ro, 1, NULL, 'autofilm.v1',
      jsonb_build_object('vin', '', 'occurred_at', now(), 'evidence_refs', '[]'::jsonb,
        'payload', jsonb_build_object('ro_key', ro, 'ro_number', 'RO-' || ro, 'inspection_status', 'completed',
          'odometer_miles', NULL, 'measurements', '{}'::jsonb, 'technician_verified', false)),
      'unmatched')
    RETURNING id INTO v_id;
    ids := ids || v_id;
  END LOOP;
  INSERT INTO public.integration_inbox (connection_id, tenant_id, producer, event_id, event_type, schema_version,
    idempotency_key, payload_checksum, source_record_id, source_version, vin, adapter, envelope, status, outcome_code)
  VALUES ('5ea90000-0000-4000-8000-0000000000a1', ta, 'autofilm', gen_random_uuid(), 'autofilm.inspection.completed', '1.0.0',
    'fix-with-vin', 'fix', 'fix-with-vin', 1, '1HGCM82633A004353', 'rooftop.v1', '{"vin":"1HGCM82633A004353"}', 'unmatched',
    'vin_check_digit_mismatch')
  RETURNING id INTO v_id;
  ids := ids || v_id;

  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);

  -- 1. Mixed batch, no mappings yet: no error, only the row with a VIN is replayed.
  v_n := public.integration_replay_inbox(ta, ids, 'fix test: mixed batch');
  IF v_n <> 1 THEN v_errs := v_errs || ('mixed batch replayed ' || v_n || ', expected 1'); END IF;
  IF (SELECT count(*) FROM public.integration_inbox WHERE id = ANY (ids[1:2]) AND status = 'unmatched'
        AND vin IS NULL AND outcome_code = 'replay_vin_unresolved') <> 2 THEN
    v_errs := v_errs || 'VIN-less rows not left unmatched/replay_vin_unresolved'::text;
  END IF;
  IF (SELECT status FROM public.integration_inbox WHERE id = ids[3]) <> 'received' THEN
    v_errs := v_errs || 'row with a VIN not replayed'::text;
  END IF;

  -- 2. Dealer B maps fix-ro-2 to its own car: dealer A's replay must not use it.
  INSERT INTO public.vehicle_external_refs (tenant_id, instance_id, app, external_id)
  VALUES (tb, '5ea90000-0000-4000-8000-0000000001b1', 'autofilm', 'fix-ro-2');
  -- 3. Dealer A maps fix-ro-1, then replays both VIN-less rows.
  INSERT INTO public.vehicle_external_refs (tenant_id, instance_id, app, external_id)
  VALUES (ta, '5ea90000-0000-4000-8000-0000000001a2', 'autofilm', 'fix-ro-1');
  v_n := public.integration_replay_inbox(ta, ids[1:2], 'fix test: after mapping');
  IF v_n <> 1 THEN v_errs := v_errs || ('mapped replay replayed ' || v_n || ', expected 1'); END IF;
  SELECT * INTO r FROM public.integration_inbox WHERE id = ids[1];
  IF r.status <> 'received' OR r.vin IS DISTINCT FROM '1FTFW1E51PFA00017' OR r.envelope->>'vin' <> '1FTFW1E51PFA00017' THEN
    v_errs := v_errs || ('mapped row: ' || r.status || ' ' || coalesce(r.vin, 'null') || ' ' || coalesce(r.envelope->>'vin', 'null'));
  END IF;
  IF (SELECT vin IS NULL AND status = 'unmatched' FROM public.integration_inbox WHERE id = ids[2]) IS NOT TRUE THEN
    v_errs := v_errs || 'another dealer''s repair-order mapping was used'::text;
  END IF;

  -- 4. Cross-dealer replay is still refused.
  BEGIN
    PERFORM public.integration_replay_inbox(tb, ids[2:2], 'fix test: cross dealer');
    v_errs := v_errs || 'cross-dealer replay allowed'::text;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%replay_scope_mismatch%' THEN v_errs := v_errs || ('cross-dealer replay: ' || SQLERRM); END IF;
  END;
  PERFORM set_config('request.jwt.claims', '', true);

  -- 5. The replayed event is claimed and applied to dealer A's car.
  FOR r IN SELECT * FROM public.integration_claim_inbox(100, 300) LOOP
    IF r.id = ids[1] THEN
      v_out := public.integration_apply_event(r.id,
        '{"verdict":"apply","outcome":"applied","effect":{"kind":"inspection_evidence_upsert","odometer_miles":null,"measurements":{},"evidence_refs":[],"technician_verified":false}}'::jsonb);
    ELSIF r.id = ids[3] THEN
      v_out := public.integration_apply_event(r.id, '{"verdict":"unmatched","outcome":"vin_check_digit_mismatch"}'::jsonb);
    ELSE
      PERFORM public.integration_fail_inbox(r.id, 'fix_test_skip', 3600, false);
    END IF;
  END LOOP;
  SELECT * INTO r FROM public.integration_inbox WHERE id = ids[1];
  IF r.status <> 'applied' THEN v_errs := v_errs || ('replayed row after apply: ' || r.status || '/' || coalesce(r.outcome_code, '')); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.inspection_evidence WHERE tenant_id = ta
                  AND instance_id = '5ea90000-0000-4000-8000-0000000001a2' AND source_record_id = r.source_record_id) THEN
    v_errs := v_errs || 'no evidence on dealer A''s car'::text;
  END IF;

  DELETE FROM public.vehicle_external_refs WHERE tenant_id IN (ta, tb) AND external_id LIKE 'fix-ro-%';
  IF cardinality(v_errs) > 0 THEN
    RAISE EXCEPTION 'replay fix test FAILED: %', array_to_string(v_errs, ' | ');
  END IF;
END $$;

SELECT 'PASS' AS replay_fix_test,
       (SELECT jsonb_object_agg(source_record_id, status || '/' || coalesce(outcome_code, '') || '/' || coalesce(vin, 'no-vin'))
          FROM public.integration_inbox WHERE source_record_id LIKE 'fix-%') AS rows;
