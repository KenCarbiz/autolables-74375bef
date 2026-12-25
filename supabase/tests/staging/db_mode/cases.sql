-- RooftopOS staging, database mode: the spine's database contract driven by inbox rows
-- and apply plans that the real rooftop-integrations code produced (gen_cases.ts).
-- Touches only the two synthetic dealers' runtime rows. Any failed expectation raises,
-- which rolls the whole run back. The last statement returns the evidence as JSON.
-- Build: deno run -A gen_cases.ts > cases_data.sql, then run cases_data.sql followed by
-- this file in one query.

DROP TABLE IF EXISTS pg_temp.db_results;
CREATE TEMP TABLE db_results (k text PRIMARY KEY, v jsonb);

DO $$
DECLARE
  ta constant uuid := '5ea90000-0000-4000-8000-00000000000a';
  tb constant uuid := '5ea90000-0000-4000-8000-00000000000b';
  c record;
  r public.integration_inbox%ROWTYPE;
  n int := 0;
  v_plan jsonb;
  v_out jsonb;
  v_retry_seen boolean := false;
  v_first jsonb;
  v_um uuid;
  v_dealer_a uuid;
  v_dealer_b uuid;
  v_cnt int;
  v_secret text;
  v_errs text[] := '{}';
  outcomes jsonb := '{}';
