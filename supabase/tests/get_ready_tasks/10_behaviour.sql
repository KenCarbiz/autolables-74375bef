-- Behaviour of 20261207050000_get_ready_ownership_deadlines.sql.
-- Each block raises on failure; the runner stops at the first error.
GRANT SELECT ON public.tenant_members TO authenticated;
INSERT INTO public.tenants VALUES ('00000000-0000-0000-0000-0000000000a1', 'Store A'), ('00000000-0000-0000-0000-0000000000b1', 'Store B');
INSERT INTO public.user_roles (user_id, role) VALUES ('00000000-0000-0000-0000-00000000ad01', 'admin');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c1', 'service_advisor'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c2', 'technician'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000d1', 'detail'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e1', 'used_car_manager'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000f1', 'salesperson'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a9', 'general_manager'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b9', 'used_car_manager');
INSERT INTO public.dealer_profiles VALUES ('00000000-0000-0000-0000-0000000000a1', '{}'), ('00000000-0000-0000-0000-0000000000b1', '{}');
INSERT INTO public.vehicles (vin) VALUES ('VIN00000000000001'), ('VIN00000000000002'), ('VIN00000000000003'), ('VIN00000000000004'), ('VIN00000000000005');
INSERT INTO public.vehicle_listings (tenant_id, vin, condition) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'used'), ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000002', 'used'),
  ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000003', 'used'), ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000004', 'used'),
  ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000005', 'used');
-- The listing insert may already have opened episodes; start every VIN clean.
SET session_replication_role = replica;
DELETE FROM public.vehicle_instances; DELETE FROM public.get_ready_records;
SET session_replication_role = origin;

