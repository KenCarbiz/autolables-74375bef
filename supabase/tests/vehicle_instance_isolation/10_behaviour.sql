-- Behaviour of 20261206210000_vehicle_instance_evidence_isolation.sql.
-- Each block raises on failure; the runner stops at the first error.
\set T '''00000000-0000-0000-0000-0000000000a1'''
-- History predates the migration in production, so seed it without the
-- new insert triggers firing.
SET session_replication_role = replica;
INSERT INTO public.tenants VALUES (:T, 'Store A');
INSERT INTO public.user_roles (user_id, role) VALUES ('00000000-0000-0000-0000-00000000ad01', 'admin');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES (:T, '00000000-0000-0000-0000-00000000aa01', 'used_car_manager'),
  (:T, '00000000-0000-0000-0000-00000000bb01', 'salesperson');
INSERT INTO public.dealer_profiles VALUES (:T, '{"require_safety_inspection": true, "require_install_verification": true}');
INSERT INTO public.vehicles (vin) VALUES ('5N1AL1F83VC332076'), ('5N1DL1ES4RC334645'), ('JN1BJ1CW5LW123456'), ('5YJ3E1EA7KF317000');
INSERT INTO public.vehicle_listings (id, tenant_id, vin) VALUES
  ('10000000-0000-4000-8000-000000000001', :T, '5N1AL1F83VC332076'),
  ('10000000-0000-4000-8000-000000000002', :T, '5N1DL1ES4RC334645'),
  ('10000000-0000-4000-8000-000000000003', :T, 'JN1BJ1CW5LW123456');
-- VIN1 was sold and bought back: two episodes. VIN2 and VIN3 have one each.
INSERT INTO public.vehicle_instances (id, tenant_id, vin, status, custody_state, created_at) VALUES
  ('e1000000-0000-4000-8000-000000000001', :T, '5N1AL1F83VC332076', 'disposed', 'delivered', now() - interval '500 days'),
  ('e1000000-0000-4000-8000-000000000002', :T, '5N1AL1F83VC332076', 'active', 'in_stock', now() - interval '5 days'),
  ('e2000000-0000-4000-8000-000000000001', :T, '5N1DL1ES4RC334645', 'active', 'in_stock', now() - interval '30 days'),
  ('e3000000-0000-4000-8000-000000000001', :T, 'JN1BJ1CW5LW123456', 'active', 'in_stock', now() - interval '600 days'),
  ('e4000000-0000-4000-8000-000000000001', :T, '5YJ3E1EA7KF317000', 'disposed', 'delivered', now() - interval '900 days'),
  ('e4000000-0000-4000-8000-000000000002', :T, '5YJ3E1EA7KF317000', 'active', 'in_stock', now() - interval '20 days');
INSERT INTO public.safety_inspections (tenant_id, vin, status, result, inspection_state, signed_at, licensee_certified_at, created_at) VALUES
  (:T, '5N1AL1F83VC332076', 'signed', 'pass', 'finalized', now() - interval '480 days', now() - interval '480 days', now() - interval '480 days'),
  (:T, '5N1DL1ES4RC334645', 'signed', 'pass', 'finalized', now() - interval '10 days', now() - interval '10 days', now() - interval '10 days'),
  (:T, 'JN1BJ1CW5LW123456', 'signed', 'pass', 'finalized', now() - interval '400 days', now() - interval '400 days', now() - interval '400 days'),
  (:T, 'JN1BJ1CW5LW123456', 'draft', NULL, 'in_progress', NULL, NULL, now() - interval '3 days'),
  (:T, '5YJ3E1EA7KF317000', 'signed', 'pass', 'finalized', now() - interval '800 days', now() - interval '800 days', now() - interval '800 days');
INSERT INTO public.install_proofs (tenant_id, vehicle_vin, product_name, is_verified, created_at) VALUES
  (:T, '5N1AL1F83VC332076', 'PPF', true, now() - interval '470 days');
INSERT INTO public.vehicle_lifecycle (tenant_id, vehicle_id, vin, state) VALUES
  (:T, '10000000-0000-4000-8000-000000000001', '5N1AL1F83VC332076', 'FINAL_READY_VERIFICATION');
SET session_replication_role = origin;