BEGIN
  IF EXISTS (SELECT 1 FROM public.tenants WHERE slug NOT LIKE 'rooftopos-staging-%') THEN
    RAISE EXCEPTION 'db_mode: refusing to run, non-synthetic tenants present';
  END IF;

  IF to_regclass('public.repair_item_status_history') IS NOT NULL THEN
    ALTER TABLE public.repair_item_status_history DISABLE TRIGGER USER;
    DELETE FROM public.repair_item_status_history h USING public.repair_items ri
     WHERE h.repair_item_id = ri.id AND ri.tenant_id IN (ta, tb);
    ALTER TABLE public.repair_item_status_history ENABLE TRIGGER USER;
  END IF;
  DELETE FROM public.vehicle_identity_quarantine WHERE tenant_id IN (ta, tb);
  DELETE FROM public.repair_items WHERE tenant_id IN (ta, tb);
  DELETE FROM public.inspection_evidence WHERE tenant_id IN (ta, tb);
  DELETE FROM public.service_visits WHERE tenant_id IN (ta, tb);
  DELETE FROM public.integration_outbox WHERE tenant_id IN (ta, tb);
  DELETE FROM public.integration_inbox WHERE tenant_id IN (ta, tb);
  DELETE FROM public.integration_source_versions
   WHERE connection_id IN (SELECT id FROM public.integration_connections WHERE tenant_id IN (ta, tb));

  -- 1. Inbox writes exactly as the ingest store makes them, one second apart in case order.
  FOR c IN SELECT row, plan, ord AS i, count(*) OVER () AS total FROM db_cases ORDER BY ord LOOP
    INSERT INTO public.integration_inbox (connection_id, tenant_id, producer, event_id, event_type, schema_version,
      idempotency_key, payload_checksum, source_record_id, source_version, vin, adapter, visibility,
      requested_visibility, envelope, status, received_at, next_attempt_at)
    SELECT x.connection_id, x.tenant_id, x.producer, x.event_id, x.event_type, x.schema_version, x.idempotency_key,
      x.payload_checksum, x.source_record_id, x.source_version, x.vin, x.adapter, x.visibility,
      x.requested_visibility, c.row->'envelope', x.status,
      now() - make_interval(secs => c.total - c.i), now() - make_interval(secs => c.total - c.i)
      FROM jsonb_populate_record(NULL::public.integration_inbox, c.row) x;
  END LOOP;
  SELECT row INTO v_first FROM db_cases ORDER BY ord LIMIT 1;

  -- 2. A redelivered event_id and a reused idempotency key are refused by the database.
  BEGIN
    INSERT INTO public.integration_inbox (connection_id, tenant_id, producer, event_id, event_type, schema_version,
      idempotency_key, payload_checksum, source_record_id, source_version, vin, envelope)
    SELECT x.connection_id, x.tenant_id, x.producer, x.event_id, x.event_type, x.schema_version, 'fresh-key',
      x.payload_checksum, x.source_record_id, x.source_version, x.vin, v_first->'envelope'
      FROM jsonb_populate_record(NULL::public.integration_inbox, v_first) x;
    v_errs := v_errs || 'duplicate event_id accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.integration_inbox (connection_id, tenant_id, producer, event_id, event_type, schema_version,
      idempotency_key, payload_checksum, source_record_id, source_version, vin, envelope)
    SELECT x.connection_id, x.tenant_id, x.producer, gen_random_uuid(), x.event_type, x.schema_version, x.idempotency_key,
      x.payload_checksum, x.source_record_id, x.source_version, x.vin, v_first->'envelope'
      FROM jsonb_populate_record(NULL::public.integration_inbox, v_first) x;
    v_errs := v_errs || 'reused idempotency key accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.integration_inbox SET visibility = 'customer_public' WHERE tenant_id = ta;
    v_errs := v_errs || 'customer_public stored';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- 3. Apply worker: claim, apply each row with the plan the real planner made; the
  --    "db-retry" record fails once (transient, no delay) and is applied on the next claim.
  FOR v_round IN 1..5 LOOP
    v_cnt := 0;
    FOR r IN SELECT * FROM public.integration_claim_inbox(100, 300) LOOP
      v_cnt := v_cnt + 1;
      IF r.source_record_id = 'db-retry' AND NOT v_retry_seen THEN
        v_retry_seen := true;
        PERFORM public.integration_fail_inbox(r.id, 'staging_transient', 0, false);
        CONTINUE;
      END IF;
      SELECT plan INTO v_plan FROM db_cases WHERE (row->>'event_id')::uuid = r.event_id;
      v_out := public.integration_apply_event(r.id, v_plan);
      outcomes := outcomes || jsonb_build_object(r.source_record_id || ':v' || r.source_version, v_out);
    END LOOP;
    EXIT WHEN v_cnt = 0;
  END LOOP;
  INSERT INTO db_results VALUES ('apply_outcomes', outcomes);

  -- 4. Replay: an unmatched event is replayed by the service role and is claimable again.
  SELECT id INTO v_um FROM public.integration_inbox WHERE tenant_id = ta AND source_record_id = 'db-badvin';
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  BEGIN
    INSERT INTO db_results SELECT 'replay_vinless_unmatched', to_jsonb(public.integration_replay_inbox(ta,
      ARRAY(SELECT id FROM public.integration_inbox WHERE tenant_id = ta AND source_record_id = 'inspection:db-ro-unknown'),
      'staging db-mode replay of a VIN-less event'));
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO db_results VALUES ('replay_vinless_unmatched', to_jsonb('error: ' || SQLSTATE || ' ' || SQLERRM));
  END;
  INSERT INTO db_results VALUES ('replay_count',
    to_jsonb(public.integration_replay_inbox(ta, ARRAY[v_um], 'staging db-mode replay test')));
  BEGIN
    PERFORM public.integration_replay_inbox(tb, ARRAY[v_um], 'staging cross-tenant replay');
    v_errs := v_errs || 'cross-tenant replay allowed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%replay_scope_mismatch%' THEN v_errs := v_errs || ('cross-tenant replay: ' || SQLERRM); END IF;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  INSERT INTO db_results SELECT 'replayed_row', to_jsonb(x) FROM (
    SELECT status, outcome_code, attempts FROM public.integration_inbox WHERE id = v_um) x;

  -- 5. Vault: the service-only key functions return the seeded staging secrets.
  v_secret := public.integration_key_secret('rooftopos-staging-a-native');
  INSERT INTO db_results VALUES ('vault', jsonb_build_object(
    'a_native_secret_len', length(v_secret),
    'a_af_connection_secrets', (SELECT count(*) FROM public.integration_connection_secrets('5ea90000-0000-4000-8000-0000000000a2')),
    'unknown_key', public.integration_key_secret('rooftopos-staging-nope')));

  -- 6. Dealer isolation through RLS, as each synthetic dealer's signed-in session.
  SELECT id INTO v_dealer_a FROM auth.users WHERE email = 'rooftopos-staging-dealer-a@example.test';
  SELECT id INTO v_dealer_b FROM auth.users WHERE email = 'rooftopos-staging-dealer-b@example.test';
  FOR c IN SELECT * FROM (VALUES ('dealer_a', v_dealer_a, ta, tb), ('dealer_b', v_dealer_b, tb, ta)) AS t(label, uid, own, other) LOOP
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', c.uid, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_out := jsonb_build_object(
      'own_evidence', (SELECT count(*) FROM public.inspection_evidence WHERE tenant_id = c.own),
      'other_evidence', (SELECT count(*) FROM public.inspection_evidence WHERE tenant_id = c.other),
      'own_inbox', (SELECT count(*) FROM public.integration_inbox WHERE tenant_id = c.own),
      'other_inbox', (SELECT count(*) FROM public.integration_inbox WHERE tenant_id = c.other),
      'other_instances', (SELECT count(*) FROM public.vehicle_instances WHERE tenant_id = c.other),
      'other_repairs', (SELECT count(*) FROM public.repair_items WHERE tenant_id = c.other));
    BEGIN PERFORM 1 FROM public.integration_connection_keys LIMIT 1; v_errs := v_errs || (c.label || ' read connection keys');
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM public.integration_key_secret('rooftopos-staging-a-native'); v_errs := v_errs || (c.label || ' read a key secret');
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM public.integration_claim_inbox(1, 1); v_errs := v_errs || (c.label || ' claimed inbox');
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN DELETE FROM public.integration_inbox WHERE tenant_id = c.own; v_errs := v_errs || (c.label || ' deleted inbox');
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claims', '', true);
    INSERT INTO db_results VALUES ('rls_' || c.label, v_out);
  END LOOP;

  -- 7. Expectations.
  SELECT jsonb_object_agg(source_record_id || ':v' || source_version, status || '/' || coalesce(outcome_code, '')) INTO v_out
    FROM public.integration_inbox WHERE tenant_id IN (ta, tb);
  INSERT INTO db_results VALUES ('final_inbox', v_out);
  IF NOT (v_out->>'db-order:v2' LIKE 'applied/%') THEN v_errs := v_errs || ('order v2: ' || (v_out->>'db-order:v2')); END IF;
  IF NOT (v_out->>'db-order:v1' LIKE 'superseded/%') THEN v_errs := v_errs || ('order v1: ' || (v_out->>'db-order:v1')); END IF;
  IF NOT (v_out->>'db-repair:v1' LIKE 'applied/%') THEN v_errs := v_errs || ('repair: ' || (v_out->>'db-repair:v1')); END IF;
  IF NOT (v_out->>'db-retry:v1' LIKE 'applied/%') THEN v_errs := v_errs || ('retry: ' || (v_out->>'db-retry:v1')); END IF;
  IF NOT (v_out->>'db-b-1:v1' LIKE 'applied/%') THEN v_errs := v_errs || ('dealer B: ' || (v_out->>'db-b-1:v1')); END IF;
  IF NOT (outcomes #>> '{db-badvin:v1,outcome}' = 'vin_check_digit_mismatch') THEN v_errs := v_errs || ('bad vin: ' || (outcomes->>'db-badvin:v1')); END IF;
  IF (SELECT attempts FROM public.integration_inbox WHERE tenant_id = ta AND source_record_id = 'db-retry') <> 2 THEN
    v_errs := v_errs || 'retry not applied on attempt 2'::text;
  END IF;
  IF (SELECT latest_version FROM public.integration_source_versions WHERE source_record_id = 'db-order') <> 2 THEN
    v_errs := v_errs || 'db-order watermark <> 2'::text;
  END IF;
  IF (SELECT requested_visibility || '/' || visibility FROM public.integration_inbox WHERE source_record_id = 'db-public') <> 'customer_public/tenant_private' THEN
    v_errs := v_errs || 'customer_public not downgraded'::text;
  END IF;
  IF (SELECT count(*) FROM public.repair_items WHERE tenant_id = ta AND status = 'completed_verified') <> 1 THEN
    v_errs := v_errs || 'repair item not stored as completed_verified'::text;
  END IF;
  IF EXISTS (SELECT 1 FROM public.inspection_evidence e JOIN public.vehicle_instances i ON i.id = e.instance_id WHERE e.tenant_id <> i.tenant_id) THEN
    v_errs := v_errs || 'evidence attached to another dealer''s instance'::text;
  END IF;
  IF (SELECT v->>'replay_count' FROM db_results WHERE k = 'replay_count') IS DISTINCT FROM NULL
     AND (SELECT v FROM db_results WHERE k = 'replay_count') <> '1'::jsonb THEN
    v_errs := v_errs || 'replay count <> 1'::text;
  END IF;
  IF (SELECT v->>'status' FROM db_results WHERE k = 'replayed_row') <> 'received' THEN v_errs := v_errs || 'replayed row not received'::text; END IF;
  IF coalesce((SELECT (v->>'a_native_secret_len')::int FROM db_results WHERE k = 'vault'), 0) < 32 THEN v_errs := v_errs || 'vault secret missing'::text; END IF;
  IF (SELECT v->>'unknown_key' FROM db_results WHERE k = 'vault') IS NOT NULL THEN v_errs := v_errs || 'unknown key returned a secret'::text; END IF;
  FOR c IN SELECT k, v FROM db_results WHERE k LIKE 'rls_%' LOOP
    IF (c.v->>'own_evidence')::int < 1 OR (c.v->>'other_evidence')::int <> 0 OR (c.v->>'other_inbox')::int <> 0
       OR (c.v->>'other_instances')::int <> 0 OR (c.v->>'other_repairs')::int <> 0 THEN
      v_errs := v_errs || (c.k || ' isolation: ' || c.v::text);
    END IF;
  END LOOP;
  IF cardinality(v_errs) > 0 THEN
    RAISE EXCEPTION 'db_mode FAILED: %', array_to_string(v_errs, ' | ');
  END IF;
END $$;

SELECT 'PASS' AS db_mode, current_database() AS database, now() AS checked_at,
       (SELECT count(*) FROM db_cases) AS cases,
       (SELECT jsonb_object_agg(k, v) FROM db_results) AS evidence;