CREATE FUNCTION pg_temp.err(q text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE q; RETURN 'ok'; EXCEPTION WHEN others THEN RETURN SQLERRM; END $$;
CREATE FUNCTION pg_temp.as_user(u text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('test.uid', u, false), set_config('request.jwt.claims', '', false) $$;
CREATE FUNCTION pg_temp.as_service() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('test.uid', '', false), set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
CREATE FUNCTION pg_temp.rec(v text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM public.get_ready_records WHERE vin = v $$;
CREATE FUNCTION pg_temp.task(v text, d text) RETURNS public.get_ready_tasks LANGUAGE sql AS $$
  SELECT t.* FROM public.get_ready_tasks t JOIN public.get_ready_records g ON g.id = t.get_ready_record_id
   WHERE g.vin = v AND t.department = d AND t.superseded_at IS NULL $$;

-- 1. An episode opening creates the record and one task per department.
INSERT INTO public.vehicle_instances (id, tenant_id, vin, opened_reason) VALUES
  ('e1000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'initial');
DO $$
DECLARE s public.get_ready_tasks; d public.get_ready_tasks; g public.get_ready_records;
BEGIN
  SELECT * INTO g FROM public.get_ready_records WHERE vin = 'VIN00000000000001';
  IF g.id IS NULL THEN RAISE EXCEPTION 'FAILED no record created on episode open'; END IF;
  IF g.vehicle_instance_id IS DISTINCT FROM 'e1000000-0000-4000-8000-000000000001' THEN RAISE EXCEPTION 'FAILED record not on the episode'; END IF;
  s := pg_temp.task('VIN00000000000001', 'service'); d := pg_temp.task('VIN00000000000001', 'detail');
  IF s.id IS NULL OR d.id IS NULL THEN RAISE EXCEPTION 'FAILED tasks missing'; END IF;
  IF (SELECT count(*) FROM public.get_ready_tasks) <> 2 THEN RAISE EXCEPTION 'FAILED expected 2 tasks (no vendor lines)'; END IF;
  IF s.owner_user_id NOT IN ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c2') OR s.assignment_source <> 'auto'
    THEN RAISE EXCEPTION 'FAILED service not auto-assigned to a service member: %', s.owner_user_id; END IF;
  IF d.owner_user_id IS DISTINCT FROM '00000000-0000-0000-0000-0000000000d1' THEN RAISE EXCEPTION 'FAILED detail owner %', d.owner_user_id; END IF;
  IF s.due_at <> g.get_ready_start_date + interval '48 hours' OR d.due_at <> g.get_ready_start_date + interval '24 hours'
    THEN RAISE EXCEPTION 'FAILED default deadlines'; END IF;
  IF (SELECT count(*) FROM public.get_ready_task_events WHERE event = 'created') <> 2 THEN RAISE EXCEPTION 'FAILED created events'; END IF;
  RAISE NOTICE 'ok  episode open: record + service/detail tasks, auto-assigned, 48h/24h deadlines';
END $$;

-- 2. Idempotent.
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM public.get_ready_sync_tasks(pg_temp.rec('VIN00000000000001'), true);
  r := public.get_ready_open_episode('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001');
  IF r->>'action' <> 'none' OR r->>'reason' <> 'already_current' THEN RAISE EXCEPTION 'FAILED re-open: %', r; END IF;
  UPDATE public.get_ready_records SET items = items WHERE vin = 'VIN00000000000001';
  IF (SELECT count(*) FROM public.get_ready_tasks) <> 2 OR (SELECT count(*) FROM public.get_ready_task_events) <> 2
    THEN RAISE EXCEPTION 'FAILED re-run created more tasks or events'; END IF;
  RAISE NOTICE 'ok  idempotent: re-sync, re-open and no-op writes change nothing';
END $$;

-- 3. Round robin and 4. the off switch and SLA setting.
INSERT INTO public.vehicle_instances (tenant_id, vin) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000002');
UPDATE public.dealer_profiles SET settings = '{"get_ready_auto_assign": "off", "get_ready_sla_hours": {"service": 6}}'
 WHERE tenant_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO public.vehicle_instances (tenant_id, vin) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000003');
UPDATE public.dealer_profiles SET settings = '{}' WHERE tenant_id = '00000000-0000-0000-0000-0000000000a1';
DO $$
DECLARE a uuid; b uuid; t public.get_ready_tasks;
BEGIN
  a := (pg_temp.task('VIN00000000000001', 'service')).owner_user_id;
  b := (pg_temp.task('VIN00000000000002', 'service')).owner_user_id;
  IF b IS NULL OR a = b THEN RAISE EXCEPTION 'FAILED round robin gave the same owner twice: % %', a, b; END IF;
  t := pg_temp.task('VIN00000000000003', 'service');
  IF t.owner_user_id IS NOT NULL OR t.assignment_source <> 'unassigned' THEN RAISE EXCEPTION 'FAILED auto-assign off still assigned'; END IF;
  IF t.due_at <> (SELECT get_ready_start_date FROM public.get_ready_records WHERE vin = 'VIN00000000000003') + interval '6 hours'
    THEN RAISE EXCEPTION 'FAILED dealer SLA hours ignored'; END IF;
  RAISE NOTICE 'ok  round robin spreads work; auto-assign off leaves tasks unassigned; dealer SLA hours apply';
END $$;

-- 5. Started, completed, reopened.
UPDATE public.get_ready_records SET items = (SELECT jsonb_agg(CASE WHEN x->>'department' = 'detail' THEN x || '{"status":"complete"}' ELSE x END) FROM jsonb_array_elements(items) x)
 WHERE vin = 'VIN00000000000001';
UPDATE public.get_ready_records SET items = (SELECT jsonb_agg(x || '{"status":"complete"}') FROM jsonb_array_elements(items) x)
 WHERE vin = 'VIN00000000000001';
DO $$
DECLARE s public.get_ready_tasks; d public.get_ready_tasks;
BEGIN
  s := pg_temp.task('VIN00000000000001', 'service'); d := pg_temp.task('VIN00000000000001', 'detail');
  IF d.completed_at IS NULL OR d.started_at IS NULL OR s.completed_at IS NULL THEN RAISE EXCEPTION 'FAILED completion not stamped'; END IF;
  IF (SELECT count(*) FROM public.get_ready_task_events WHERE event = 'completed') <> 2 THEN RAISE EXCEPTION 'FAILED completed events'; END IF;
END $$;
UPDATE public.get_ready_records SET items = (SELECT jsonb_agg(CASE WHEN x->>'department' = 'service' THEN x || '{"status":"pending"}' ELSE x END) FROM jsonb_array_elements(items) x)
 WHERE vin = 'VIN00000000000001';
DO $$
BEGIN
  IF (pg_temp.task('VIN00000000000001', 'service')).completed_at IS NOT NULL THEN RAISE EXCEPTION 'FAILED service did not reopen'; END IF;
  IF (pg_temp.task('VIN00000000000001', 'detail')).completed_at IS NULL THEN RAISE EXCEPTION 'FAILED detail reopened too'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.get_ready_task_events WHERE event = 'reopened') THEN RAISE EXCEPTION 'FAILED no reopened event'; END IF;
  RAISE NOTICE 'ok  completion and start timestamps follow the lines; a line back to pending reopens only its department';
END $$;

-- 6. Board scoping and cross-tenant refusal.
DO $$
DECLARE b jsonb;
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
  b := public.get_ready_task_board('00000000-0000-0000-0000-0000000000a1');
  IF b->'departments' <> '["service"]' OR EXISTS (SELECT 1 FROM jsonb_array_elements(b->'tasks') x WHERE x->>'department' <> 'service')
    THEN RAISE EXCEPTION 'FAILED advisor sees other departments: %', b->'departments'; END IF;
  IF jsonb_array_length(b->'can_reassign') <> 0 OR jsonb_array_length(b->'assignable') <> 0 THEN RAISE EXCEPTION 'FAILED advisor may reassign'; END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
  b := public.get_ready_task_board('00000000-0000-0000-0000-0000000000a1');
  IF b->'departments' <> '["service", "detail", "vendor"]' OR (b->'summary'->>'open')::int <> 5 THEN RAISE EXCEPTION 'FAILED manager board: %', b->'summary'; END IF;
  IF (b->'summary'->>'unassigned')::int <> 2 THEN RAISE EXCEPTION 'FAILED unassigned count %', b->'summary'; END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
  b := public.get_ready_task_board('00000000-0000-0000-0000-0000000000a1');
  IF jsonb_array_length(b->'tasks') <> 0 THEN RAISE EXCEPTION 'FAILED salesperson sees Get Ready tasks'; END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000b9');
  IF pg_temp.err($q$SELECT public.get_ready_task_board('00000000-0000-0000-0000-0000000000a1')$q$) <> 'not_a_member'
    THEN RAISE EXCEPTION 'FAILED other tenant reads the board'; END IF;
  RAISE NOTICE 'ok  board: department-scoped, managers see all, sales see none, other tenant refused';
END $$;

-- 7. Reassignment.
DO $$
DECLARE t uuid := (pg_temp.task('VIN00000000000002', 'service')).id; prev uuid := (pg_temp.task('VIN00000000000002', 'service')).owner_user_id;
  other uuid; e text;
BEGIN
  other := CASE WHEN prev = '00000000-0000-0000-0000-0000000000c1' THEN '00000000-0000-0000-0000-0000000000c2'::uuid ELSE '00000000-0000-0000-0000-0000000000c1'::uuid END;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
  e := pg_temp.err(format('SELECT public.get_ready_reassign_task(%L, %L, %L)', t, other, 'taking this one over'));
  IF e <> 'not_authorized' THEN RAISE EXCEPTION 'FAILED advisor reassigned: %', e; END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000b9');
  e := pg_temp.err(format('SELECT public.get_ready_reassign_task(%L, %L, %L)', t, other, 'cross tenant attempt'));
  IF e <> 'not_authorized' THEN RAISE EXCEPTION 'FAILED other tenant reassigned: %', e; END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
  e := pg_temp.err(format('SELECT public.get_ready_reassign_task(%L, %L, %L)', t, other, 'short'));
  IF e <> 'reason_required' THEN RAISE EXCEPTION 'FAILED short reason: %', e; END IF;
  e := pg_temp.err(format('SELECT public.get_ready_reassign_task(%L, %L, %L)', t, '00000000-0000-0000-0000-0000000000b9', 'move to the other store tech'));
  IF e <> 'assignee_not_a_member' THEN RAISE EXCEPTION 'FAILED assignee from another tenant: %', e; END IF;
  e := pg_temp.err(format('SELECT public.get_ready_reassign_task(%L, %L, %L)', t, other, 'Advisor out sick today'));
  IF e <> 'ok' THEN RAISE EXCEPTION 'FAILED manager reassign: %', e; END IF;
  IF (SELECT owner_user_id FROM public.get_ready_tasks WHERE id = t) <> other OR (SELECT reassigned_count FROM public.get_ready_tasks WHERE id = t) <> 1
    THEN RAISE EXCEPTION 'FAILED reassignment not recorded'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.get_ready_task_events WHERE task_id = t AND event = 'reassigned' AND from_user = prev AND to_user = other
                   AND reason = 'Advisor out sick today' AND actor = '00000000-0000-0000-0000-0000000000e1')
    THEN RAISE EXCEPTION 'FAILED reassign event'; END IF;
  e := pg_temp.err(format('SELECT public.get_ready_reassign_task(%L, %L, %L)', (pg_temp.task('VIN00000000000001', 'detail')).id, other, 'finished already though'));
  IF e <> 'task_closed' THEN RAISE EXCEPTION 'FAILED closed task reassigned: %', e; END IF;
  e := pg_temp.err($q$UPDATE public.get_ready_task_events SET reason = 'x'$q$);
  IF e NOT LIKE '%append-only%' THEN RAISE EXCEPTION 'FAILED events editable: %', e; END IF;
  RAISE NOTICE 'ok  reassignment: managers only, reason required, same-tenant assignee, audited, closed tasks refused';
END $$;

-- 8. Escalation.
SELECT pg_temp.as_user('');
UPDATE public.get_ready_tasks SET due_at = now() - interval '1 hour'
 WHERE id = (pg_temp.task('VIN00000000000002', 'service')).id;
DO $$
DECLARE r jsonb; t uuid := (pg_temp.task('VIN00000000000002', 'service')).id; n int;
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
  IF pg_temp.err('SELECT public.get_ready_escalate_overdue(true)') <> 'not_authorized' THEN RAISE EXCEPTION 'FAILED manager may run escalation'; END IF;
  PERFORM pg_temp.as_service();
  r := public.get_ready_escalate_overdue(false);
  IF (r->>'to_level_1')::int <> 1 OR EXISTS (SELECT 1 FROM public.user_notifications) THEN RAISE EXCEPTION 'FAILED dry run: %', r; END IF;
  r := public.get_ready_escalate_overdue(true);
  SELECT count(*) INTO n FROM public.user_notifications WHERE type = 'get_ready_overdue';
  IF n <> 2 OR NOT EXISTS (SELECT 1 FROM public.user_notifications WHERE user_id = '00000000-0000-0000-0000-0000000000e1')
     OR (SELECT escalation_level FROM public.get_ready_tasks WHERE id = t) <> 1
    THEN RAISE EXCEPTION 'FAILED level 1 (owner + UCM): % notes, %', n, r; END IF;
  r := public.get_ready_escalate_overdue(true);
  IF (r->>'to_level_1')::int <> 0 OR (SELECT count(*) FROM public.user_notifications) <> 2 THEN RAISE EXCEPTION 'FAILED level 1 repeated: %', r; END IF;
  UPDATE public.get_ready_tasks SET due_at = now() - interval '30 hours' WHERE id = t;
  r := public.get_ready_escalate_overdue(true);
  IF (r->>'to_level_2')::int <> 1 OR NOT EXISTS (SELECT 1 FROM public.user_notifications WHERE user_id = '00000000-0000-0000-0000-0000000000a9')
     OR (SELECT escalation_level FROM public.get_ready_tasks WHERE id = t) <> 2
    THEN RAISE EXCEPTION 'FAILED level 2 (GM): %', r; END IF;
  IF EXISTS (SELECT 1 FROM public.user_notifications WHERE user_id = '00000000-0000-0000-0000-0000000000f1' OR tenant_id <> '00000000-0000-0000-0000-0000000000a1')
    THEN RAISE EXCEPTION 'FAILED notified sales or another tenant'; END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
  IF (public.get_ready_task_board('00000000-0000-0000-0000-0000000000a1')->'summary'->>'overdue')::int <> 1 THEN RAISE EXCEPTION 'FAILED board overdue'; END IF;
  RAISE NOTICE 'ok  escalation: operator only, dry run writes nothing, level 1 owner+UCM, level 2 GM, never repeats';
END $$;

-- 9. Reacquisition resets the record for the new stay; restore does not.
SELECT pg_temp.as_user('');
INSERT INTO public.get_ready_invoices (get_ready_record_id) VALUES (pg_temp.rec('VIN00000000000001'));
UPDATE public.vehicle_instances SET status = 'disposed', disposition = 'sold' WHERE vin = 'VIN00000000000001';
INSERT INTO public.vehicle_instances (id, tenant_id, vin, opened_reason, previous_instance_id) VALUES
  ('e1000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'reacquisition', 'e1000000-0000-4000-8000-000000000001');
DO $$
DECLARE g public.get_ready_records; h public.get_ready_episode_history;
BEGIN
  SELECT * INTO g FROM public.get_ready_records WHERE vin = 'VIN00000000000001';
  IF g.vehicle_instance_id <> 'e1000000-0000-4000-8000-000000000002' THEN RAISE EXCEPTION 'FAILED record not moved to the new stay'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(g.items) x WHERE x->>'status' <> 'pending') OR g.status <> 'pending' OR g.get_ready_complete_date IS NOT NULL
    THEN RAISE EXCEPTION 'FAILED prior work carried into the new stay'; END IF;
  SELECT * INTO h FROM public.get_ready_episode_history WHERE get_ready_record_id = g.id;
  IF h.prior_instance_id <> 'e1000000-0000-4000-8000-000000000001' OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(h.snapshot->'items') x WHERE x->>'status' = 'complete')
     OR jsonb_array_length(h.snapshot->'invoice_ids') <> 1 THEN RAISE EXCEPTION 'FAILED snapshot of the prior stay'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(g.items) a JOIN jsonb_array_elements(h.snapshot->'items') b ON a->>'id' = b->>'id')
    THEN RAISE EXCEPTION 'FAILED line ids reused across stays'; END IF;
  IF (SELECT count(*) FROM public.get_ready_tasks WHERE get_ready_record_id = g.id AND vehicle_instance_id = 'e1000000-0000-4000-8000-000000000001' AND superseded_at IS NOT NULL) <> 2
    THEN RAISE EXCEPTION 'FAILED old-stay tasks (open and completed) not all superseded'; END IF;
  IF (SELECT count(*) FROM public.get_ready_tasks WHERE get_ready_record_id = g.id AND vehicle_instance_id = g.vehicle_instance_id
        AND completed_at IS NULL AND owner_user_id IS NOT NULL) <> 2 THEN RAISE EXCEPTION 'FAILED new-stay tasks not created and assigned'; END IF;
  IF pg_temp.err($q$DELETE FROM public.get_ready_episode_history$q$) NOT LIKE '%append-only%' THEN RAISE EXCEPTION 'FAILED history deletable'; END IF;
  RAISE NOTICE 'ok  reacquisition: prior stay snapshotted, every line pending with new ids, old tasks superseded, new tasks assigned';
