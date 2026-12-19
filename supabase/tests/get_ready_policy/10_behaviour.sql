-- Behaviour of 20261207070000_get_ready_policy_holds.sql.
-- Each block raises on failure; the runner stops at the first error.
GRANT SELECT ON public.tenant_members TO authenticated;
INSERT INTO public.tenants VALUES ('00000000-0000-0000-0000-0000000000a1', 'Store A'), ('00000000-0000-0000-0000-0000000000b1', 'Store B');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c1', 'service_advisor'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c2', 'technician'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c9', 'service_manager'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000d1', 'detail'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e1', 'used_car_manager'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000f1', 'salesperson'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a8', 'gsm'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a9', 'general_manager'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b9', 'general_manager');
INSERT INTO public.dealer_profiles VALUES ('00000000-0000-0000-0000-0000000000a1', '{}'), ('00000000-0000-0000-0000-0000000000b1', '{}');
INSERT INTO public.vehicles (vin) SELECT 'VIN0000000000000' || n FROM generate_series(1, 6) n;
INSERT INTO public.vehicle_listings (tenant_id, vin, condition) SELECT '00000000-0000-0000-0000-0000000000a1', 'VIN0000000000000' || n, 'used' FROM generate_series(1, 6) n;
SET session_replication_role = replica;
DELETE FROM public.vehicle_instances; DELETE FROM public.get_ready_records;
SET session_replication_role = origin;

