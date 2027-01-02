-- Behaviour of supabase/proposed/ops/harte_isolation_*.sql. Stops on the
-- first FAILED.
\set T '''3f0f97f5-4151-4e32-88ef-e2d6fc5a3142'''
SET session_replication_role = replica;
INSERT INTO public.tenants VALUES (:T, 'Harte');
INSERT INTO public.vehicles (vin) VALUES ('5N1AL1F83VC332076');
INSERT INTO public.vehicle_listings (id, tenant_id, vin, status) VALUES
  ('10000000-0000-4000-8000-000000000001', :T, '5N1AL1F83VC332076', 'published'),
  ('10000000-0000-4000-8000-000000000002', :T, '5n1dl1es4rc334645 ', 'published');
INSERT INTO public.vehicle_instances (id, tenant_id, vin, status, custody_state, created_at) VALUES
  ('e1000000-0000-4000-8000-000000000001', :T, '5N1AL1F83VC332076', 'active', 'in_stock', now() - interval '30 days');
INSERT INTO public.safety_inspections (tenant_id, vin, status, created_at) VALUES
  (:T, '5N1AL1F83VC332076', 'signed', now() - interval '10 days'),
  (:T, '5N1DL1ES4RC334645', 'draft', now() - interval '2 days');
INSERT INTO public.addendums (tenant_id, vehicle_vin, created_at) VALUES (:T, '5N1AL1F83VC332076', now() - interval '9 days');
INSERT INTO public.get_ready_records (tenant_id, vin, created_at) VALUES
  (:T, '5N1AL1F83VC332076', now() - interval '20 days'), (:T, '5N1DL1ES4RC334645', now() - interval '2 days');
INSERT INTO public.vehicle_delivery_clearance (tenant_id, vin, state) VALUES (:T, '5N1AL1F83VC332076', 'blocked');
-- Another dealer's evidence must not move.
INSERT INTO public.safety_inspections (tenant_id, vin, status) VALUES ('00000000-0000-0000-0000-0000000000b2', '5N1AL1F83VC332076', 'signed');
SET session_replication_role = origin;

CREATE TEMP TABLE before_state AS
  SELECT 'si' t, id, vehicle_instance_id, vehicle_instance_link FROM public.safety_inspections
  UNION ALL SELECT 'ad', id, vehicle_instance_id, vehicle_instance_link FROM public.addendums
  UNION ALL SELECT 'gr', id, vehicle_instance_id, vehicle_instance_link FROM public.get_ready_records;
CREATE FUNCTION pg_temp.drift() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM (
    (SELECT 'si' t, id, vehicle_instance_id, vehicle_instance_link FROM public.safety_inspections
     UNION ALL SELECT 'ad', id, vehicle_instance_id, vehicle_instance_link FROM public.addendums
     UNION ALL SELECT 'gr', id, vehicle_instance_id, vehicle_instance_link FROM public.get_ready_records)
    EXCEPT SELECT * FROM before_state) d $$;

\o /dev/null
\i ../../proposed/ops/harte_isolation_00_precheck.sql
\o
DO $$ BEGIN
  IF pg_temp.drift() <> 0 OR (SELECT count(*) FROM public.vehicle_instances) <> 1
     OR EXISTS (SELECT 1 FROM public.vehicle_instance_isolation_rollout) THEN
    RAISE EXCEPTION 'FAILED precheck changed data';
  END IF;
  RAISE NOTICE 'ok  precheck (both dry runs) changes nothing';
END $$;