END $$;
UPDATE public.vehicle_instances SET status = 'disposed' WHERE vin = 'VIN00000000000002';
INSERT INTO public.vehicle_instances (id, tenant_id, vin, opened_reason) VALUES
  ('e2000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000002', 'restore');
DO $$
DECLARE g public.get_ready_records; t uuid;
BEGIN
  SELECT * INTO g FROM public.get_ready_records WHERE vin = 'VIN00000000000002';
  IF g.vehicle_instance_id <> 'e2000000-0000-4000-8000-000000000002' THEN RAISE EXCEPTION 'FAILED restore not linked'; END IF;
  IF EXISTS (SELECT 1 FROM public.get_ready_episode_history WHERE get_ready_record_id = g.id) THEN RAISE EXCEPTION 'FAILED restore reset the record'; END IF;
  t := (pg_temp.task('VIN00000000000002', 'service')).id;
  IF (SELECT escalation_level FROM public.get_ready_tasks WHERE id = t) <> 2 OR (SELECT vehicle_instance_id FROM public.get_ready_tasks WHERE id = t) <> g.vehicle_instance_id
    THEN RAISE EXCEPTION 'FAILED restore did not keep the same task'; END IF;
  IF (SELECT count(*) FROM public.get_ready_tasks WHERE get_ready_record_id = g.id) <> 2 THEN RAISE EXCEPTION 'FAILED restore duplicated tasks'; END IF;
  RAISE NOTICE 'ok  restore: same stay, record relinked, tasks carried over, nothing reset';