CREATE FUNCTION pg_temp.err(q text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE q; RETURN 'ok'; EXCEPTION WHEN others THEN RETURN SQLERRM; END $$;
CREATE FUNCTION pg_temp.as_user(u text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('test.uid', u, false), set_config('request.jwt.claims', '', false) $$;
CREATE FUNCTION pg_temp.as_service() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('test.uid', '', false), set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
CREATE FUNCTION pg_temp.task(v text, d text) RETURNS public.get_ready_tasks LANGUAGE sql AS $$
  SELECT t.* FROM public.get_ready_tasks t WHERE t.vin = v AND t.department = d AND t.superseded_at IS NULL ORDER BY created_at DESC LIMIT 1 $$;
CREATE FUNCTION pg_temp.near(a timestamptz, b timestamptz) RETURNS boolean LANGUAGE sql AS $$
  SELECT abs(extract(epoch FROM a - b)) < 5 $$;

-- 1. Business-hours clock: open hours, Sunday closed, holidays skipped.
DO $$
DECLARE p jsonb := public.get_ready_policy('00000000-0000-0000-0000-0000000000a1');
BEGIN
  IF p->'targets'->'service'->>'hours' <> '48' OR p->'targets'->'approval'->>'basis' <> 'business'
     OR p->'targets'->'approval'->>'hours' <> '4' OR p->'targets'->'detail'->>'after' <> 'service_release'
     OR (p->>'install_before_delivery')::boolean IS NOT TRUE OR p->'escalation'->>'level2_after_hours' <> '24'
    THEN RAISE EXCEPTION 'FAILED defaults: %', p; END IF;
  IF public.get_ready_add_business_hours(p, '2026-12-11 22:00Z', 4) <> '2026-12-12 16:00Z'
    THEN RAISE EXCEPTION 'FAILED Fri 17:00 ET + 4 business h = %', public.get_ready_add_business_hours(p, '2026-12-11 22:00Z', 4); END IF;
  IF public.get_ready_add_business_hours(p || '{"holidays":["2026-12-12"]}', '2026-12-11 22:00Z', 4) <> '2026-12-14 16:00Z'
    THEN RAISE EXCEPTION 'FAILED holiday + Sunday not skipped'; END IF;
  IF public.get_ready_add_business_hours(p, '2026-12-13 15:00Z', 1) <> '2026-12-14 14:00Z'
    THEN RAISE EXCEPTION 'FAILED Sunday start'; END IF;
  IF public.get_ready_business_seconds(p, '2026-12-11 22:00Z', '2026-12-12 16:00Z') <> 4 * 3600
    THEN RAISE EXCEPTION 'FAILED business seconds'; END IF;
  RAISE NOTICE 'ok  business clock: Fri 17:00 + 4h = Sat 11:00; holiday and closed Sunday skipped; defaults 48 / 4 business / 24 after service';
END $$;

-- 2. Policy editing: rooftop admins only, validated, audited.
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
  IF pg_temp.err($q$SELECT public.get_ready_policy_set('00000000-0000-0000-0000-0000000000a1', '{}')$q$) <> 'not_authorized'
    THEN RAISE EXCEPTION 'FAILED UCM edited the policy'; END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000b9');
  IF pg_temp.err($q$SELECT public.get_ready_policy_set('00000000-0000-0000-0000-0000000000a1', '{}')$q$) <> 'not_authorized'
    THEN RAISE EXCEPTION 'FAILED other rooftop GM edited the policy'; END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000a9');
  IF pg_temp.err($q$SELECT public.get_ready_policy_set('00000000-0000-0000-0000-0000000000a1', '{"timezone":"Mars/Base"}')$q$) <> 'invalid_timezone'
    THEN RAISE EXCEPTION 'FAILED bad timezone accepted'; END IF;
  IF pg_temp.err($q$SELECT public.get_ready_policy_set('00000000-0000-0000-0000-0000000000a1', '{"color":"red"}')$q$) NOT LIKE 'invalid_policy_key%'
    THEN RAISE EXCEPTION 'FAILED unknown key accepted'; END IF;
  IF pg_temp.err($q$SELECT public.get_ready_policy_set('00000000-0000-0000-0000-0000000000a1', '{"business_hours":{"mon":["18:00","08:00"]}}')$q$) NOT LIKE 'invalid_business_hours%'
    THEN RAISE EXCEPTION 'FAILED inverted hours accepted'; END IF;
  IF pg_temp.err($q$SELECT public.get_ready_policy_set('00000000-0000-0000-0000-0000000000a1', '{"targets":{"service":{"hours":0}}}')$q$) NOT LIKE 'invalid_target%'
    THEN RAISE EXCEPTION 'FAILED zero target accepted'; END IF;
  IF pg_temp.err($q$SELECT public.get_ready_policy_set('00000000-0000-0000-0000-0000000000a1', '{"assignees":{"service":["00000000-0000-0000-0000-0000000000b9"]}}')$q$) <> 'assignee_not_a_member'
    THEN RAISE EXCEPTION 'FAILED other rooftop user accepted as assignee'; END IF;
  IF pg_temp.err($q$SELECT public.get_ready_policy_set('00000000-0000-0000-0000-0000000000a1', '{"escalation":{"level2_users":["00000000-0000-0000-0000-0000000000b9"]}}')$q$) <> 'escalation_recipient_not_a_member'
    THEN RAISE EXCEPTION 'FAILED other rooftop user accepted as recipient'; END IF;
  r := public.get_ready_policy_set('00000000-0000-0000-0000-0000000000a1',
    '{"business_hours":{"mon":["08:00","18:00"],"tue":["08:00","18:00"],"wed":["08:00","18:00"],"thu":["08:00","18:00"],"fri":["08:00","18:00"],"sat":["08:00","14:00"]},
      "assignees":{"service":["00000000-0000-0000-0000-0000000000c2"]},
      "escalation":{"level2_after_hours":24,"level2_basis":"calendar"}}');
  IF r->'assignees'->'service'->>0 <> '00000000-0000-0000-0000-0000000000c2' OR r->>'configured' <> 'true' THEN RAISE EXCEPTION 'FAILED policy not saved: %', r; END IF;
  IF (SELECT count(*) FROM public.get_ready_policy_events) <> 1 THEN RAISE EXCEPTION 'FAILED policy change not audited'; END IF;
  IF pg_temp.err('DELETE FROM public.get_ready_policy_events') NOT LIKE '%append-only%' THEN RAISE EXCEPTION 'FAILED policy events deletable'; END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000b9');
  IF pg_temp.err($q$SELECT public.get_ready_policy_get('00000000-0000-0000-0000-0000000000a1')$q$) <> 'not_a_member'
    THEN RAISE EXCEPTION 'FAILED other rooftop reads the policy'; END IF;
  RAISE NOTICE 'ok  policy: only rooftop admins edit, every field validated, recipients must be members, changes audited append-only';
END $$;

-- 3. Named assignees and detail waiting on service release.
SELECT pg_temp.as_service();
INSERT INTO public.vehicle_instances (tenant_id, vin) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001');
DO $$
DECLARE s public.get_ready_tasks; d public.get_ready_tasks; b jsonb;
BEGIN
  s := pg_temp.task('VIN00000000000001', 'service'); d := pg_temp.task('VIN00000000000001', 'detail');
  IF s.owner_user_id IS DISTINCT FROM '00000000-0000-0000-0000-0000000000c2' THEN RAISE EXCEPTION 'FAILED named assignee not used: %', s.owner_user_id; END IF;
  IF d.waiting_on IS DISTINCT FROM 'service_release' THEN RAISE EXCEPTION 'FAILED detail not waiting on service'; END IF;
  UPDATE public.get_ready_tasks SET due_at = now() - interval '1 hour' WHERE id = d.id;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
  b := public.get_ready_task_board('00000000-0000-0000-0000-0000000000a1');
  IF (b->'summary'->>'overdue')::int <> 0 OR (b->'summary'->>'waiting')::int <> 1 THEN RAISE EXCEPTION 'FAILED waiting detail counted overdue: %', b->'summary'; END IF;
  PERFORM pg_temp.as_service();
END $$;
UPDATE public.get_ready_records SET items = (SELECT jsonb_agg(CASE WHEN x->>'department' = 'service' THEN x || '{"status":"complete"}' ELSE x END) FROM jsonb_array_elements(items) x)
 WHERE vin = 'VIN00000000000001';
DO $$
DECLARE s public.get_ready_tasks; d public.get_ready_tasks;
BEGIN
  s := pg_temp.task('VIN00000000000001', 'service'); d := pg_temp.task('VIN00000000000001', 'detail');
  IF s.completed_at IS NULL OR d.waiting_on IS NOT NULL THEN RAISE EXCEPTION 'FAILED service release did not start detail'; END IF;
  IF NOT pg_temp.near(d.due_at, s.completed_at + interval '24 hours') THEN RAISE EXCEPTION 'FAILED detail due % vs service done %', d.due_at, s.completed_at; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.get_ready_task_events WHERE task_id = d.id AND event = 'due_changed') THEN RAISE EXCEPTION 'FAILED no due_changed event'; END IF;
  RAISE NOTICE 'ok  named assignee owns service; detail waits (never overdue) and gets 24 h from service release';
END $$;

-- 4. Manager approval tasks: 4 business hours, owner UCM, closed by the decision.
INSERT INTO public.service_requests (id, tenant_id, vin, is_safety, status, created_at) VALUES
  ('5e000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', false, 'pending', '2026-12-11 22:00Z');
DO $$
DECLARE a public.get_ready_tasks;
BEGIN
  a := pg_temp.task('VIN00000000000001', 'approval');
  IF a.id IS NULL OR a.service_request_id <> '5e000000-0000-4000-8000-000000000001' THEN RAISE EXCEPTION 'FAILED no approval task'; END IF;
  IF a.owner_user_id IS DISTINCT FROM '00000000-0000-0000-0000-0000000000e1' THEN RAISE EXCEPTION 'FAILED approval owner %', a.owner_user_id; END IF;
  IF a.due_at <> '2026-12-12 16:00Z' OR a.clock_basis <> 'business' THEN RAISE EXCEPTION 'FAILED approval due % (%)', a.due_at, a.clock_basis; END IF;
  UPDATE public.service_requests SET status = 'clarify' WHERE id = '5e000000-0000-4000-8000-000000000001';
  IF (SELECT count(*) FROM public.get_ready_tasks WHERE department = 'approval') <> 1 THEN RAISE EXCEPTION 'FAILED clarify duplicated the task'; END IF;
  UPDATE public.service_requests SET status = 'approved' WHERE id = '5e000000-0000-4000-8000-000000000001';
  IF (SELECT completed_at FROM public.get_ready_tasks WHERE id = a.id) IS NULL THEN RAISE EXCEPTION 'FAILED decision did not close the task'; END IF;
  UPDATE public.service_requests SET status = 'pending' WHERE id = '5e000000-0000-4000-8000-000000000001';
  IF (SELECT completed_at FROM public.get_ready_tasks WHERE id = a.id) IS NOT NULL THEN RAISE EXCEPTION 'FAILED re-submitted request did not reopen'; END IF;
  RAISE NOTICE 'ok  approval: one task per request, UCM owns it, 4 business hours (Fri 17:00 -> Sat 11:00), decision closes, re-submission reopens';
END $$;

-- 5. Holds: documented, authorized, pause the clock, auto-release on completion.
INSERT INTO public.vehicle_instances (tenant_id, vin) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000002');
DO $$
DECLARE s public.get_ready_tasks; e text; v_due timestamptz; b jsonb; r jsonb;
BEGIN
  s := pg_temp.task('VIN00000000000002', 'service');
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
  e := pg_temp.err(format('SELECT public.get_ready_hold_place(%L, %L, %L, %L)', s.id, 'parts', 'waiting on brake pads', now() + interval '2 days'));
  IF e <> 'not_authorized' THEN RAISE EXCEPTION 'FAILED salesperson placed a hold: %', e; END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000c9');
  e := pg_temp.err(format('SELECT public.get_ready_hold_place(%L, %L, %L, NULL)', s.id, 'parts', 'waiting on brake pads'));
  IF e <> 'expected_date_required' THEN RAISE EXCEPTION 'FAILED parts hold without date: %', e; END IF;
  e := pg_temp.err(format('SELECT public.get_ready_hold_place(%L, %L, %L, %L)', s.id, 'vendor', 'short', now() + interval '2 days'));
  IF e <> 'reason_required' THEN RAISE EXCEPTION 'FAILED short reason: %', e; END IF;
  PERFORM public.get_ready_hold_place(s.id, 'parts', 'Brake pads on order from the parts warehouse', now() + interval '2 days');
  IF pg_temp.err(format('SELECT public.get_ready_hold_place(%L, %L, %L, %L)', s.id, 'parts', 'second hold same task', now() + interval '2 days')) <> 'already_on_hold'
    THEN RAISE EXCEPTION 'FAILED double hold'; END IF;
  -- Pretend the hold began 2 hours ago with 10 hours left on the clock.
  UPDATE public.get_ready_holds SET placed_at = now() - interval '2 hours' WHERE task_id = s.id;
  UPDATE public.get_ready_tasks SET due_at = now() + interval '8 hours', held_since = now() - interval '2 hours' WHERE id = s.id;
  PERFORM pg_temp.as_service();
  r := public.get_ready_escalate_overdue(false);
  UPDATE public.get_ready_tasks SET due_at = now() - interval '1 hour' WHERE id = s.id;
  r := public.get_ready_escalate_overdue(true);
  IF (SELECT escalation_level FROM public.get_ready_tasks WHERE id = s.id) <> 0 THEN RAISE EXCEPTION 'FAILED held task escalated'; END IF;
  UPDATE public.get_ready_tasks SET due_at = now() + interval '8 hours' WHERE id = s.id;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000c9');
  PERFORM public.get_ready_hold_release(s.id, 'Pads arrived');
  SELECT due_at INTO v_due FROM public.get_ready_tasks WHERE id = s.id;
  IF NOT pg_temp.near(v_due, now() + interval '10 hours') THEN RAISE EXCEPTION 'FAILED release due % (expected now + 10h)', v_due; END IF;
  IF (SELECT held_minutes FROM public.get_ready_tasks WHERE id = s.id) NOT BETWEEN 119 AND 121 THEN RAISE EXCEPTION 'FAILED held minutes'; END IF;
  IF (SELECT count(*) FROM public.get_ready_task_events WHERE task_id = s.id AND event IN ('held', 'released')) <> 2 THEN RAISE EXCEPTION 'FAILED hold events'; END IF;
  -- Completing while held releases the hold.
  PERFORM public.get_ready_hold_place(s.id, 'vendor', 'Windshield with outside glass vendor', now() + interval '1 day');
  PERFORM pg_temp.as_service();
  UPDATE public.get_ready_records SET items = (SELECT jsonb_agg(CASE WHEN x->>'department' = 'service' THEN x || '{"status":"complete"}' ELSE x END) FROM jsonb_array_elements(items) x)
   WHERE vin = 'VIN00000000000002';
  IF EXISTS (SELECT 1 FROM public.get_ready_holds WHERE task_id = s.id AND released_at IS NULL) OR (SELECT held_since FROM public.get_ready_tasks WHERE id = s.id) IS NOT NULL
    THEN RAISE EXCEPTION 'FAILED completion left the hold open'; END IF;
  RAISE NOTICE 'ok  holds: sales refused, date and reason required, one at a time, never escalated, release restores the time left, completion releases';
END $$;

-- 6. Business-clock hold release keeps business time.
DO $$
DECLARE a public.get_ready_tasks := pg_temp.task('VIN00000000000001', 'approval'); p jsonb := public.get_ready_policy('00000000-0000-0000-0000-0000000000a1');
  v_left numeric; v_due timestamptz;
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
  PERFORM public.get_ready_hold_place(a.id, 'other', 'Waiting for the customer to confirm the repair', NULL);
  UPDATE public.get_ready_tasks SET due_at = public.get_ready_add_business_hours(p, now(), 3) WHERE id = a.id;
  v_left := public.get_ready_business_seconds(p, (SELECT placed_at FROM public.get_ready_holds WHERE task_id = a.id AND released_at IS NULL),
                                              (SELECT due_at FROM public.get_ready_tasks WHERE id = a.id));
  PERFORM public.get_ready_hold_release(a.id, 'Customer confirmed');
  SELECT due_at INTO v_due FROM public.get_ready_tasks WHERE id = a.id;
  IF abs(public.get_ready_business_seconds(p, now(), v_due) - v_left) > 5 THEN
    RAISE EXCEPTION 'FAILED business time not preserved: % vs %', public.get_ready_business_seconds(p, now(), v_due), v_left; END IF;
  RAISE NOTICE 'ok  business-clock hold: release keeps the business hours that were left';
END $$;

-- 7. Escalation: department manager first, GM/GSM after the threshold, dedupe, orphan owners, unassigned queue, auto-resolve.
INSERT INTO public.vehicle_instances (tenant_id, vin) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000003');
DO $$
DECLARE s public.get_ready_tasks; r jsonb; r2 jsonb; v_to uuid[];
BEGIN
  PERFORM pg_temp.as_service();
  s := pg_temp.task('VIN00000000000003', 'service');
  UPDATE public.get_ready_tasks SET due_at = now() - interval '1 hour' WHERE id = s.id;
  r := public.get_ready_escalate_overdue(true);
  SELECT array_agg(user_id ORDER BY user_id) INTO v_to FROM public.user_notifications WHERE payload->>'task_id' = s.id::text AND type = 'get_ready_overdue';
  IF v_to <> ARRAY['00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000c9']::uuid[] THEN
    RAISE EXCEPTION 'FAILED level 1 recipients %', v_to; END IF;
  r2 := public.get_ready_escalate_overdue(true);
  IF (r2->>'notifications')::int <> 0 THEN RAISE EXCEPTION 'FAILED re-run notified again: %', r2; END IF;
  -- Two overlapping runs (level not yet recorded) still notify each person once.
  UPDATE public.get_ready_tasks SET escalation_level = 0 WHERE id = s.id;
  r2 := public.get_ready_escalate_overdue(true);
  IF (r2->>'notifications')::int <> 0 OR (SELECT count(*) FROM public.user_notifications WHERE payload->>'task_id' = s.id::text) <> 2
    THEN RAISE EXCEPTION 'FAILED dedupe key did not hold: %', r2; END IF;
  UPDATE public.get_ready_tasks SET due_at = now() - interval '30 hours' WHERE id = s.id;
  r := public.get_ready_escalate_overdue(true);
  SELECT array_agg(user_id ORDER BY user_id) INTO v_to FROM public.user_notifications
   WHERE payload->>'task_id' = s.id::text AND type = 'get_ready_overdue' AND payload->>'level' = '2';
  IF v_to <> ARRAY['00000000-0000-0000-0000-0000000000a8', '00000000-0000-0000-0000-0000000000a9', '00000000-0000-0000-0000-0000000000c2']::uuid[] THEN
    RAISE EXCEPTION 'FAILED level 2 recipients (GSM, GM, owner) %', v_to; END IF;

  -- Owner leaves the rooftop: task returns to the queue, the manager is told once.
  UPDATE public.tenant_members SET accepted_at = NULL WHERE user_id = '00000000-0000-0000-0000-0000000000c2';
  r := public.get_ready_escalate_overdue(true);
  IF (SELECT owner_user_id FROM public.get_ready_tasks WHERE id = s.id) IS NOT NULL THEN RAISE EXCEPTION 'FAILED orphaned owner kept'; END IF;
  IF (r->>'owners_unassigned')::int < 1 THEN RAISE EXCEPTION 'FAILED orphan count %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_notifications WHERE type = 'get_ready_unassigned' AND payload->>'task_id' = s.id::text
                  AND user_id = '00000000-0000-0000-0000-0000000000c9') THEN RAISE EXCEPTION 'FAILED unassigned notice to service manager'; END IF;
  r2 := public.get_ready_escalate_overdue(true);
  IF (r2->>'unassigned_notices')::int <> 0 THEN RAISE EXCEPTION 'FAILED unassigned notice repeated'; END IF;
  UPDATE public.tenant_members SET accepted_at = now() WHERE user_id = '00000000-0000-0000-0000-0000000000c2';

  -- Manager reassigns; the next run resolves the unassigned notice.
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000c9');
  PERFORM public.get_ready_reassign_task(s.id, '00000000-0000-0000-0000-0000000000c1', 'covering while tech is out');
  PERFORM pg_temp.as_service();
  r := public.get_ready_escalate_overdue(true);
  IF EXISTS (SELECT 1 FROM public.user_notifications WHERE type = 'get_ready_unassigned' AND payload->>'task_id' = s.id::text AND read_at IS NULL)
    THEN RAISE EXCEPTION 'FAILED unassigned notice not resolved after reassignment'; END IF;
  UPDATE public.get_ready_records SET items = (SELECT jsonb_agg(CASE WHEN x->>'department' = 'service' THEN x || '{"status":"complete"}' ELSE x END) FROM jsonb_array_elements(items) x)
   WHERE vin = 'VIN00000000000003';
  r := public.get_ready_escalate_overdue(true);
  IF EXISTS (SELECT 1 FROM public.user_notifications WHERE type = 'get_ready_overdue' AND payload->>'task_id' = s.id::text AND read_at IS NULL)
    THEN RAISE EXCEPTION 'FAILED overdue notices not resolved after completion'; END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000a9');
  IF pg_temp.err('SELECT public.get_ready_escalate_overdue(true)') <> 'not_authorized' THEN RAISE EXCEPTION 'FAILED GM ran the escalation job'; END IF;
  RAISE NOTICE 'ok  escalation: owner + service manager at deadline, + GM/GSM after threshold, deduped, orphan owners unassigned, manager told once, resolved on reassignment and completion';
