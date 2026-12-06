-- Get Ready policy: business hours, holidays, department targets, holds,
-- configurable escalation, manager-approval deadlines and the unassigned
-- exception queue (AutoLabels handoff V2, Phase E2 continuation).
--
-- Builds on 20261207050000 (get_ready_tasks). What this adds:
--
--   1. get_ready_policies: one row per rooftop (tenant). Time zone, weekly
--      business hours, holidays, per-department targets (hours + calendar or
--      business clock), department assignees, escalation recipients and the
--      level-2 threshold. Edited only through get_ready_policy_set (owner,
--      admin, general manager), every change kept in get_ready_policy_events.
--      Defaults when a rooftop has no row (Ken, Dec 6): service inspection 48
--      calendar hours; manager approval 4 business hours; detail 24 hours
--      after service releases the car; vendor 72 hours; level 2 after 24
--      business hours; Mon-Fri 08:00-18:00 and Sat 08:00-14:00 local.
--   2. Manager approval tasks: every pending service request (additional
--      work needing a decision) gets an 'approval' task owned by the used car
--      manager, due 4 business hours after it was raised, closed by the
--      decision.
--   3. Detail waits for service: a detail task is 'waiting on service
--      release' while the car's service task is open, and its 24 hours start
--      when service completes. Waiting tasks are never overdue.
--   4. Holds: parts and outside-vendor holds pause a task's clock with a
--      documented reason and an expected date. Release extends the deadline
--      by the time held (business time for business-clock targets).
--      Completing a held task releases the hold. Held tasks are never
--      escalated; a hold past its expected date is an exception.
--   5. Escalation: level 1 at the deadline to the owner and the department
--      manager (or the rooftop's named level-1 recipients); level 2 after the
--      configured threshold to the GM and GSM (or named recipients). Owners
--      who left the rooftop are unassigned, unassigned tasks notify the
--      department manager once, and notifications for tasks that are done,
--      superseded or now assigned are marked resolved. Dry-run by default;
--      scheduling is a separate, environment-specific step.
--   6. Board: exceptions list (unassigned, owner inactive, hold past expected
--      date, level-2 escalations), held and waiting counts.
--   7. Installation verification before delivery: a vehicle whose latest
--      addendum lists installed products without a verified install proof is
--      not cleared for delivery (reason INSTALL_VERIFICATION_PENDING). On by
--      default; a rooftop admin can turn it off in the policy.
--
-- Safety inspection before retail-ready is already enforced by
-- mark_vehicle_retail_ready and is not changed here.
--
-- Redefines get_ready_department_roles, get_ready_pick_owner,
-- get_ready_sync_tasks, get_ready_escalate_overdue and get_ready_task_board
-- from 20261207050000: do not re-run that file after this one.

DO $$
BEGIN
  IF to_regclass('public.get_ready_tasks') IS NULL OR to_regprocedure('public.vehicle_evidence_counts(uuid,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'apply 20261206210000 and 20261207050000 first';
  END IF;
END $$;

-- Tables ----------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.get_ready_policies (
  tenant_id               uuid PRIMARY KEY,
  timezone                text NOT NULL DEFAULT 'America/New_York',
  business_hours          jsonb NOT NULL DEFAULT '{"mon":["08:00","18:00"],"tue":["08:00","18:00"],"wed":["08:00","18:00"],"thu":["08:00","18:00"],"fri":["08:00","18:00"],"sat":["08:00","14:00"]}'::jsonb,
  holidays                date[] NOT NULL DEFAULT '{}',
  targets                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  department_assignees    jsonb NOT NULL DEFAULT '{}'::jsonb,
  escalation              jsonb NOT NULL DEFAULT '{}'::jsonb,
  install_before_delivery boolean NOT NULL DEFAULT true,
  updated_by              uuid,
  updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.get_ready_policy_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL,
  actor      uuid,
  before     jsonb,
  after      jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS public.get_ready_holds (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  task_id      uuid NOT NULL REFERENCES public.get_ready_tasks(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('parts', 'vendor', 'other')),
  reason       text NOT NULL CHECK (length(trim(reason)) >= 10),
  expected_by  timestamptz,
  placed_by    uuid,
  placed_at    timestamptz NOT NULL DEFAULT now(),
  released_by  uuid,
  released_at  timestamptz,
  release_note text
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_get_ready_holds_open ON public.get_ready_holds (task_id) WHERE released_at IS NULL;

ALTER TABLE public.get_ready_tasks
  ADD COLUMN IF NOT EXISTS service_request_id uuid,
  ADD COLUMN IF NOT EXISTS clock_basis text NOT NULL DEFAULT 'calendar',
  ADD COLUMN IF NOT EXISTS target_hours numeric,
  ADD COLUMN IF NOT EXISTS waiting_on text,
  ADD COLUMN IF NOT EXISTS held_since timestamptz,
  ADD COLUMN IF NOT EXISTS held_minutes integer NOT NULL DEFAULT 0;
ALTER TABLE public.get_ready_tasks DROP CONSTRAINT IF EXISTS get_ready_tasks_department_check;
ALTER TABLE public.get_ready_tasks ADD CONSTRAINT get_ready_tasks_department_check
  CHECK (department IN ('service', 'detail', 'vendor', 'approval'));
ALTER TABLE public.get_ready_tasks DROP CONSTRAINT IF EXISTS get_ready_tasks_clock_basis_check;
ALTER TABLE public.get_ready_tasks ADD CONSTRAINT get_ready_tasks_clock_basis_check CHECK (clock_basis IN ('calendar', 'business'));
ALTER TABLE public.get_ready_tasks DROP CONSTRAINT IF EXISTS get_ready_tasks_waiting_on_check;
ALTER TABLE public.get_ready_tasks ADD CONSTRAINT get_ready_tasks_waiting_on_check CHECK (waiting_on IS NULL OR waiting_on = 'service_release');
-- One task per record + department + episode, and one per service request.
DROP INDEX IF EXISTS public.uniq_get_ready_tasks_record_dept_episode;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_get_ready_tasks_record_dept_episode_v2
  ON public.get_ready_tasks (get_ready_record_id, department,
     coalesce(vehicle_instance_id, '00000000-0000-0000-0000-000000000000'::uuid),
     coalesce(service_request_id, '00000000-0000-0000-0000-000000000000'::uuid));

ALTER TABLE public.get_ready_task_events DROP CONSTRAINT IF EXISTS get_ready_task_events_event_check;
ALTER TABLE public.get_ready_task_events ADD CONSTRAINT get_ready_task_events_event_check CHECK (event IN (
  'created', 'assigned', 'reassigned', 'started', 'completed', 'reopened', 'escalated', 'superseded',
  'held', 'released', 'unassigned', 'due_changed'));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['get_ready_policies', 'get_ready_policy_events', 'get_ready_holds'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM sandbox_exec', t);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_tenant_read', t);
    EXECUTE format($p$CREATE POLICY %I ON public.%I FOR SELECT TO authenticated
      USING (tenant_id IN (SELECT tenant_id FROM public.tenant_members
                            WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL))$p$, t || '_tenant_read', t);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS trg_get_ready_policy_events_append_only ON public.get_ready_policy_events;
CREATE TRIGGER trg_get_ready_policy_events_append_only BEFORE UPDATE OR DELETE ON public.get_ready_policy_events
  FOR EACH ROW EXECUTE FUNCTION public.get_ready_history_append_only();

-- Policy ----------------------------------------------------------------------

-- Effective policy: defaults, then the E2 dealer_profiles settings, then the row.
CREATE OR REPLACE FUNCTION public.get_ready_policy(p_tenant uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p public.get_ready_policies%ROWTYPE; s jsonb; k text; v_targets jsonb; v_esc jsonb; v_legacy text;
  v_def_targets jsonb := '{"service":{"hours":48,"basis":"calendar"},"approval":{"hours":4,"basis":"business"},
    "detail":{"hours":24,"basis":"calendar","after":"service_release"},"vendor":{"hours":72,"basis":"calendar"}}'::jsonb;
BEGIN
  SELECT * INTO p FROM public.get_ready_policies WHERE tenant_id = p_tenant;
  SELECT coalesce(settings, '{}'::jsonb) INTO s FROM public.dealer_profiles WHERE tenant_id = p_tenant;
  s := coalesce(s, '{}'::jsonb);
  v_targets := v_def_targets;
  FOREACH k IN ARRAY ARRAY['service', 'approval', 'detail', 'vendor'] LOOP
    v_legacy := s #>> ARRAY['get_ready_sla_hours', k];
    IF v_legacy ~ '^[0-9]{1,4}$' AND v_legacy::int > 0 THEN
      v_targets := jsonb_set(v_targets, ARRAY[k], (v_targets -> k) || jsonb_build_object('hours', v_legacy::int));
    END IF;
    IF jsonb_typeof(p.targets -> k) = 'object' THEN
      v_targets := jsonb_set(v_targets, ARRAY[k], (v_targets -> k) || (p.targets -> k));
    END IF;
  END LOOP;
  v_esc := jsonb_build_object('level2_after_hours', 24, 'level2_basis', 'business',
                              'level2_roles', jsonb_build_array('general_manager', 'gsm'),
                              'level1_users', '{}'::jsonb, 'level2_users', '[]'::jsonb);
  IF (s ->> 'get_ready_escalation_hours') ~ '^[0-9]{1,4}$' AND (s ->> 'get_ready_escalation_hours')::int > 0 THEN
    v_esc := v_esc || jsonb_build_object('level2_after_hours', (s ->> 'get_ready_escalation_hours')::int);
  END IF;
  v_esc := v_esc || coalesce(p.escalation, '{}'::jsonb);
  RETURN jsonb_build_object(
    'configured', p.tenant_id IS NOT NULL,
    'timezone', coalesce(p.timezone, 'America/New_York'),
    'business_hours', coalesce(p.business_hours,
      '{"mon":["08:00","18:00"],"tue":["08:00","18:00"],"wed":["08:00","18:00"],"thu":["08:00","18:00"],"fri":["08:00","18:00"],"sat":["08:00","14:00"]}'::jsonb),
    'holidays', coalesce(to_jsonb(p.holidays), '[]'::jsonb),
    'targets', v_targets,
    'assignees', coalesce(p.department_assignees, '{}'::jsonb),
    'escalation', v_esc,
    'auto_assign', coalesce(lower(s ->> 'get_ready_auto_assign'), 'round_robin') <> 'off',
    'install_before_delivery', coalesce(p.install_before_delivery, true),
    'updated_at', p.updated_at);
END $$;

CREATE OR REPLACE FUNCTION public.get_ready_day_window(p_policy jsonb, p_day date)
RETURNS tstzrange LANGUAGE plpgsql STABLE AS $$
DECLARE w jsonb; tz text := coalesce(p_policy ->> 'timezone', 'America/New_York');
BEGIN
  IF coalesce(p_policy -> 'holidays', '[]'::jsonb) ? to_char(p_day, 'YYYY-MM-DD') THEN RETURN NULL; END IF;
  w := p_policy -> 'business_hours' -> lower(to_char(p_day, 'Dy'));
  IF w IS NULL OR jsonb_typeof(w) <> 'array' OR jsonb_array_length(w) <> 2 THEN RETURN NULL; END IF;
  IF (w ->> 0)::time >= (w ->> 1)::time THEN RETURN NULL; END IF;
  RETURN tstzrange((p_day + (w ->> 0)::time) AT TIME ZONE tz, (p_day + (w ->> 1)::time) AT TIME ZONE tz, '[)');
END $$;

CREATE OR REPLACE FUNCTION public.get_ready_add_business_hours(p_policy jsonb, p_start timestamptz, p_hours numeric)
RETURNS timestamptz LANGUAGE plpgsql STABLE AS $$
DECLARE
  tz text := coalesce(p_policy ->> 'timezone', 'America/New_York');
  d date := (p_start AT TIME ZONE tz)::date; w tstzrange; seg timestamptz;
  rem interval := make_interval(secs => (greatest(p_hours, 0) * 3600)::double precision); i int := 0;
BEGIN
  IF p_hours <= 0 THEN RETURN p_start; END IF;
  WHILE i < 400 LOOP
    w := public.get_ready_day_window(p_policy, d);
    IF w IS NOT NULL THEN
      seg := greatest(p_start, lower(w));
      IF seg < upper(w) THEN
        IF rem <= upper(w) - seg THEN RETURN seg + rem; END IF;
        rem := rem - (upper(w) - seg);
      END IF;
    END IF;
    d := d + 1; i := i + 1;
  END LOOP;
  -- No open hours configured: fall back to the calendar clock.
  RETURN p_start + make_interval(secs => (p_hours * 3600)::double precision);
END $$;

CREATE OR REPLACE FUNCTION public.get_ready_business_seconds(p_policy jsonb, p_from timestamptz, p_to timestamptz)
RETURNS numeric LANGUAGE plpgsql STABLE AS $$
DECLARE
  tz text := coalesce(p_policy ->> 'timezone', 'America/New_York');
  d date := (p_from AT TIME ZONE tz)::date; w tstzrange; v numeric := 0; i int := 0;
BEGIN
  IF p_to <= p_from THEN RETURN 0; END IF;
  WHILE d <= (p_to AT TIME ZONE tz)::date AND i < 400 LOOP
    w := public.get_ready_day_window(p_policy, d);
    IF w IS NOT NULL AND greatest(p_from, lower(w)) < least(p_to, upper(w)) THEN
      v := v + extract(epoch FROM least(p_to, upper(w)) - greatest(p_from, lower(w)));
    END IF;
    d := d + 1; i := i + 1;
  END LOOP;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.get_ready_compute_due(p_policy jsonb, p_kind text, p_start timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN coalesce(p_policy #>> ARRAY['targets', p_kind, 'basis'], 'calendar') = 'business'
    THEN public.get_ready_add_business_hours(p_policy, p_start, coalesce((p_policy #>> ARRAY['targets', p_kind, 'hours'])::numeric, 24))
    ELSE p_start + make_interval(secs => (coalesce((p_policy #>> ARRAY['targets', p_kind, 'hours'])::numeric, 24) * 3600)::double precision) END;
$$;

CREATE OR REPLACE FUNCTION public.get_ready_can_admin_policy(p_tenant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.vehicle_instance_is_platform_operator() OR EXISTS (
    SELECT 1 FROM public.tenant_members m
     WHERE m.tenant_id = p_tenant AND m.user_id = (SELECT auth.uid()) AND m.accepted_at IS NOT NULL
       AND lower(trim(m.role)) IN ('owner', 'admin', 'general_manager'));
$$;

CREATE OR REPLACE FUNCTION public.get_ready_policy_get(p_tenant uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_people jsonb;
BEGIN
  IF NOT public.vehicle_instance_is_platform_operator() AND NOT EXISTS (
      SELECT 1 FROM public.tenant_members WHERE tenant_id = p_tenant AND user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'not_a_member';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', lower(trim(m.role))) ORDER BY m.role, m.user_id), '[]'::jsonb)
    INTO v_people FROM public.tenant_members m
   WHERE m.tenant_id = p_tenant AND m.accepted_at IS NOT NULL AND m.user_id IS NOT NULL;
  RETURN public.get_ready_policy(p_tenant)
    || jsonb_build_object('can_edit', public.get_ready_can_admin_policy(p_tenant), 'members', v_people);
END $$;

-- Validates every field; unknown keys are refused rather than stored.
CREATE OR REPLACE FUNCTION public.get_ready_policy_set(p_tenant uuid, p_policy jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  k text; v jsonb; x text; v_before jsonb; v_holidays date[] := '{}';
  v_tz text := coalesce(p_policy ->> 'timezone', 'America/New_York');
  v_hours jsonb := coalesce(p_policy -> 'business_hours', '{}'::jsonb);
  v_targets jsonb := coalesce(p_policy -> 'targets', '{}'::jsonb);
  v_assign jsonb := coalesce(p_policy -> 'assignees', '{}'::jsonb);
  v_esc jsonb := coalesce(p_policy -> 'escalation', '{}'::jsonb);
BEGIN
  IF NOT public.get_ready_can_admin_policy(p_tenant) THEN RAISE EXCEPTION 'not_authorized'; END IF;
  IF jsonb_typeof(p_policy) <> 'object' THEN RAISE EXCEPTION 'invalid_policy'; END IF;
  FOR k IN SELECT jsonb_object_keys(p_policy) LOOP
    IF k NOT IN ('timezone', 'business_hours', 'holidays', 'targets', 'assignees', 'escalation', 'install_before_delivery') THEN
      RAISE EXCEPTION 'invalid_policy_key: %', k;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = v_tz) THEN RAISE EXCEPTION 'invalid_timezone'; END IF;

  IF jsonb_typeof(v_hours) <> 'object' THEN RAISE EXCEPTION 'invalid_business_hours'; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(v_hours) LOOP
    IF k NOT IN ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun') OR jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) <> 2
       OR (v ->> 0) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR (v ->> 1) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       OR (v ->> 0)::time >= (v ->> 1)::time THEN
      RAISE EXCEPTION 'invalid_business_hours: %', k;
    END IF;
  END LOOP;

  IF p_policy ? 'holidays' THEN
    IF jsonb_typeof(p_policy -> 'holidays') <> 'array' OR jsonb_array_length(p_policy -> 'holidays') > 60 THEN RAISE EXCEPTION 'invalid_holidays'; END IF;
    FOR x IN SELECT jsonb_array_elements_text(p_policy -> 'holidays') LOOP
      IF x !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'invalid_holidays'; END IF;
      v_holidays := v_holidays || x::date;
    END LOOP;
  END IF;

  IF jsonb_typeof(v_targets) <> 'object' THEN RAISE EXCEPTION 'invalid_targets'; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(v_targets) LOOP
    IF k NOT IN ('service', 'approval', 'detail', 'vendor') OR jsonb_typeof(v) <> 'object'
       OR jsonb_typeof(v -> 'hours') <> 'number' OR (v ->> 'hours')::numeric <= 0 OR (v ->> 'hours')::numeric > 720
       OR coalesce(v ->> 'basis', 'calendar') NOT IN ('calendar', 'business')
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(v) j WHERE j NOT IN ('hours', 'basis', 'after')) THEN
      RAISE EXCEPTION 'invalid_target: %', k;
    END IF;
  END LOOP;

  IF jsonb_typeof(v_assign) <> 'object' THEN RAISE EXCEPTION 'invalid_assignees'; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(v_assign) LOOP
    IF k NOT IN ('service', 'approval', 'detail', 'vendor') OR jsonb_typeof(v) <> 'array' THEN RAISE EXCEPTION 'invalid_assignees: %', k; END IF;
    FOR x IN SELECT jsonb_array_elements_text(v) LOOP
      IF x !~ '^[0-9a-f-]{36}$' OR NOT EXISTS (SELECT 1 FROM public.tenant_members
          WHERE tenant_id = p_tenant AND user_id = x::uuid AND accepted_at IS NOT NULL) THEN
        RAISE EXCEPTION 'assignee_not_a_member';
      END IF;
    END LOOP;
  END LOOP;

  IF jsonb_typeof(v_esc) <> 'object' THEN RAISE EXCEPTION 'invalid_escalation'; END IF;
  FOR k IN SELECT jsonb_object_keys(v_esc) LOOP
    IF k NOT IN ('level2_after_hours', 'level2_basis', 'level2_roles', 'level1_users', 'level2_users') THEN
      RAISE EXCEPTION 'invalid_escalation_key: %', k;
    END IF;
  END LOOP;
  IF v_esc ? 'level2_after_hours' AND (jsonb_typeof(v_esc -> 'level2_after_hours') <> 'number'
     OR (v_esc ->> 'level2_after_hours')::numeric < 1 OR (v_esc ->> 'level2_after_hours')::numeric > 168) THEN
    RAISE EXCEPTION 'invalid_escalation_threshold';
  END IF;
  IF coalesce(v_esc ->> 'level2_basis', 'business') NOT IN ('calendar', 'business') THEN RAISE EXCEPTION 'invalid_escalation_basis'; END IF;
  IF v_esc ? 'level2_roles' AND (jsonb_typeof(v_esc -> 'level2_roles') <> 'array' OR EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(v_esc -> 'level2_roles') r
        WHERE r NOT IN ('owner', 'general_manager', 'gsm', 'used_car_manager', 'service_manager', 'inventory_manager'))) THEN
    RAISE EXCEPTION 'invalid_escalation_roles';
  END IF;
  FOR x IN
    SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(v_esc -> 'level2_users') = 'array' THEN v_esc -> 'level2_users' ELSE '[]'::jsonb END)
    UNION ALL
    SELECT jsonb_array_elements_text(e.value) FROM jsonb_each(CASE WHEN jsonb_typeof(v_esc -> 'level1_users') = 'object' THEN v_esc -> 'level1_users' ELSE '{}'::jsonb END) e
     WHERE jsonb_typeof(e.value) = 'array'
  LOOP
    IF x !~ '^[0-9a-f-]{36}$' OR NOT EXISTS (SELECT 1 FROM public.tenant_members
        WHERE tenant_id = p_tenant AND user_id = x::uuid AND accepted_at IS NOT NULL) THEN
      RAISE EXCEPTION 'escalation_recipient_not_a_member';
    END IF;
  END LOOP;
  IF p_policy ? 'install_before_delivery' AND jsonb_typeof(p_policy -> 'install_before_delivery') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_install_before_delivery';
  END IF;

  v_before := public.get_ready_policy(p_tenant);
  INSERT INTO public.get_ready_policies AS g (tenant_id, timezone, business_hours, holidays, targets, department_assignees,
      escalation, install_before_delivery, updated_by, updated_at)
  VALUES (p_tenant, v_tz, v_hours, v_holidays, v_targets, v_assign, v_esc,
          coalesce((p_policy ->> 'install_before_delivery')::boolean, true), (SELECT auth.uid()), now())
  ON CONFLICT (tenant_id) DO UPDATE SET timezone = EXCLUDED.timezone, business_hours = EXCLUDED.business_hours,
    holidays = EXCLUDED.holidays, targets = EXCLUDED.targets, department_assignees = EXCLUDED.department_assignees,
    escalation = EXCLUDED.escalation, install_before_delivery = EXCLUDED.install_before_delivery,
    updated_by = EXCLUDED.updated_by, updated_at = now();
  INSERT INTO public.get_ready_policy_events (tenant_id, actor, before, after)
  VALUES (p_tenant, (SELECT auth.uid()), v_before, public.get_ready_policy(p_tenant));
  RETURN public.get_ready_policy(p_tenant);
END $$;

-- Ownership -------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ready_department_roles(p_department text)
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_department
    WHEN 'service' THEN ARRAY['service_manager', 'service_advisor', 'service_writer', 'technician', 'service']
    WHEN 'detail' THEN ARRAY['detail']
    WHEN 'approval' THEN ARRAY['used_car_manager']
    ELSE ARRAY[]::text[] END;
$$;

-- Department managers: first escalation level and the unassigned queue.
CREATE OR REPLACE FUNCTION public.get_ready_department_manager_roles(p_department text)
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_department
    WHEN 'service' THEN ARRAY['service_manager']
    WHEN 'approval' THEN ARRAY['gsm', 'used_car_manager']
    ELSE ARRAY['used_car_manager', 'inventory_manager'] END;
$$;

-- Round robin over the rooftop's named assignees for the department, or the
-- department's roles when none are named: fewest open tasks first.
CREATE OR REPLACE FUNCTION public.get_ready_pick_owner(p_tenant uuid, p_department text)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_named jsonb := public.get_ready_policy(p_tenant) #> ARRAY['assignees', p_department];
BEGIN
  RETURN (SELECT m.user_id
    FROM public.tenant_members m
   WHERE m.tenant_id = p_tenant AND m.accepted_at IS NOT NULL AND m.user_id IS NOT NULL
     AND CASE WHEN jsonb_typeof(v_named) = 'array' AND jsonb_array_length(v_named) > 0
              THEN m.user_id::text IN (SELECT jsonb_array_elements_text(v_named))
              ELSE lower(trim(m.role)) = ANY (public.get_ready_department_roles(p_department)) END
   ORDER BY (SELECT count(*) FROM public.get_ready_tasks t
              WHERE t.tenant_id = p_tenant AND t.owner_user_id = m.user_id
                AND t.completed_at IS NULL AND t.superseded_at IS NULL), m.user_id
   LIMIT 1);
END $$;

-- Holds -----------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ready_release_hold_internal(p_task_id uuid, p_actor uuid, p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.get_ready_tasks%ROWTYPE; h public.get_ready_holds%ROWTYPE; v_pol jsonb; v_new timestamptz; v_rem numeric;
BEGIN
  SELECT * INTO t FROM public.get_ready_tasks WHERE id = p_task_id FOR UPDATE;
  SELECT * INTO h FROM public.get_ready_holds WHERE task_id = p_task_id AND released_at IS NULL FOR UPDATE;
  IF t.id IS NULL OR h.id IS NULL THEN RETURN; END IF;
  UPDATE public.get_ready_holds SET released_at = now(), released_by = p_actor, release_note = p_note WHERE id = h.id;
  v_pol := public.get_ready_policy(t.tenant_id);
  -- The clock resumes with the time that was left when the hold began.
  IF t.completed_at IS NOT NULL THEN
    v_new := t.due_at;
  ELSIF t.clock_basis = 'business' THEN
    v_rem := public.get_ready_business_seconds(v_pol, h.placed_at, t.due_at) / 3600.0;
    v_new := public.get_ready_add_business_hours(v_pol, now(), v_rem);
  ELSE
    v_new := now() + greatest(t.due_at - h.placed_at, interval '0');
  END IF;
  UPDATE public.get_ready_tasks SET held_since = NULL, due_at = v_new,
    held_minutes = held_minutes + (extract(epoch FROM now() - h.placed_at) / 60)::int, updated_at = now()
   WHERE id = t.id;
  INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor, reason, detail)
  VALUES (t.tenant_id, t.id, 'released', p_actor, p_note,
          jsonb_build_object('hold_id', h.id, 'kind', h.kind, 'previous_due_at', t.due_at, 'due_at', v_new));
END $$;

CREATE OR REPLACE FUNCTION public.get_ready_can_act_on_task(t public.get_ready_tasks)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.vehicle_instance_is_platform_operator()
      OR (t.owner_user_id IS NOT NULL AND t.owner_user_id = (SELECT auth.uid()) AND EXISTS (
            SELECT 1 FROM public.tenant_members m WHERE m.tenant_id = t.tenant_id AND m.user_id = t.owner_user_id AND m.accepted_at IS NOT NULL))
      OR EXISTS (SELECT 1 FROM public.tenant_members m
                  WHERE m.tenant_id = t.tenant_id AND m.user_id = (SELECT auth.uid()) AND m.accepted_at IS NOT NULL
                    AND lower(trim(m.role)) = ANY (public.get_ready_manager_roles(t.department)));
$$;

CREATE OR REPLACE FUNCTION public.get_ready_hold_place(p_task_id uuid, p_kind text, p_reason text, p_expected_by timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.get_ready_tasks%ROWTYPE; v_id uuid; v_reason text := nullif(trim(coalesce(p_reason, '')), '');
BEGIN
  SELECT * INTO t FROM public.get_ready_tasks WHERE id = p_task_id FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'task_not_found'; END IF;
  IF NOT public.get_ready_can_act_on_task(t) THEN RAISE EXCEPTION 'not_authorized'; END IF;
  IF t.completed_at IS NOT NULL OR t.superseded_at IS NOT NULL THEN RAISE EXCEPTION 'task_closed'; END IF;
  IF t.held_since IS NOT NULL THEN RAISE EXCEPTION 'already_on_hold'; END IF;
  IF p_kind NOT IN ('parts', 'vendor', 'other') THEN RAISE EXCEPTION 'invalid_hold_kind'; END IF;
  IF v_reason IS NULL OR length(v_reason) < 10 THEN RAISE EXCEPTION 'reason_required'; END IF;
  IF p_kind IN ('parts', 'vendor') AND (p_expected_by IS NULL OR p_expected_by <= now()) THEN RAISE EXCEPTION 'expected_date_required'; END IF;
  INSERT INTO public.get_ready_holds (tenant_id, task_id, kind, reason, expected_by, placed_by)
  VALUES (t.tenant_id, t.id, p_kind, v_reason, p_expected_by, (SELECT auth.uid())) RETURNING id INTO v_id;
  UPDATE public.get_ready_tasks SET held_since = now(), updated_at = now() WHERE id = t.id;
  INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor, reason, detail)
  VALUES (t.tenant_id, t.id, 'held', (SELECT auth.uid()), v_reason,
          jsonb_build_object('hold_id', v_id, 'kind', p_kind, 'expected_by', p_expected_by, 'due_at', t.due_at));
  RETURN jsonb_build_object('ok', true, 'hold_id', v_id);
END $$;

CREATE OR REPLACE FUNCTION public.get_ready_hold_release(p_task_id uuid, p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.get_ready_tasks%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.get_ready_tasks WHERE id = p_task_id;
  IF t.id IS NULL THEN RAISE EXCEPTION 'task_not_found'; END IF;
  IF NOT public.get_ready_can_act_on_task(t) THEN RAISE EXCEPTION 'not_authorized'; END IF;
  IF t.held_since IS NULL THEN RAISE EXCEPTION 'not_on_hold'; END IF;
  PERFORM public.get_ready_release_hold_internal(t.id, (SELECT auth.uid()), nullif(trim(coalesce(p_note, '')), ''));
  RETURN jsonb_build_object('ok', true, 'due_at', (SELECT due_at FROM public.get_ready_tasks WHERE id = t.id));
END $$;

-- Sync (redefined: policy targets, detail after service release, holds) -------

CREATE OR REPLACE FUNCTION public.get_ready_sync_tasks(p_record_id uuid, p_auto_assign boolean DEFAULT true)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  g public.get_ready_records%ROWTYPE;
  d text; v_total int; v_done int; v_task public.get_ready_tasks%ROWTYPE; v_svc public.get_ready_tasks%ROWTYPE;
  v_owner uuid; v_auto boolean; v_start timestamptz; v_n int := 0; v_pol jsonb; v_due timestamptz; v_wait text;
BEGIN
  SELECT * INTO g FROM public.get_ready_records WHERE id = p_record_id;
  IF g.id IS NULL OR g.tenant_id IS NULL THEN RETURN 0; END IF;
  v_pol := public.get_ready_policy(g.tenant_id);
  v_start := coalesce(g.get_ready_start_date, g.created_at, now());
  v_auto := p_auto_assign AND (v_pol ->> 'auto_assign')::boolean;

  FOREACH d IN ARRAY ARRAY['service', 'detail', 'vendor'] LOOP
    SELECT count(*), count(*) FILTER (WHERE x->>'status' = 'complete')
      INTO v_total, v_done
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(g.items) = 'array' THEN g.items ELSE '[]'::jsonb END) x
     WHERE coalesce(x->>'department', 'service') = d;

    v_task := NULL;
    SELECT * INTO v_task FROM public.get_ready_tasks
     WHERE get_ready_record_id = g.id AND department = d AND service_request_id IS NULL
       AND vehicle_instance_id IS NOT DISTINCT FROM g.vehicle_instance_id;
    IF v_task.id IS NULL THEN
      UPDATE public.get_ready_tasks SET vehicle_instance_id = g.vehicle_instance_id, updated_at = now()
       WHERE id = (SELECT id FROM public.get_ready_tasks
                    WHERE get_ready_record_id = g.id AND department = d AND service_request_id IS NULL AND superseded_at IS NULL
                    ORDER BY created_at DESC LIMIT 1)
      RETURNING * INTO v_task;
    END IF;

    v_svc := NULL;
    IF d = 'detail' THEN
      SELECT * INTO v_svc FROM public.get_ready_tasks
       WHERE get_ready_record_id = g.id AND department = 'service' AND service_request_id IS NULL
         AND superseded_at IS NULL AND vehicle_instance_id IS NOT DISTINCT FROM g.vehicle_instance_id;
    END IF;

    IF v_task.id IS NULL THEN
      IF v_total = 0 THEN CONTINUE; END IF;
      v_wait := NULL;
      IF d = 'detail' AND v_pol #>> '{targets,detail,after}' = 'service_release' AND v_svc.id IS NOT NULL THEN
        IF v_svc.completed_at IS NULL THEN
          v_wait := 'service_release';
          v_due := public.get_ready_compute_due(v_pol, 'detail', v_svc.due_at);
        ELSE
          v_due := public.get_ready_compute_due(v_pol, 'detail', greatest(v_svc.completed_at, v_start));
        END IF;
      ELSE
        v_due := public.get_ready_compute_due(v_pol, d, v_start);
      END IF;
      v_owner := CASE WHEN v_auto THEN public.get_ready_pick_owner(g.tenant_id, d) END;
      INSERT INTO public.get_ready_tasks (tenant_id, get_ready_record_id, vin, vehicle_instance_id, department,
          owner_user_id, assigned_at, assignment_source, due_at, started_at, completed_at, clock_basis, target_hours, waiting_on)
      VALUES (g.tenant_id, g.id, upper(trim(g.vin)), g.vehicle_instance_id, d,
          v_owner, CASE WHEN v_owner IS NOT NULL THEN now() END,
          CASE WHEN v_owner IS NOT NULL THEN 'auto' ELSE 'unassigned' END,
          v_due, CASE WHEN v_done > 0 THEN now() END, CASE WHEN v_done = v_total THEN now() END,
          coalesce(v_pol #>> ARRAY['targets', d, 'basis'], 'calendar'), (v_pol #>> ARRAY['targets', d, 'hours'])::numeric, v_wait)
      ON CONFLICT DO NOTHING
      RETURNING * INTO v_task;
      IF v_task.id IS NOT NULL THEN
        v_n := v_n + 1;
        INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor, to_user, detail)
        VALUES (g.tenant_id, v_task.id, 'created', (SELECT auth.uid()), v_owner,
                jsonb_build_object('due_at', v_task.due_at, 'assignment', v_task.assignment_source, 'lines', v_total,
                                   'basis', v_task.clock_basis, 'waiting_on', v_wait));
      END IF;
      CONTINUE;
    END IF;

    IF v_task.superseded_at IS NOT NULL THEN CONTINUE; END IF;
    -- Detail's clock starts when service releases the car.
    IF v_task.waiting_on = 'service_release' AND (v_svc.id IS NULL OR v_svc.completed_at IS NOT NULL) THEN
      v_due := public.get_ready_compute_due(v_pol, 'detail', coalesce(v_svc.completed_at, now()));
      UPDATE public.get_ready_tasks SET waiting_on = NULL, due_at = v_due, updated_at = now() WHERE id = v_task.id;
      INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor, detail)
      VALUES (g.tenant_id, v_task.id, 'due_changed', (SELECT auth.uid()),
              jsonb_build_object('reason', 'service_released', 'previous_due_at', v_task.due_at, 'due_at', v_due));
    END IF;
    IF v_task.started_at IS NULL AND v_done > 0 THEN
      UPDATE public.get_ready_tasks SET started_at = now(), updated_at = now() WHERE id = v_task.id;
      INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor) VALUES (g.tenant_id, v_task.id, 'started', (SELECT auth.uid()));
    END IF;
    IF v_task.completed_at IS NULL AND v_total > 0 AND v_done = v_total THEN
      UPDATE public.get_ready_tasks SET completed_at = now(), started_at = coalesce(started_at, now()), waiting_on = NULL, updated_at = now()
       WHERE id = v_task.id RETURNING * INTO v_task;
      INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor, detail)
      VALUES (g.tenant_id, v_task.id, 'completed', (SELECT auth.uid()),
              jsonb_build_object('late', now() > v_task.due_at, 'hours', round(extract(epoch FROM now() - v_task.created_at) / 3600.0, 1)));
      IF v_task.held_since IS NOT NULL THEN
        PERFORM public.get_ready_release_hold_internal(v_task.id, (SELECT auth.uid()), 'Released automatically: work completed');
      END IF;
    ELSIF v_task.completed_at IS NOT NULL AND v_done < v_total THEN
      UPDATE public.get_ready_tasks SET completed_at = NULL, updated_at = now() WHERE id = v_task.id;
      INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor, detail)
      VALUES (g.tenant_id, v_task.id, 'reopened', (SELECT auth.uid()), jsonb_build_object('open_lines', v_total - v_done));
    END IF;
  END LOOP;
  RETURN v_n;
END $$;

-- Manager approval tasks ------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ready_sync_approval(p_request_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r jsonb; v_tenant uuid; v_vin text; v_status text; v_inst uuid; v_rec uuid; v_pol jsonb;
  t public.get_ready_tasks%ROWTYPE; v_owner uuid; v_start timestamptz;
BEGIN
  SELECT to_jsonb(s) INTO r FROM public.service_requests s WHERE s.id = p_request_id;
  IF r IS NULL THEN RETURN; END IF;
  v_tenant := (r ->> 'tenant_id')::uuid; v_vin := upper(trim(coalesce(r ->> 'vin', ''))); v_status := r ->> 'status';
  v_inst := nullif(r ->> 'vehicle_instance_id', '')::uuid;
  IF v_tenant IS NULL OR v_vin = '' THEN RETURN; END IF;
  SELECT * INTO t FROM public.get_ready_tasks WHERE service_request_id = p_request_id AND superseded_at IS NULL
   ORDER BY created_at DESC LIMIT 1;

  IF v_status IN ('pending', 'clarify') THEN
    IF t.id IS NULL THEN
      SELECT id INTO v_rec FROM public.get_ready_records WHERE tenant_id = v_tenant AND upper(vin) = v_vin ORDER BY created_at DESC LIMIT 1;
      IF v_rec IS NULL AND to_regprocedure('public.create_draft_get_ready(uuid,text)') IS NOT NULL THEN
        EXECUTE 'SELECT public.create_draft_get_ready($1, $2)' INTO v_rec USING v_tenant, v_vin;
      END IF;
      IF v_rec IS NULL THEN RETURN; END IF;
      v_pol := public.get_ready_policy(v_tenant);
      v_start := coalesce((r ->> 'created_at')::timestamptz, now());
      v_owner := CASE WHEN (v_pol ->> 'auto_assign')::boolean THEN public.get_ready_pick_owner(v_tenant, 'approval') END;
      INSERT INTO public.get_ready_tasks (tenant_id, get_ready_record_id, vin, vehicle_instance_id, department, service_request_id,
          owner_user_id, assigned_at, assignment_source, due_at, clock_basis, target_hours)
      VALUES (v_tenant, v_rec, v_vin, coalesce(v_inst, (SELECT vehicle_instance_id FROM public.get_ready_records WHERE id = v_rec)),
          'approval', p_request_id, v_owner, CASE WHEN v_owner IS NOT NULL THEN now() END,
          CASE WHEN v_owner IS NOT NULL THEN 'auto' ELSE 'unassigned' END,
          public.get_ready_compute_due(v_pol, 'approval', v_start),
          coalesce(v_pol #>> '{targets,approval,basis}', 'business'), (v_pol #>> '{targets,approval,hours}')::numeric)
      ON CONFLICT DO NOTHING RETURNING * INTO t;
      IF t.id IS NOT NULL THEN
        INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor, to_user, detail)
        VALUES (v_tenant, t.id, 'created', (SELECT auth.uid()), v_owner,
                jsonb_build_object('due_at', t.due_at, 'assignment', t.assignment_source, 'service_request_id', p_request_id, 'basis', t.clock_basis));
      END IF;
    ELSIF t.completed_at IS NOT NULL THEN
      UPDATE public.get_ready_tasks SET completed_at = NULL, updated_at = now() WHERE id = t.id;
      INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor, detail)
      VALUES (v_tenant, t.id, 'reopened', (SELECT auth.uid()), jsonb_build_object('status', v_status));
    END IF;
  ELSIF t.id IS NOT NULL AND t.completed_at IS NULL THEN
    UPDATE public.get_ready_tasks SET completed_at = now(), started_at = coalesce(started_at, now()), updated_at = now() WHERE id = t.id;
    INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor, detail)
    VALUES (v_tenant, t.id, 'completed', (SELECT auth.uid()), jsonb_build_object('decision', v_status, 'late', now() > t.due_at));
    IF t.held_since IS NOT NULL THEN
      PERFORM public.get_ready_release_hold_internal(t.id, (SELECT auth.uid()), 'Released automatically: decision recorded');
    END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.get_ready_sync_approval_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.get_ready_sync_approval(NEW.id);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'get_ready_sync_approval: %', SQLERRM;
  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, details)
  VALUES ('get_ready_approval_sync_failed', 'service_request', NEW.id::text, NEW.tenant_id::text,
          jsonb_build_object('vin', NEW.vin, 'error', SQLERRM));
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_get_ready_sync_approval ON public.service_requests;
CREATE TRIGGER trg_get_ready_sync_approval AFTER INSERT OR UPDATE OF status ON public.service_requests
  FOR EACH ROW EXECUTE FUNCTION public.get_ready_sync_approval_trigger();

-- Escalation (redefined) ------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ready_escalate_overdue(p_apply boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t record; v_pol jsonb; v_level int; v_l2_at timestamptz; v_to uuid[]; u uuid;
  n1 int := 0; n2 int := 0; v_notes int := 0; v_unassigned int := 0; v_orphaned int := 0; v_resolved int := 0;
  v_l1_named jsonb; v_l2_named jsonb; v_l2_roles text[];
BEGIN
  IF NOT public.vehicle_instance_is_platform_operator() THEN RAISE EXCEPTION 'not_authorized'; END IF;

  -- Owners who left the rooftop: the task goes back to the unassigned queue.
  FOR t IN
    SELECT k.* FROM public.get_ready_tasks k
     WHERE k.completed_at IS NULL AND k.superseded_at IS NULL AND k.owner_user_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.tenant_members m WHERE m.tenant_id = k.tenant_id
                         AND m.user_id = k.owner_user_id AND m.accepted_at IS NOT NULL)
     FOR UPDATE OF k
  LOOP
    v_orphaned := v_orphaned + 1;
    IF NOT p_apply THEN CONTINUE; END IF;
    UPDATE public.get_ready_tasks SET owner_user_id = NULL, assigned_at = NULL, assignment_source = 'unassigned', updated_at = now()
     WHERE id = t.id;
    INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, from_user, reason)
    VALUES (t.tenant_id, t.id, 'unassigned', t.owner_user_id, 'Owner is no longer an active member of this rooftop');
  END LOOP;

  FOR t IN
    SELECT k.*, g.ymm, g.stock_number FROM public.get_ready_tasks k JOIN public.get_ready_records g ON g.id = k.get_ready_record_id
     WHERE k.completed_at IS NULL AND k.superseded_at IS NULL AND k.held_since IS NULL AND k.waiting_on IS NULL
     ORDER BY k.due_at FOR UPDATE OF k
  LOOP
    v_pol := public.get_ready_policy(t.tenant_id);

    -- Unassigned work is never silent: the department manager hears once.
    IF t.owner_user_id IS NULL THEN
      SELECT array_agg(DISTINCT m.user_id) INTO v_to FROM public.tenant_members m
       WHERE m.tenant_id = t.tenant_id AND m.accepted_at IS NOT NULL AND m.user_id IS NOT NULL
         AND lower(trim(m.role)) = ANY (public.get_ready_department_manager_roles(t.department));
      IF v_to IS NULL THEN
        SELECT array_agg(DISTINCT m.user_id) INTO v_to FROM public.tenant_members m
         WHERE m.tenant_id = t.tenant_id AND m.accepted_at IS NOT NULL AND m.user_id IS NOT NULL
           AND lower(trim(m.role)) IN ('general_manager', 'gsm', 'owner');
      END IF;
      IF p_apply THEN
        FOREACH u IN ARRAY coalesce(v_to, ARRAY[]::uuid[]) LOOP
          INSERT INTO public.user_notifications (tenant_id, user_id, type, dedupe_key, vin, payload)
          VALUES (t.tenant_id, u, 'get_ready_unassigned', 'get_ready_unassigned:' || t.id || ':' || u, t.vin,
                  jsonb_build_object('task_id', t.id, 'department', t.department, 'due_at', t.due_at,
                                     'ymm', t.ymm, 'stock_number', t.stock_number))
          ON CONFLICT (dedupe_key) DO NOTHING;
          IF FOUND THEN v_unassigned := v_unassigned + 1; END IF;
        END LOOP;
      END IF;
    END IF;

    IF t.due_at >= now() OR t.escalation_level >= 2 THEN CONTINUE; END IF;
    v_l2_at := CASE WHEN coalesce(v_pol #>> '{escalation,level2_basis}', 'business') = 'business'
      THEN public.get_ready_add_business_hours(v_pol, t.due_at, (v_pol #>> '{escalation,level2_after_hours}')::numeric)
      ELSE t.due_at + make_interval(secs => ((v_pol #>> '{escalation,level2_after_hours}')::numeric * 3600)::double precision) END;
    v_level := CASE WHEN now() >= v_l2_at THEN 2 ELSE 1 END;
    IF v_level <= t.escalation_level THEN CONTINUE; END IF;
    IF v_level = 1 THEN n1 := n1 + 1; ELSE n2 := n2 + 1; END IF;
    IF NOT p_apply THEN CONTINUE; END IF;

    v_l1_named := v_pol #> ARRAY['escalation', 'level1_users', t.department];
    v_l2_named := v_pol #> '{escalation,level2_users}';
    v_l2_roles := ARRAY(SELECT jsonb_array_elements_text(coalesce(v_pol #> '{escalation,level2_roles}', '["general_manager","gsm"]'::jsonb)));
    SELECT array_agg(DISTINCT m.user_id) INTO v_to FROM public.tenant_members m
     WHERE m.tenant_id = t.tenant_id AND m.accepted_at IS NOT NULL AND m.user_id IS NOT NULL
       AND (m.user_id = t.owner_user_id
            OR CASE WHEN v_level = 1 THEN
                 CASE WHEN jsonb_typeof(v_l1_named) = 'array' AND jsonb_array_length(v_l1_named) > 0
                      THEN m.user_id::text IN (SELECT jsonb_array_elements_text(v_l1_named))
                      ELSE lower(trim(m.role)) = ANY (public.get_ready_department_manager_roles(t.department)) END
               ELSE
                 CASE WHEN jsonb_typeof(v_l2_named) = 'array' AND jsonb_array_length(v_l2_named) > 0
                      THEN m.user_id::text IN (SELECT jsonb_array_elements_text(v_l2_named))
                      ELSE lower(trim(m.role)) = ANY (v_l2_roles) END
               END);
    FOREACH u IN ARRAY coalesce(v_to, ARRAY[]::uuid[]) LOOP
      INSERT INTO public.user_notifications (tenant_id, user_id, type, dedupe_key, vin, payload)
      VALUES (t.tenant_id, u, 'get_ready_overdue',
              'get_ready_overdue:' || t.id || ':' || v_level || ':' || u, t.vin,
              jsonb_build_object('task_id', t.id, 'department', t.department, 'level', v_level, 'due_at', t.due_at,
                                 'ymm', t.ymm, 'stock_number', t.stock_number, 'owner_user_id', t.owner_user_id))
      ON CONFLICT (dedupe_key) DO NOTHING;
      IF FOUND THEN v_notes := v_notes + 1; END IF;
    END LOOP;
    UPDATE public.get_ready_tasks SET escalation_level = v_level, escalated_at = now(), updated_at = now() WHERE id = t.id;
    INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, detail)
    VALUES (t.tenant_id, t.id, 'escalated', jsonb_build_object('level', v_level, 'notified', coalesce(array_length(v_to, 1), 0)));
  END LOOP;

  -- Auto-resolve: notices about work that is done, superseded or now owned.
  IF p_apply THEN
    WITH resolved AS (
      UPDATE public.user_notifications n
         SET read_at = coalesce(n.read_at, now()),
             payload = n.payload || jsonb_build_object('resolved_at', now())
        FROM public.get_ready_tasks k
       WHERE n.type IN ('get_ready_overdue', 'get_ready_unassigned') AND n.read_at IS NULL
         AND NOT (n.payload ? 'resolved_at')
         AND k.id::text = n.payload ->> 'task_id'
         AND (k.completed_at IS NOT NULL OR k.superseded_at IS NOT NULL
              OR (n.type = 'get_ready_unassigned' AND k.owner_user_id IS NOT NULL))
      RETURNING n.id)
    SELECT count(*) INTO v_resolved FROM resolved;
  END IF;

  RETURN jsonb_build_object('applied', p_apply, 'to_level_1', n1, 'to_level_2', n2, 'notifications', v_notes,
    'unassigned_notices', v_unassigned, 'owners_unassigned', v_orphaned, 'auto_resolved', v_resolved, 'at', now());
END $$;

-- Board (redefined: approval, holds, waiting, exceptions) ---------------------

CREATE OR REPLACE FUNCTION public.get_ready_task_board(p_tenant uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d text[] := public.command_center_departments_for(p_tenant);
  v_depts text[]; v_uid uuid := (SELECT auth.uid()); v_role text; v_can_assign text[];
  v_tasks jsonb; v_summary jsonb; v_done jsonb; v_people jsonb; v_exceptions jsonb;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'not_a_member'; END IF;
  v_depts := ARRAY(SELECT x FROM unnest(ARRAY['service', 'approval', 'detail', 'vendor']) x
                    WHERE (x IN ('vendor', 'approval') AND ('used_car_manager' = ANY (d) OR 'inventory' = ANY (d))) OR x = ANY (d));
  SELECT lower(trim(role)) INTO v_role FROM public.tenant_members
   WHERE tenant_id = p_tenant AND user_id = v_uid AND accepted_at IS NOT NULL ORDER BY accepted_at LIMIT 1;
  v_can_assign := ARRAY(SELECT x FROM unnest(v_depts) x
                         WHERE public.vehicle_instance_is_platform_operator() OR v_role = ANY (public.get_ready_manager_roles(x)));

  SELECT coalesce(jsonb_agg(j ORDER BY (j->>'overdue')::boolean DESC, j->>'due_at'), '[]'::jsonb) INTO v_tasks FROM (
    SELECT jsonb_build_object('id', t.id, 'vin', t.vin, 'department', t.department, 'ymm', g.ymm, 'stock_number', g.stock_number,
             'record_id', g.id, 'owner_user_id', t.owner_user_id, 'assignment_source', t.assignment_source,
             'due_at', t.due_at, 'overdue', t.due_at < now() AND t.held_since IS NULL AND t.waiting_on IS NULL,
             'hours_left', round(extract(epoch FROM t.due_at - now()) / 3600.0)::int,
             'clock_basis', t.clock_basis, 'waiting_on', t.waiting_on,
             'hold', CASE WHEN t.held_since IS NOT NULL THEN (
                 SELECT jsonb_build_object('kind', h.kind, 'reason', h.reason, 'expected_by', h.expected_by, 'placed_at', h.placed_at)
                   FROM public.get_ready_holds h WHERE h.task_id = t.id AND h.released_at IS NULL) END,
             'service_request_id', t.service_request_id,
             'started_at', t.started_at, 'escalation_level', t.escalation_level,
             'reassigned_count', t.reassigned_count, 'mine', t.owner_user_id = v_uid,
             'can_reassign', t.department = ANY (v_can_assign),
             'can_hold', t.department = ANY (v_can_assign) OR t.owner_user_id = v_uid) AS j
      FROM public.get_ready_tasks t JOIN public.get_ready_records g ON g.id = t.get_ready_record_id
     WHERE t.tenant_id = p_tenant AND t.completed_at IS NULL AND t.superseded_at IS NULL
       AND t.department = ANY (v_depts)
     ORDER BY t.due_at LIMIT 500) s;

  SELECT jsonb_build_object(
      'open', count(*),
      'overdue', count(*) FILTER (WHERE due_at < now() AND held_since IS NULL AND waiting_on IS NULL),
      'unassigned', count(*) FILTER (WHERE owner_user_id IS NULL),
      'due_24h', count(*) FILTER (WHERE due_at >= now() AND due_at < now() + interval '24 hours' AND held_since IS NULL AND waiting_on IS NULL),
      'escalated', count(*) FILTER (WHERE escalation_level > 0),
      'on_hold', count(*) FILTER (WHERE held_since IS NOT NULL),
      'waiting', count(*) FILTER (WHERE waiting_on IS NOT NULL))
    INTO v_summary FROM public.get_ready_tasks
   WHERE tenant_id = p_tenant AND completed_at IS NULL AND superseded_at IS NULL AND department = ANY (v_depts);

  SELECT coalesce(jsonb_agg(e ORDER BY e->>'since'), '[]'::jsonb) INTO v_exceptions FROM (
    SELECT jsonb_build_object('task_id', t.id, 'vin', t.vin, 'department', t.department, 'ymm', g.ymm,
             'kind', CASE
               WHEN t.owner_user_id IS NULL THEN 'unassigned'
               WHEN NOT EXISTS (SELECT 1 FROM public.tenant_members m WHERE m.tenant_id = t.tenant_id
                                  AND m.user_id = t.owner_user_id AND m.accepted_at IS NOT NULL) THEN 'owner_inactive'
               WHEN h.id IS NOT NULL AND h.expected_by < now() THEN 'hold_past_expected'
               ELSE 'escalated_level_2' END,
             'since', CASE WHEN h.id IS NOT NULL AND h.expected_by < now() THEN h.expected_by
                           WHEN t.escalation_level = 2 THEN t.escalated_at ELSE t.created_at END) AS e
      FROM public.get_ready_tasks t JOIN public.get_ready_records g ON g.id = t.get_ready_record_id
      LEFT JOIN public.get_ready_holds h ON h.task_id = t.id AND h.released_at IS NULL
     WHERE t.tenant_id = p_tenant AND t.completed_at IS NULL AND t.superseded_at IS NULL AND t.department = ANY (v_depts)
       AND (t.owner_user_id IS NULL
            OR NOT EXISTS (SELECT 1 FROM public.tenant_members m WHERE m.tenant_id = t.tenant_id
                             AND m.user_id = t.owner_user_id AND m.accepted_at IS NOT NULL)
            OR (h.id IS NOT NULL AND h.expected_by < now())
            OR t.escalation_level = 2)
     LIMIT 200) s;

  SELECT coalesce(jsonb_object_agg(department, jsonb_build_object('completed', n, 'on_time', on_time, 'median_hours', med)), '{}'::jsonb)
    INTO v_done FROM (
      SELECT department, count(*) AS n, count(*) FILTER (WHERE completed_at <= due_at) AS on_time,
             round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM completed_at - created_at) / 3600.0))::numeric, 1) AS med
        FROM public.get_ready_tasks
       WHERE tenant_id = p_tenant AND completed_at >= now() - interval '30 days' AND department = ANY (v_depts)
       GROUP BY department) s;

  SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', lower(trim(m.role))) ORDER BY m.role, m.user_id), '[]'::jsonb)
    INTO v_people FROM public.tenant_members m
   WHERE m.tenant_id = p_tenant AND m.accepted_at IS NOT NULL AND m.user_id IS NOT NULL AND cardinality(v_can_assign) > 0;

  RETURN jsonb_build_object('generated_at', now(), 'departments', to_jsonb(v_depts), 'can_reassign', to_jsonb(v_can_assign),
    'summary', v_summary, 'completed_30d', v_done, 'tasks', v_tasks, 'exceptions', v_exceptions, 'assignable', v_people);
END $$;

-- Installation verification before delivery ---------------------------------

CREATE OR REPLACE FUNCTION public.get_ready_installs_unverified(p_tenant uuid, p_vin text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_vin text := upper(trim(coalesce(p_vin, ''))); v_snap jsonb;
BEGIN
  IF p_tenant IS NULL OR v_vin = '' THEN RETURN false; END IF;
  SELECT products_snapshot INTO v_snap FROM public.addendums
   WHERE tenant_id = p_tenant AND upper(vehicle_vin) = v_vin
     AND public.vehicle_evidence_counts(tenant_id, vehicle_vin, vehicle_instance_id)
   ORDER BY created_at DESC LIMIT 1;
  IF v_snap IS NULL OR jsonb_typeof(v_snap) <> 'array' THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_snap) prod
     WHERE coalesce(prod->>'badge_type', 'installed') = 'installed'
       AND coalesce(btrim(prod->>'name'), '') <> ''
       AND NOT EXISTS (
         SELECT 1 FROM public.install_proofs ip
          WHERE ip.tenant_id = p_tenant AND upper(ip.vehicle_vin) = v_vin AND ip.is_verified = true
            AND public.vehicle_evidence_counts(ip.tenant_id, ip.vehicle_vin, ip.vehicle_instance_id)
            AND lower(btrim(ip.product_name)) = lower(btrim(prod->>'name'))));
END $$;

DO $$
BEGIN
  IF to_regclass('public.vehicle_delivery_clearance') IS NOT NULL THEN
    EXECUTE $f$
      CREATE OR REPLACE FUNCTION public.get_ready_install_delivery_gate()
      RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $g$
      BEGIN
        IF NEW.state = 'cleared_for_delivery'
           AND coalesce((public.get_ready_policy(NEW.tenant_id) ->> 'install_before_delivery')::boolean, true)
           AND public.get_ready_installs_unverified(NEW.tenant_id, NEW.vin) THEN
          NEW.state := 'blocked_failed_items';
          NEW.reason_codes := array_append(coalesce(NEW.reason_codes, '{}'), 'INSTALL_VERIFICATION_PENDING');
        END IF;
        RETURN NEW;
      END $g$;
    $f$;
    EXECUTE 'DROP TRIGGER IF EXISTS trg_get_ready_install_delivery_gate ON public.vehicle_delivery_clearance';
    EXECUTE 'CREATE TRIGGER trg_get_ready_install_delivery_gate BEFORE INSERT OR UPDATE ON public.vehicle_delivery_clearance
               FOR EACH ROW EXECUTE FUNCTION public.get_ready_install_delivery_gate()';
  END IF;
END $$;

-- A verified install proof refreshes the vehicle's clearance at once.
CREATE OR REPLACE FUNCTION public.get_ready_install_refresh_clearance()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.is_verified IS TRUE AND to_regprocedure('public.recompute_delivery_clearance(uuid,text)') IS NOT NULL THEN
    BEGIN
      PERFORM public.recompute_delivery_clearance(NEW.tenant_id, NEW.vehicle_vin);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'get_ready_install_refresh_clearance: %', SQLERRM;
    END;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_get_ready_install_refresh_clearance ON public.install_proofs;
CREATE TRIGGER trg_get_ready_install_refresh_clearance AFTER INSERT OR UPDATE ON public.install_proofs
  FOR EACH ROW EXECUTE FUNCTION public.get_ready_install_refresh_clearance();

-- Grants ----------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.get_ready_policy(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_ready_day_window(jsonb, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ready_add_business_hours(jsonb, timestamptz, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ready_business_seconds(jsonb, timestamptz, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ready_compute_due(jsonb, text, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ready_can_admin_policy(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ready_policy_get(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ready_policy_set(uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ready_pick_owner(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_ready_release_hold_internal(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_ready_can_act_on_task(public.get_ready_tasks) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_ready_hold_place(uuid, text, text, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ready_hold_release(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ready_sync_tasks(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_ready_sync_approval(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_ready_escalate_overdue(boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_ready_task_board(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ready_installs_unverified(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ready_policy_get(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ready_policy_set(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ready_hold_place(uuid, text, text, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ready_hold_release(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ready_task_board(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ready_escalate_overdue(boolean) TO service_role;

NOTIFY pgrst, 'reload schema';