END $$;

-- 10. A transfer-in that came back as used after leaving with only detail
-- work gains a service line.
UPDATE public.get_ready_records SET items = '[{"id":"x1","department":"detail","label":"Detail","status":"complete"}]' WHERE vin = 'VIN00000000000003';
UPDATE public.vehicle_instances SET status = 'disposed' WHERE vin = 'VIN00000000000003';
INSERT INTO public.vehicle_instances (tenant_id, vin, opened_reason) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000003', 'transfer_in');
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.get_ready_records g, jsonb_array_elements(g.items) x
                  WHERE g.vin = 'VIN00000000000003' AND x->>'department' = 'service' AND x->>'status' = 'pending')
    THEN RAISE EXCEPTION 'FAILED transfer-in used car has no service line'; END IF;
  IF (pg_temp.task('VIN00000000000003', 'service')).id IS NULL THEN RAISE EXCEPTION 'FAILED no service task after transfer-in'; END IF;
  RAISE NOTICE 'ok  transfer-in resets too and a used car always gets a service line';
END $$;

-- 11. Backfill: operator only, dry run first, never auto-assigns.
SET session_replication_role = replica;
INSERT INTO public.get_ready_records (tenant_id, vin, items) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000005',
  '[{"id":"y1","department":"service","label":"Oil","status":"pending"},{"id":"y2","department":"vendor","label":"Tint","status":"pending"}]');