\o /dev/null
\i ../../proposed/ops/harte_isolation_10_link.sql
\o
DO $$ DECLARE v_new uuid; BEGIN
  SELECT id INTO v_new FROM public.vehicle_instances WHERE vin = '5N1DL1ES4RC334645' AND opened_reason = 'backfill' AND status = 'active';
  IF v_new IS NULL THEN RAISE EXCEPTION 'FAILED no episode opened for the listing without one'; END IF;
  IF (SELECT vehicle_instance_id FROM public.get_ready_records WHERE vin = '5N1DL1ES4RC334645') IS DISTINCT FROM v_new THEN
    RAISE EXCEPTION 'FAILED Get Ready record not linked to the new episode';
  END IF;
  IF (SELECT vehicle_instance_id FROM public.safety_inspections WHERE vin = '5N1DL1ES4RC334645') IS DISTINCT FROM v_new THEN
    RAISE EXCEPTION 'FAILED new VIN inspection not linked';
  END IF;
  IF EXISTS (SELECT 1 FROM public.safety_inspections WHERE tenant_id = '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142' AND vehicle_instance_id IS NULL)
     OR EXISTS (SELECT 1 FROM public.addendums WHERE vehicle_instance_id IS DISTINCT FROM 'e1000000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION 'FAILED Harte evidence left unlinked';
  END IF;
  IF EXISTS (SELECT 1 FROM public.safety_inspections WHERE tenant_id <> '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142' AND vehicle_instance_id IS NOT NULL) THEN
    RAISE EXCEPTION 'FAILED another dealer''s evidence was linked';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vehicle_instance_isolation_rollout WHERE backfilled_at IS NOT NULL AND enforced_at IS NULL) THEN
    RAISE EXCEPTION 'FAILED rollout row not backfilled-only';
  END IF;
  IF public.vehicle_instance_isolation_enforced('3f0f97f5-4151-4e32-88ef-e2d6fc5a3142') THEN
    RAISE EXCEPTION 'FAILED step 1 enforced isolation';
  END IF;
  RAISE NOTICE 'ok  step 1 opens the missing episode, links all Harte evidence, leaves enforcement off and other dealers alone';
END $$;

\o /dev/null
\i ../../proposed/ops/harte_isolation_20_enforce.sql
\o
DO $$ BEGIN
  IF NOT public.vehicle_instance_isolation_enforced('3f0f97f5-4151-4e32-88ef-e2d6fc5a3142') THEN
    RAISE EXCEPTION 'FAILED step 2 did not enforce';
  END IF;
  RAISE NOTICE 'ok  step 2 enforces (reviewed Get Ready trigger accepted)';
END $$;

\set ON_ERROR_STOP off
\o /dev/null
\i ../../proposed/ops/harte_isolation_10_link.rollback.sql
\o
ROLLBACK;
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.vehicle_instances WHERE opened_reason = 'backfill') THEN
    RAISE EXCEPTION 'FAILED link rollback ran while enforced';
  END IF;
  RAISE NOTICE 'ok  link rollback refuses while isolation is enforced';
END $$;

\o /dev/null
\i ../../proposed/ops/harte_isolation_20_enforce.rollback.sql
\i ../../proposed/ops/harte_isolation_10_link.rollback.sql
\o
DO $$ BEGIN
  IF pg_temp.drift() <> 0 THEN RAISE EXCEPTION 'FAILED rollback left % changed links', pg_temp.drift(); END IF;
  IF (SELECT count(*) FROM public.vehicle_instances) <> 1 THEN RAISE EXCEPTION 'FAILED backfill episode not removed'; END IF;
  IF EXISTS (SELECT 1 FROM public.vehicle_instance_isolation_rollout) THEN RAISE EXCEPTION 'FAILED rollout row not restored'; END IF;
  IF to_regnamespace('ops_rollout') IS NOT NULL THEN RAISE EXCEPTION 'FAILED snapshot schema left behind'; END IF;
  RAISE NOTICE 'ok  relax + link rollback restore every link, episode and the rollout row';
END $$;

-- A VIN with two episodes and unlinked evidence must abort step 1 whole.
SET session_replication_role = replica;
INSERT INTO public.vehicles (vin) VALUES ('JN1BJ1CW5LW123456');
INSERT INTO public.vehicle_instances (tenant_id, vin, status, custody_state, created_at) VALUES
  (:T, 'JN1BJ1CW5LW123456', 'disposed', 'delivered', now() - interval '400 days'),
  (:T, 'JN1BJ1CW5LW123456', 'active', 'in_stock', now() - interval '5 days');
INSERT INTO public.safety_inspections (tenant_id, vin, status, created_at) VALUES (:T, 'JN1BJ1CW5LW123456', 'signed', now() - interval '380 days');
SET session_replication_role = origin;
\set ON_ERROR_STOP off
\o /dev/null
\i ../../proposed/ops/harte_isolation_10_link.sql
\o
ROLLBACK;
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.vehicle_instances WHERE opened_reason = 'backfill')
     OR EXISTS (SELECT 1 FROM public.vehicle_instance_isolation_rollout)
     OR to_regnamespace('ops_rollout') IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.safety_inspections WHERE vehicle_instance_link IS NOT NULL) THEN
    RAISE EXCEPTION 'FAILED a quarantine did not abort step 1 cleanly';
  END IF;
  RAISE NOTICE 'ok  any quarantine aborts step 1 with nothing written';
END $$;