END $$;

-- 8. Exceptions queue on the board.
INSERT INTO public.vehicle_instances (tenant_id, vin) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000004');
DO $$
DECLARE d public.get_ready_tasks; s public.get_ready_tasks; b jsonb;
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000a9');
  s := pg_temp.task('VIN00000000000004', 'service');
  PERFORM public.get_ready_reassign_task(s.id, NULL, 'nobody is free for this one');
  d := pg_temp.task('VIN00000000000004', 'detail');
  PERFORM public.get_ready_hold_place(d.id, 'vendor', 'Paintless dent repair vendor visit', now() + interval '1 day');
  UPDATE public.get_ready_holds SET expected_by = now() - interval '1 hour' WHERE task_id = d.id AND released_at IS NULL;
  b := public.get_ready_task_board('00000000-0000-0000-0000-0000000000a1');
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(b->'exceptions') x WHERE x->>'task_id' = s.id::text AND x->>'kind' = 'unassigned')
    THEN RAISE EXCEPTION 'FAILED unassigned exception missing: %', b->'exceptions'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(b->'exceptions') x WHERE x->>'task_id' = d.id::text AND x->>'kind' = 'hold_past_expected')
    THEN RAISE EXCEPTION 'FAILED hold exception missing'; END IF;
  IF (b->'summary'->>'on_hold')::int < 1 OR b->'departments' <> '["service", "approval", "detail", "vendor"]' THEN RAISE EXCEPTION 'FAILED board summary %', b; END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
  b := public.get_ready_task_board('00000000-0000-0000-0000-0000000000a1');
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(b->'exceptions') x WHERE x->>'department' <> 'service') THEN RAISE EXCEPTION 'FAILED advisor sees other departments'' exceptions'; END IF;
  RAISE NOTICE 'ok  exceptions: unassigned and hold-past-expected listed, department-scoped';