SET session_replication_role = origin;
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
  IF pg_temp.err($q$SELECT public.get_ready_tasks_backfill('00000000-0000-0000-0000-0000000000a1', true)$q$) <> 'not_authorized' THEN RAISE EXCEPTION 'FAILED dealer backfill'; END IF;
  PERFORM pg_temp.as_service();
  r := public.get_ready_tasks_backfill('00000000-0000-0000-0000-0000000000a1', false);
  IF (r->>'records')::int <> 1 OR (SELECT count(*) FROM public.get_ready_tasks t JOIN public.get_ready_records g ON g.id = t.get_ready_record_id WHERE g.vin = 'VIN00000000000005') <> 0
    THEN RAISE EXCEPTION 'FAILED dry run: %', r; END IF;
  r := public.get_ready_tasks_backfill('00000000-0000-0000-0000-0000000000a1', true);
  IF (r->>'tasks_created')::int <> 2 OR EXISTS (SELECT 1 FROM public.get_ready_tasks t JOIN public.get_ready_records g ON g.id = t.get_ready_record_id
       WHERE g.vin = 'VIN00000000000005' AND t.owner_user_id IS NOT NULL) THEN RAISE EXCEPTION 'FAILED apply: %', r; END IF;
  IF (public.get_ready_tasks_backfill('00000000-0000-0000-0000-0000000000a1', true)->>'records')::int <> 0 THEN RAISE EXCEPTION 'FAILED backfill not idempotent'; END IF;
  RAISE NOTICE 'ok  backfill: operator only, dry run writes nothing, apply leaves tasks unassigned, re-run is a no-op';