CREATE FUNCTION pg_temp.err(q text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE q; RETURN 'ok'; EXCEPTION WHEN others THEN RETURN SQLERRM; END $$;
CREATE FUNCTION pg_temp.clear(v text) RETURNS text LANGUAGE sql AS $$
  SELECT public.recompute_delivery_clearance('00000000-0000-0000-0000-0000000000a1', v)->>'state' $$;
CREATE FUNCTION pg_temp.as_user(u text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('test.uid', u, false) $$;

DO $$ BEGIN
  IF has_function_privilege('anon', 'public.vehicle_instance_isolation_backfill(uuid, boolean, integer)', 'execute')
     OR has_function_privilege('authenticated', 'public.vehicle_instance_isolation_backfill(uuid, boolean, integer)', 'execute') THEN
    RAISE EXCEPTION 'FAILED client role can execute platform backfill';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.vehicle_instance_isolation_backfill(uuid, boolean, integer)', 'execute') THEN
    RAISE EXCEPTION 'FAILED service role cannot execute platform backfill';
  END IF;
  RAISE NOTICE 'ok  platform backfill is server-only';
END $$;

DO $$ BEGIN
  IF pg_temp.clear('5N1AL1F83VC332076') <> 'cleared_for_delivery' THEN
    RAISE EXCEPTION 'FAILED legacy behaviour changed before enforcement';
  END IF;
  RAISE NOTICE 'ok  not enforced: gates behave exactly as before (old K-208 still counts)';
END $$;

DO $$
DECLARE r jsonb; e text;
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-00000000aa01');
  e := pg_temp.err($q$SELECT public.vehicle_instance_isolation_backfill('00000000-0000-0000-0000-0000000000a1', false)$q$);
  IF e <> 'not_authorized' THEN RAISE EXCEPTION 'FAILED dealer manager may run backfill: %', e; END IF;
  e := pg_temp.err($q$SELECT public.vehicle_instance_isolation_enforce('00000000-0000-0000-0000-0000000000a1', true)$q$);
  IF e <> 'not_authorized' THEN RAISE EXCEPTION 'FAILED dealer manager may enforce: %', e; END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-00000000ad01');
  e := pg_temp.err($q$SELECT public.vehicle_instance_isolation_enforce('00000000-0000-0000-0000-0000000000a1', true)$q$);
  IF e <> 'backfill_required' THEN RAISE EXCEPTION 'FAILED enforce before backfill: %', e; END IF;

  r := public.vehicle_instance_isolation_backfill('00000000-0000-0000-0000-0000000000a1', false);
  IF coalesce((r->'by_table'->'safety_inspections'->>'quarantine')::int, -1) <> 3
     OR coalesce((r->'by_table'->'safety_inspections'->>'link')::int, -1) <> 2
     OR coalesce((r->'by_table'->'install_proofs'->>'quarantine')::int, -1) <> 1 THEN
    RAISE EXCEPTION 'FAILED dry-run plan: %', r;
  END IF;
  IF NOT r->'quarantined_vins_sample' @> '["5N1AL1F83VC332076","JN1BJ1CW5LW123456"]'::jsonb THEN
    RAISE EXCEPTION 'FAILED quarantined sample: %', r;
  END IF;
  IF EXISTS (SELECT 1 FROM public.safety_inspections WHERE vehicle_instance_link IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.vehicle_instance_isolation_rollout) THEN
    RAISE EXCEPTION 'FAILED dry run wrote something';
  END IF;
  RAISE NOTICE 'ok  dry run: two-episode VIN and pre-gap rows quarantined in the plan, nothing written';

  r := public.vehicle_instance_isolation_backfill('00000000-0000-0000-0000-0000000000a1', true);
  IF (SELECT count(*) FROM public.safety_inspections WHERE vehicle_instance_link = 'quarantined') <> 3
     OR (SELECT count(*) FROM public.safety_inspections WHERE vehicle_instance_link = 'backfill') <> 2 THEN
    RAISE EXCEPTION 'FAILED apply did not follow the plan';
  END IF;
  IF (SELECT vehicle_instance_id FROM public.safety_inspections WHERE vin = 'JN1BJ1CW5LW123456' AND status = 'draft')
     <> 'e3000000-0000-4000-8000-000000000001' THEN
    RAISE EXCEPTION 'FAILED post-gap row not linked to its episode';
  END IF;
  RAISE NOTICE 'ok  apply: links unambiguous rows, quarantines the rest';

  r := public.vehicle_instance_isolation_enforce('00000000-0000-0000-0000-0000000000a1', true);
  RAISE NOTICE 'ok  enforce after backfill';
END $$;

DO $$
DECLARE e text; r jsonb;
BEGIN
  IF pg_temp.clear('5N1AL1F83VC332076') <> 'blocked_inspection_not_started' THEN
    RAISE EXCEPTION 'FAILED reacquired VIN still cleared by the previous owner''s K-208: %', pg_temp.clear('5N1AL1F83VC332076');
  END IF;
  IF pg_temp.clear('5N1DL1ES4RC334645') <> 'cleared_for_delivery' THEN RAISE EXCEPTION 'FAILED current-episode K-208 lost'; END IF;
  IF pg_temp.clear('JN1BJ1CW5LW123456') <> 'blocked_inspection_in_progress' THEN
    RAISE EXCEPTION 'FAILED pre-gap K-208 still satisfies the gate: %', pg_temp.clear('JN1BJ1CW5LW123456');
  END IF;
  -- Current episode: inspection finished but not yet signed. Only the old
  -- episode's signature exists, and it must not stand in for this one.
  INSERT INTO public.safety_inspections (tenant_id, vin, status, result, inspection_state)
  VALUES ('00000000-0000-0000-0000-0000000000a1', '5YJ3E1EA7KF317000', 'ready', NULL, 'finalized');
  IF pg_temp.clear('5YJ3E1EA7KF317000') <> 'blocked_k208_not_executed' THEN
    RAISE EXCEPTION 'FAILED previous owner''s signature stood in for this episode: %', pg_temp.clear('5YJ3E1EA7KF317000');
  END IF;
  RAISE NOTICE 'ok  enforced: previous-episode and quarantined K-208s no longer clear delivery';

  PERFORM pg_temp.as_user('00000000-0000-0000-0000-00000000aa01');
  r := public.mark_vehicle_retail_ready('10000000-0000-4000-8000-000000000001');
  IF r->>'reason' <> 'not_cleared' THEN RAISE EXCEPTION 'FAILED retail-ready on old evidence: %', r; END IF;
  RAISE NOTICE 'ok  retail ready refused for the reacquired VIN';

  IF public.installs_block_finalize('00000000-0000-0000-0000-0000000000a1', '5N1AL1F83VC332076') THEN
    RAISE EXCEPTION 'FAILED install gate should not block without a current addendum';
  END IF;
  INSERT INTO public.addendums (tenant_id, vehicle_vin, products_snapshot)
  VALUES ('00000000-0000-0000-0000-0000000000a1', '5N1AL1F83VC332076', '[{"name":"PPF","badge_type":"installed"}]');
  IF NOT public.installs_block_finalize('00000000-0000-0000-0000-0000000000a1', '5N1AL1F83VC332076') THEN
    RAISE EXCEPTION 'FAILED previous owner''s install proof satisfied the current addendum';
  END IF;
  INSERT INTO public.install_proofs (tenant_id, vehicle_vin, product_name, is_verified)
  VALUES ('00000000-0000-0000-0000-0000000000a1', '5N1AL1F83VC332076', 'PPF', true);
  IF public.installs_block_finalize('00000000-0000-0000-0000-0000000000a1', '5N1AL1F83VC332076') THEN
    RAISE EXCEPTION 'FAILED a new proof stamped to the current episode does not count';
  END IF;
  RAISE NOTICE 'ok  install gate: only a proof from the current episode satisfies it';

  INSERT INTO public.safety_inspections (tenant_id, vin, status, result, inspection_state, signed_at, licensee_certified_at)
  VALUES ('00000000-0000-0000-0000-0000000000a1', '5N1AL1F83VC332076', 'signed', 'pass', 'finalized', now(), now());
  IF (SELECT vehicle_instance_link FROM public.safety_inspections WHERE vin = '5N1AL1F83VC332076' ORDER BY created_at DESC LIMIT 1) <> 'stamped' THEN
    RAISE EXCEPTION 'FAILED new evidence not stamped';
  END IF;
  IF pg_temp.clear('5N1AL1F83VC332076') <> 'cleared_for_delivery' THEN RAISE EXCEPTION 'FAILED fresh K-208 does not clear'; END IF;
  r := public.mark_vehicle_retail_ready('10000000-0000-4000-8000-000000000001');
  IF (r->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'FAILED retail ready after fresh K-208: %', r; END IF;
  RAISE NOTICE 'ok  a fresh K-208 on the current episode clears it and retail ready succeeds';

  e := pg_temp.err($q$UPDATE public.safety_inspections SET vehicle_instance_id = 'e1000000-0000-4000-8000-000000000002'
                      WHERE vehicle_instance_link = 'quarantined'$q$);
  IF e <> 'vehicle_instance_link_immutable' THEN RAISE EXCEPTION 'FAILED plain update moved a link: %', e; END IF;
  RAISE NOTICE 'ok  links cannot be changed by a plain UPDATE';
END $$;

DO $$
DECLARE e text; v_row uuid;
BEGIN
  SELECT id INTO v_row FROM public.safety_inspections WHERE vin = 'JN1BJ1CW5LW123456' AND vehicle_instance_link = 'quarantined';
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-00000000bb01');
  e := pg_temp.err(format($q$SELECT public.vehicle_instance_relink_evidence('safety_inspections', %L, 'e3000000-0000-4000-8000-000000000001', 'Same car, confirmed by title history')$q$, v_row));
  IF e <> 'not_authorized' THEN RAISE EXCEPTION 'FAILED salesperson relinked: %', e; END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-00000000aa01');
  e := pg_temp.err(format($q$SELECT public.vehicle_instance_relink_evidence('safety_inspections', %L, 'e3000000-0000-4000-8000-000000000001', 'ok')$q$, v_row));
  IF e <> 'reason_required' THEN RAISE EXCEPTION 'FAILED relink without reason: %', e; END IF;
  e := pg_temp.err(format($q$SELECT public.vehicle_instance_relink_evidence('safety_inspections', %L, 'e2000000-0000-4000-8000-000000000001', 'Wrong car on purpose here')$q$, v_row));
  IF e <> 'episode_does_not_match_row' THEN RAISE EXCEPTION 'FAILED cross-VIN relink: %', e; END IF;
  e := pg_temp.err($q$SELECT public.vehicle_instance_relink_evidence('vehicle_listings', gen_random_uuid(), NULL, 'Not an evidence table at all')$q$);
  IF e <> 'unknown_evidence_table' THEN RAISE EXCEPTION 'FAILED non-evidence table accepted: %', e; END IF;
  e := pg_temp.err(format($q$SELECT public.vehicle_instance_relink_evidence('safety_inspections', %L, 'e3000000-0000-4000-8000-000000000001', 'Same car, confirmed by title history')$q$, v_row));
  IF e <> 'ok' THEN RAISE EXCEPTION 'FAILED valid relink refused: %', e; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'vehicle_evidence_relinked' AND entity_id = v_row::text) THEN
    RAISE EXCEPTION 'FAILED relink not audited';
  END IF;
  RAISE NOTICE 'ok  relink: managers only, reason required, same tenant and VIN only, audited';
END $$;

DO $$ BEGIN
  UPDATE public.vehicle_listings SET status = 'archived', archived_at = now(), archive_reason = 'left_feed'
   WHERE vin = '5N1DL1ES4RC334645';
  UPDATE public.vehicle_listings SET status = 'published', archived_at = NULL, archive_reason = NULL
   WHERE vin = '5N1DL1ES4RC334645';
  IF NOT EXISTS (SELECT 1 FROM public.vehicle_reappearance_reviews WHERE vin = '5N1DL1ES4RC334645' AND status = 'open') THEN
    RAISE EXCEPTION 'FAILED unarchive did not open a reappearance review';
  END IF;
  IF pg_temp.clear('5N1DL1ES4RC334645') = 'cleared_for_delivery' THEN
    RAISE EXCEPTION 'FAILED evidence still counts while the reappearance review is open';
  END IF;
  UPDATE public.vehicle_reappearance_reviews SET status = 'resolved', decision = 'restore_episode' WHERE vin = '5N1DL1ES4RC334645';
  IF pg_temp.clear('5N1DL1ES4RC334645') <> 'cleared_for_delivery' THEN
    RAISE EXCEPTION 'FAILED restored episode evidence does not count again';
  END IF;
  RAISE NOTICE 'ok  a car returning from archived is held until a manager reviews it';

  INSERT INTO public.vehicle_listings (tenant_id, vin) VALUES ('00000000-0000-0000-0000-0000000000a1', '1HGCM82633A004352');
  IF NOT EXISTS (SELECT 1 FROM public.vehicle_instances WHERE vin = '1HGCM82633A004352' AND opened_reason = 'initial' AND status = 'active') THEN
    RAISE EXCEPTION 'FAILED new stock did not open an episode';
  END IF;
  INSERT INTO public.vehicle_listings (tenant_id, vin) VALUES ('00000000-0000-0000-0000-0000000000a1', 'not-a-vin');
  RAISE NOTICE 'ok  new stock opens an initial episode; a bad VIN never breaks the listing write';
END $$;

DO $$
DECLARE e text;
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-00000000ad01');
  PERFORM public.vehicle_instance_isolation_enforce('00000000-0000-0000-0000-0000000000a1', false);
  CREATE FUNCTION pg_temp.noop() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RETURN NEW; END $f$;
  CREATE TRIGGER rtgip_emit AFTER INSERT ON public.vehicle_instances FOR EACH ROW EXECUTE FUNCTION pg_temp.noop();
  e := pg_temp.err($q$SELECT public.vehicle_instance_isolation_enforce('00000000-0000-0000-0000-0000000000a1', true)$q$);
  IF e NOT LIKE 'unreviewed_triggers_on_vehicle_instances%' THEN RAISE EXCEPTION 'FAILED enforce ignored an unknown trigger: %', e; END IF;
  DROP TRIGGER rtgip_emit ON public.vehicle_instances;
  IF pg_temp.clear('5N1AL1F83VC332076') <> 'cleared_for_delivery' THEN RAISE EXCEPTION 'FAILED relax did not restore legacy'; END IF;
  RAISE NOTICE 'ok  enforce refuses while unreviewed triggers listen on vehicle_instances; relax restores legacy';
END $$;