END $$;

-- 9. Installation verification before delivery.
DO $$
DECLARE c public.vehicle_delivery_clearance;
BEGIN
  PERFORM pg_temp.as_service();
  INSERT INTO public.addendums (tenant_id, vehicle_vin, products_snapshot)
  VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000005', '[{"name":"Window Tint","badge_type":"installed"},{"name":"Service Plan","badge_type":"optional"}]');
  INSERT INTO public.vehicle_delivery_clearance (tenant_id, vin, state, reason_codes) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000005', 'cleared_for_delivery', '{}')
  RETURNING * INTO c;
  IF c.state <> 'blocked_failed_items' OR NOT ('INSTALL_VERIFICATION_PENDING' = ANY (c.reason_codes)) THEN RAISE EXCEPTION 'FAILED unverified install cleared: %', c; END IF;
  INSERT INTO public.install_proofs (tenant_id, vehicle_vin, product_name, is_verified) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000005', 'window tint', false);
  UPDATE public.vehicle_delivery_clearance SET state = 'cleared_for_delivery', reason_codes = '{}' WHERE vin = 'VIN00000000000005' RETURNING * INTO c;
  IF c.state <> 'blocked_failed_items' THEN RAISE EXCEPTION 'FAILED unverified proof cleared'; END IF;
  INSERT INTO public.install_proofs (tenant_id, vehicle_vin, product_name, is_verified) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000005', 'Window Tint ', true);
  UPDATE public.vehicle_delivery_clearance SET state = 'cleared_for_delivery', reason_codes = '{}' WHERE vin = 'VIN00000000000005' RETURNING * INTO c;
  IF c.state <> 'cleared_for_delivery' THEN RAISE EXCEPTION 'FAILED verified proof still blocked'; END IF;
  INSERT INTO public.addendums (tenant_id, vehicle_vin, products_snapshot)
  VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000006', '[{"name":"Wheel Locks"}]');
  INSERT INTO public.get_ready_policies (tenant_id, install_before_delivery) VALUES ('00000000-0000-0000-0000-0000000000b1', false);
  INSERT INTO public.vehicle_delivery_clearance (tenant_id, vin, state) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000006', 'cleared_for_delivery') RETURNING * INTO c;
  IF c.state <> 'blocked_failed_items' THEN RAISE EXCEPTION 'FAILED default badge counts as installed'; END IF;
  UPDATE public.get_ready_policies SET install_before_delivery = false WHERE tenant_id = '00000000-0000-0000-0000-0000000000a1';
  UPDATE public.vehicle_delivery_clearance SET state = 'cleared_for_delivery', reason_codes = '{}' WHERE vin = 'VIN00000000000006' RETURNING * INTO c;
  IF c.state <> 'cleared_for_delivery' THEN RAISE EXCEPTION 'FAILED rooftop switch off still blocks'; END IF;
  RAISE NOTICE 'ok  delivery: installed products need a verified proof (name match, case-insensitive); rooftop admin can switch it off';