END $$;

-- 12. Row security and the isolation switch.
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000b9');
SET ROLE authenticated;
DO $$
BEGIN
  IF (SELECT count(*) FROM public.get_ready_tasks) <> 0 THEN RAISE EXCEPTION 'FAILED other tenant reads tasks'; END IF;
  IF pg_temp.err($q$UPDATE public.get_ready_tasks SET owner_user_id = NULL$q$) NOT LIKE 'permission denied%' THEN RAISE EXCEPTION 'FAILED authenticated may write tasks'; END IF;
END $$;
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
DO $$
BEGIN
  IF (SELECT count(*) FROM public.get_ready_tasks) = 0 THEN RAISE EXCEPTION 'FAILED member cannot read own tasks'; END IF;
  IF pg_temp.err($q$SELECT public.get_ready_escalate_overdue(false)$q$) NOT LIKE 'permission denied%' THEN RAISE EXCEPTION 'FAILED authenticated may call escalation'; END IF;
END $$;
RESET ROLE;
SET ROLE anon;
DO $$ BEGIN
  IF pg_temp.err($q$SELECT count(*) FROM public.get_ready_tasks$q$) NOT LIKE 'permission denied%' THEN RAISE EXCEPTION 'FAILED anon reads tasks'; END IF;
  RAISE NOTICE 'ok  row security: tenant-scoped reads, no client writes, anon refused';
END $$;
RESET ROLE;
DO $$
DECLARE e text;
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-00000000ad01');
  PERFORM public.vehicle_instance_isolation_backfill('00000000-0000-0000-0000-0000000000a1', true);
  e := pg_temp.err($q$SELECT public.vehicle_instance_isolation_enforce('00000000-0000-0000-0000-0000000000a1', true)$q$);
  IF e <> 'ok' THEN RAISE EXCEPTION 'FAILED enforce refused with the reviewed Get Ready trigger: %', e; END IF;
  CREATE FUNCTION pg_temp.noop() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END';
  CREATE TRIGGER zz_unreviewed AFTER INSERT ON public.vehicle_instances FOR EACH ROW EXECUTE FUNCTION pg_temp.noop();
  e := pg_temp.err($q$SELECT public.vehicle_instance_isolation_enforce('00000000-0000-0000-0000-0000000000a1', true)$q$);
  IF e NOT LIKE 'unreviewed_triggers_on_vehicle_instances%' THEN RAISE EXCEPTION 'FAILED unreviewed trigger allowed: %', e; END IF;
  DROP TRIGGER zz_unreviewed ON public.vehicle_instances;
  RAISE NOTICE 'ok  isolation switch accepts the reviewed Get Ready trigger and still refuses any other';
END $$;

-- 13. A failed episode sync never blocks the custody write and leaves a trace.
ALTER TABLE public.get_ready_records ADD CONSTRAINT zz_plant CHECK (vin <> 'VIN00000000000004');
INSERT INTO public.vehicle_instances (tenant_id, vin) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000004');
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.vehicle_instances WHERE vin = 'VIN00000000000004') THEN RAISE EXCEPTION 'FAILED custody write blocked'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'get_ready_episode_sync_failed' AND details->>'vin' = 'VIN00000000000004')
    THEN RAISE EXCEPTION 'FAILED sync failure left no trace'; END IF;
  RAISE NOTICE 'ok  a failed Get Ready sync never blocks custody and is recorded in the audit log';
END $$;
ALTER TABLE public.get_ready_records DROP CONSTRAINT zz_plant;