END $$;

-- 10. Direct writes refused.
DO $$
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000a9');
  SET LOCAL role authenticated;
  IF pg_temp.err($q$INSERT INTO public.get_ready_policies (tenant_id) VALUES ('00000000-0000-0000-0000-0000000000a1')$q$) NOT LIKE 'permission denied%'
    THEN RAISE EXCEPTION 'FAILED client wrote a policy'; END IF;
  IF pg_temp.err($q$UPDATE public.get_ready_holds SET released_at = now()$q$) NOT LIKE 'permission denied%'
    THEN RAISE EXCEPTION 'FAILED client released a hold directly'; END IF;
  RESET role;
  RAISE NOTICE 'ok  clients cannot write policies or holds directly';
END $$;

-- 11. Unassigned work always reaches someone: named first-notice people, then
--     roles; with nobody at all, audit_log records it once.
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b2', 'manager');
INSERT INTO public.vehicles (vin) VALUES ('VINB000000000001');
INSERT INTO public.vehicle_listings (tenant_id, vin, condition) VALUES ('00000000-0000-0000-0000-0000000000b1', 'VINB000000000001', 'used');
DO $$
DECLARE s public.get_ready_tasks; r jsonb;
BEGIN
  PERFORM pg_temp.as_service();
  UPDATE public.tenant_members SET accepted_at = NULL WHERE user_id = '00000000-0000-0000-0000-0000000000b9';
  INSERT INTO public.vehicle_instances (tenant_id, vin) VALUES ('00000000-0000-0000-0000-0000000000b1', 'VINB000000000001');
  s := pg_temp.task('VINB000000000001', 'service');
  IF s.id IS NULL OR s.owner_user_id IS NOT NULL THEN RAISE EXCEPTION 'FAILED store B setup: %', s; END IF;
  r := public.get_ready_escalate_overdue(true);
  IF (SELECT count(*) FROM public.audit_log WHERE action = 'get_ready_unassigned_no_recipient' AND entity_id = s.id::text) <> 1
    THEN RAISE EXCEPTION 'FAILED no-recipient task not recorded: %', r; END IF;
  r := public.get_ready_escalate_overdue(true);
  IF (SELECT count(*) FROM public.audit_log WHERE action = 'get_ready_unassigned_no_recipient' AND entity_id = s.id::text) <> 1
    THEN RAISE EXCEPTION 'FAILED no-recipient audit repeated'; END IF;
  UPDATE public.tenant_members SET accepted_at = now() WHERE user_id = '00000000-0000-0000-0000-0000000000b9';
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000b9');
  PERFORM public.get_ready_policy_set('00000000-0000-0000-0000-0000000000b1',
    '{"escalation":{"level1_users":{"service":["00000000-0000-0000-0000-0000000000b2"]}}}');
  PERFORM pg_temp.as_service();
  r := public.get_ready_escalate_overdue(true);
  IF NOT EXISTS (SELECT 1 FROM public.user_notifications WHERE type = 'get_ready_unassigned' AND payload->>'task_id' = s.id::text
                  AND user_id = '00000000-0000-0000-0000-0000000000b2') THEN RAISE EXCEPTION 'FAILED named first-notice person not told: %', r; END IF;
  IF EXISTS (SELECT 1 FROM public.user_notifications WHERE type = 'get_ready_unassigned' AND payload->>'task_id' = s.id::text
              AND user_id = '00000000-0000-0000-0000-0000000000b9') THEN RAISE EXCEPTION 'FAILED fell through to GM despite a named recipient'; END IF;
  RAISE NOTICE 'ok  unassigned: named first-notice people first; nobody at all is recorded once in audit_log';
END $$;
