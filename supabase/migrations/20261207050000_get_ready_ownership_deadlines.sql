-- Automatic Get Ready: ownership, deadlines, escalation, reassignment and
-- custody episodes (AutoLabels handoff V2, Phase E2).
--
-- Get Ready records are already created automatically for every ingested
-- vehicle (create_draft_get_ready, 20260908120000), one per (tenant, vin).
-- What was missing, and what this adds:
--
--   1. get_ready_tasks: one task per department (service, detail, vendor)
--      that has lines on the record, for the record's custody episode. Each
--      task has an owner, a deadline from the dealer's SLA hours, and
--      started / completed timestamps derived from the item statuses. A
--      task reopens if a line goes back to pending. Tasks are kept in sync by
--      a trigger on get_ready_records, so nobody creates them by hand and a
--      re-run changes nothing (idempotent on record + department + episode).
--   2. Ownership: new tasks are assigned round-robin to the accepted member
--      with the fewest open tasks in that department's roles, unless the
--      dealer sets settings.get_ready_auto_assign = 'off'. With nobody
--      eligible (or for vendor lines) the task stays unassigned and shows in
--      the Unassigned queue. Backfilled tasks are never auto-assigned.
--   3. Deadlines: settings.get_ready_sla_hours {service, detail, vendor},
--      default 48 / 24 / 72 calendar hours from the record's start.
--   4. Escalation: get_ready_escalate_overdue(apply) writes in-app
--      notifications only (user_notifications): level 1 to the owner and the
--      department's managers when a task passes its deadline, level 2 to the
--      GM / UCM / owner after settings.get_ready_escalation_hours (default 24)
--      more. It is NOT scheduled here; scheduling it is a separate decision.
--      Overdue is computed from due_at on every read, so the board is right
--      whether or not the escalation job runs.
--   5. Reassignment: get_ready_reassign_task(task, user, reason) for
--      managers, audited in get_ready_task_events (append-only).
--   6. Custody episodes: when a reacquired or transferred-in episode becomes
--      active for a VIN, the existing record (one per tenant + vin, which ~30
--      screens rely on) is snapshotted into get_ready_episode_history and
--      reset in place for the new stay: every line back to pending, dates and
--      inspection fields cleared, linked to the new episode. Tasks of the old
--      episode are closed as superseded. A 'restore' episode (manager decided
--      it is the same stay) never resets. No record yet: one is created.
--   7. get_ready_task_board(tenant) for the Command Center, scoped by the
--      same department roles as command_center_snapshot.
--
-- vehicle_instance_isolation_enforce refuses while unreviewed triggers listen
-- on vehicle_instances; it is redefined with the one trigger added here
-- (trg_get_ready_on_episode) on its reviewed list, otherwise unchanged.
--
-- Additive and idempotent. Rollback: drop trg_get_ready_sync_tasks and
-- trg_get_ready_on_episode; re-run 20261206210000's
-- vehicle_instance_isolation_enforce. The new tables can stay.

DO $$
BEGIN
  IF to_regclass('public.get_ready_records') IS NULL OR to_regclass('public.vehicle_instances') IS NULL
     OR to_regprocedure('public.vehicle_instance_is_platform_operator()') IS NULL
     OR to_regprocedure('public.command_center_departments_for(uuid)') IS NULL THEN
    RAISE EXCEPTION 'apply 20261206210000 and 20261207010000 first';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.get_ready_tasks (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL,
  get_ready_record_id uuid NOT NULL REFERENCES public.get_ready_records(id) ON DELETE CASCADE,
  vin                 text NOT NULL,
  vehicle_instance_id uuid,
  department          text NOT NULL CHECK (department IN ('service', 'detail', 'vendor')),
  owner_user_id       uuid,
  assigned_at         timestamptz,
  assignment_source   text NOT NULL DEFAULT 'unassigned' CHECK (assignment_source IN ('auto', 'manager', 'unassigned')),
  due_at              timestamptz NOT NULL,
  started_at          timestamptz,
  completed_at        timestamptz,
  superseded_at       timestamptz,
  escalation_level    integer NOT NULL DEFAULT 0 CHECK (escalation_level BETWEEN 0 AND 2),
  escalated_at        timestamptz,
  reassigned_count    integer NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_get_ready_tasks_record_dept_episode
  ON public.get_ready_tasks (get_ready_record_id, department, coalesce(vehicle_instance_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS idx_get_ready_tasks_open
  ON public.get_ready_tasks (tenant_id, department, due_at) WHERE completed_at IS NULL AND superseded_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_get_ready_tasks_owner
  ON public.get_ready_tasks (owner_user_id) WHERE completed_at IS NULL AND superseded_at IS NULL;

CREATE TABLE IF NOT EXISTS public.get_ready_task_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL,
  task_id    uuid NOT NULL REFERENCES public.get_ready_tasks(id) ON DELETE CASCADE,
  event      text NOT NULL CHECK (event IN ('created', 'assigned', 'reassigned', 'started', 'completed', 'reopened', 'escalated', 'superseded')),
  actor      uuid,
  from_user  uuid,
  to_user    uuid,
  reason     text,
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_get_ready_task_events_task ON public.get_ready_task_events (task_id, created_at);

CREATE TABLE IF NOT EXISTS public.get_ready_episode_history (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL,
  get_ready_record_id uuid NOT NULL,
  vin                 text NOT NULL,
  prior_instance_id   uuid,
  new_instance_id     uuid NOT NULL,
  opened_reason       text,
  snapshot            jsonb NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (get_ready_record_id, new_instance_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['get_ready_tasks', 'get_ready_task_events', 'get_ready_episode_history'] LOOP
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

CREATE OR REPLACE FUNCTION public.get_ready_history_append_only()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
DROP TRIGGER IF EXISTS trg_get_ready_task_events_append_only ON public.get_ready_task_events;
CREATE TRIGGER trg_get_ready_task_events_append_only BEFORE UPDATE OR DELETE ON public.get_ready_task_events
  FOR EACH ROW EXECUTE FUNCTION public.get_ready_history_append_only();
DROP TRIGGER IF EXISTS trg_get_ready_episode_history_append_only ON public.get_ready_episode_history;
CREATE TRIGGER trg_get_ready_episode_history_append_only BEFORE UPDATE OR DELETE ON public.get_ready_episode_history
  FOR EACH ROW EXECUTE FUNCTION public.get_ready_history_append_only();

-- Settings ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ready_sla_hours(p_tenant uuid, p_department text)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT CASE WHEN (settings #>> ARRAY['get_ready_sla_hours', p_department]) ~ '^[0-9]{1,4}$'
                 THEN nullif((settings #>> ARRAY['get_ready_sla_hours', p_department])::integer, 0) END
       FROM public.dealer_profiles WHERE tenant_id = p_tenant),
    CASE p_department WHEN 'service' THEN 48 WHEN 'detail' THEN 24 ELSE 72 END);
$$;

CREATE OR REPLACE FUNCTION public.get_ready_escalation_hours(p_tenant uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT CASE WHEN (settings ->> 'get_ready_escalation_hours') ~ '^[0-9]{1,4}$'
                 THEN nullif((settings ->> 'get_ready_escalation_hours')::integer, 0) END
       FROM public.dealer_profiles WHERE tenant_id = p_tenant), 24);
$$;

CREATE OR REPLACE FUNCTION public.get_ready_department_roles(p_department text)
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_department
    WHEN 'service' THEN ARRAY['service_manager', 'service_advisor', 'service_writer', 'technician', 'service']
    WHEN 'detail' THEN ARRAY['detail']
    ELSE ARRAY[]::text[] END;
$$;

CREATE OR REPLACE FUNCTION public.get_ready_manager_roles(p_department text)
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['owner', 'admin', 'general_manager', 'gsm', 'used_car_manager', 'inventory_manager']
         || CASE WHEN p_department = 'service' THEN ARRAY['service_manager'] ELSE ARRAY[]::text[] END;
$$;

-- Round robin: fewest open tasks in this tenant, ties by user id.
CREATE OR REPLACE FUNCTION public.get_ready_pick_owner(p_tenant uuid, p_department text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.user_id
    FROM public.tenant_members m
   WHERE m.tenant_id = p_tenant AND m.accepted_at IS NOT NULL AND m.user_id IS NOT NULL
     AND lower(trim(m.role)) = ANY (public.get_ready_department_roles(p_department))
   ORDER BY (SELECT count(*) FROM public.get_ready_tasks t
              WHERE t.tenant_id = p_tenant AND t.owner_user_id = m.user_id
                AND t.completed_at IS NULL AND t.superseded_at IS NULL), m.user_id
   LIMIT 1;
$$;

-- Sync -------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ready_sync_tasks(p_record_id uuid, p_auto_assign boolean DEFAULT true)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  g public.get_ready_records%ROWTYPE;
  d text; v_total int; v_done int; v_task public.get_ready_tasks%ROWTYPE;
  v_owner uuid; v_auto boolean; v_start timestamptz; v_n int := 0;
BEGIN
  SELECT * INTO g FROM public.get_ready_records WHERE id = p_record_id;
  IF g.id IS NULL OR g.tenant_id IS NULL THEN RETURN 0; END IF;
  v_start := coalesce(g.get_ready_start_date, g.created_at, now());
  v_auto := p_auto_assign AND coalesce(
    (SELECT lower(settings ->> 'get_ready_auto_assign') FROM public.dealer_profiles WHERE tenant_id = g.tenant_id), 'round_robin') <> 'off';

  FOREACH d IN ARRAY ARRAY['service', 'detail', 'vendor'] LOOP
    SELECT count(*), count(*) FILTER (WHERE x->>'status' = 'complete')
      INTO v_total, v_done
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(g.items) = 'array' THEN g.items ELSE '[]'::jsonb END) x
     WHERE coalesce(x->>'department', 'service') = d;

    SELECT * INTO v_task FROM public.get_ready_tasks
     WHERE get_ready_record_id = g.id AND department = d
       AND vehicle_instance_id IS NOT DISTINCT FROM g.vehicle_instance_id;
    -- Same stay, link only moved (episode first stamped, or quarantined by
    -- the isolation backfill): the open task follows the record. A new stay
    -- supersedes every earlier task first, so nothing is adopted across stays.
    IF v_task.id IS NULL THEN
      UPDATE public.get_ready_tasks SET vehicle_instance_id = g.vehicle_instance_id, updated_at = now()
       WHERE id = (SELECT id FROM public.get_ready_tasks
                    WHERE get_ready_record_id = g.id AND department = d AND superseded_at IS NULL
                    ORDER BY created_at DESC LIMIT 1)
      RETURNING * INTO v_task;
    END IF;

    IF v_task.id IS NULL THEN
      IF v_total = 0 THEN CONTINUE; END IF;
      v_owner := CASE WHEN v_auto THEN public.get_ready_pick_owner(g.tenant_id, d) END;
      INSERT INTO public.get_ready_tasks (tenant_id, get_ready_record_id, vin, vehicle_instance_id, department,
          owner_user_id, assigned_at, assignment_source, due_at, started_at, completed_at)
      VALUES (g.tenant_id, g.id, upper(trim(g.vin)), g.vehicle_instance_id, d,
          v_owner, CASE WHEN v_owner IS NOT NULL THEN now() END,
          CASE WHEN v_owner IS NOT NULL THEN 'auto' ELSE 'unassigned' END,
          v_start + make_interval(hours => public.get_ready_sla_hours(g.tenant_id, d)),
          CASE WHEN v_done > 0 THEN now() END,
          CASE WHEN v_done = v_total THEN now() END)
      ON CONFLICT DO NOTHING
      RETURNING * INTO v_task;
      IF v_task.id IS NOT NULL THEN
        v_n := v_n + 1;
        INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor, to_user, detail)
        VALUES (g.tenant_id, v_task.id, 'created', (SELECT auth.uid()), v_owner,
                jsonb_build_object('due_at', v_task.due_at, 'assignment', v_task.assignment_source, 'lines', v_total));
      END IF;
      CONTINUE;
    END IF;

    IF v_task.superseded_at IS NOT NULL THEN CONTINUE; END IF;
    IF v_task.started_at IS NULL AND v_done > 0 THEN
      UPDATE public.get_ready_tasks SET started_at = now(), updated_at = now() WHERE id = v_task.id;
      INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor) VALUES (g.tenant_id, v_task.id, 'started', (SELECT auth.uid()));
    END IF;
    IF v_task.completed_at IS NULL AND v_total > 0 AND v_done = v_total THEN
      UPDATE public.get_ready_tasks SET completed_at = now(), started_at = coalesce(started_at, now()), updated_at = now() WHERE id = v_task.id;
      INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor, detail)
      VALUES (g.tenant_id, v_task.id, 'completed', (SELECT auth.uid()),
              jsonb_build_object('late', now() > v_task.due_at, 'hours', round(extract(epoch FROM now() - v_task.created_at) / 3600.0, 1)));
    ELSIF v_task.completed_at IS NOT NULL AND v_done < v_total THEN
      UPDATE public.get_ready_tasks SET completed_at = NULL, updated_at = now() WHERE id = v_task.id;
      INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor, detail)
      VALUES (g.tenant_id, v_task.id, 'reopened', (SELECT auth.uid()), jsonb_build_object('open_lines', v_total - v_done));
    END IF;
  END LOOP;
  RETURN v_n;
END $$;

CREATE OR REPLACE FUNCTION public.get_ready_sync_tasks_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.get_ready_sync_tasks(NEW.id,
    TG_OP = 'INSERT' OR coalesce(current_setting('get_ready.new_episode', true), '') = 'on');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- Task bookkeeping must never break a Get Ready write.
  RAISE WARNING 'get_ready_sync_tasks: %', SQLERRM;
  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, details)
  VALUES ('get_ready_task_sync_failed', 'get_ready_record', NEW.id::text, NEW.tenant_id::text,
          jsonb_build_object('vin', NEW.vin, 'error', SQLERRM));
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_get_ready_sync_tasks ON public.get_ready_records;
CREATE TRIGGER trg_get_ready_sync_tasks AFTER INSERT OR UPDATE OF items, vehicle_instance_id ON public.get_ready_records
  FOR EACH ROW EXECUTE FUNCTION public.get_ready_sync_tasks_trigger();

-- Custody episodes ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ready_open_episode(p_tenant uuid, p_vin text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_vin text := upper(trim(coalesce(p_vin, '')));
  v_inst public.vehicle_instances%ROWTYPE;
  g public.get_ready_records%ROWTYPE;
  v_cond text; v_items jsonb; v_extra jsonb; v_id uuid;
BEGIN
  SELECT * INTO v_inst FROM public.vehicle_instances
   WHERE tenant_id = p_tenant AND vin = v_vin AND status = 'active' ORDER BY created_at DESC LIMIT 1;
  IF v_inst.id IS NULL THEN RETURN jsonb_build_object('action', 'none', 'reason', 'no_active_episode'); END IF;

  SELECT * INTO g FROM public.get_ready_records WHERE tenant_id = p_tenant AND upper(vin) = v_vin
   ORDER BY created_at LIMIT 1 FOR UPDATE;

  IF g.id IS NULL THEN
    BEGIN
      v_id := public.create_draft_get_ready(p_tenant, v_vin);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, details)
      VALUES ('get_ready_episode_sync_failed', 'vehicle_instance', v_inst.id::text, p_tenant::text,
              jsonb_build_object('vin', v_vin, 'opened_reason', v_inst.opened_reason, 'error', SQLERRM));
      RETURN jsonb_build_object('action', 'none', 'reason', 'create_failed', 'error', SQLERRM);
    END;
    RETURN jsonb_build_object('action', CASE WHEN v_id IS NULL THEN 'none' ELSE 'created' END, 'record_id', v_id);
  END IF;

  IF g.vehicle_instance_id IS NOT DISTINCT FROM v_inst.id THEN
    RETURN jsonb_build_object('action', 'none', 'reason', 'already_current', 'record_id', g.id);
  END IF;

  PERFORM set_config('vehicle_instance.relink', 'on', true);
  IF g.vehicle_instance_id IS NULL OR v_inst.opened_reason NOT IN ('reacquisition', 'transfer_in') THEN
    UPDATE public.get_ready_records SET vehicle_instance_id = v_inst.id, vehicle_instance_link = 'relinked' WHERE id = g.id;
    PERFORM set_config('vehicle_instance.relink', '', true);
    INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
    VALUES ('get_ready_linked_to_episode', 'get_ready_record', g.id::text, p_tenant::text, (SELECT auth.uid()),
            jsonb_build_object('vin', v_vin, 'prior_instance_id', g.vehicle_instance_id, 'new_instance_id', v_inst.id,
                               'opened_reason', v_inst.opened_reason));
    RETURN jsonb_build_object('action', 'linked', 'record_id', g.id, 'opened_reason', v_inst.opened_reason);
  END IF;

  INSERT INTO public.get_ready_episode_history (tenant_id, get_ready_record_id, vin, prior_instance_id, new_instance_id, opened_reason, snapshot)
  VALUES (p_tenant, g.id, v_vin, g.vehicle_instance_id, v_inst.id, v_inst.opened_reason,
          to_jsonb(g) || jsonb_build_object('invoice_ids',
            CASE WHEN to_regclass('public.get_ready_invoices') IS NULL THEN '[]'::jsonb
                 ELSE coalesce((SELECT jsonb_agg(i.id) FROM public.get_ready_invoices i WHERE i.get_ready_record_id = g.id), '[]'::jsonb) END))
  ON CONFLICT (get_ready_record_id, new_instance_id) DO NOTHING;

  WITH s AS (
    UPDATE public.get_ready_tasks SET superseded_at = now(), updated_at = now()
     WHERE get_ready_record_id = g.id AND superseded_at IS NULL
    RETURNING id, completed_at)
  INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, detail)
  SELECT p_tenant, s.id, 'superseded', jsonb_build_object('new_instance_id', v_inst.id, 'opened_reason', v_inst.opened_reason,
                                                          'was_complete', s.completed_at IS NOT NULL)
    FROM s;

  -- Same worklist for the new stay, every line pending again. Vendor lines go
  -- back to unconfirmed. A car that came back as used after being sold new
  -- gains a service inspection line.
  SELECT coalesce(jsonb_agg(
           (x - 'completed_at' - 'completed_by' - 'notes' - 'vendor_confirmed')
           || jsonb_build_object('id', gen_random_uuid()::text, 'status', 'pending')
           || CASE WHEN x ? 'vendor_confirmed' THEN jsonb_build_object('vendor_confirmed', false) ELSE '{}'::jsonb END), '[]'::jsonb)
    INTO v_items
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(g.items) = 'array' THEN g.items ELSE '[]'::jsonb END) x;
  SELECT lower(coalesce(condition, 'used')) INTO v_cond FROM public.vehicle_listings
   WHERE tenant_id = p_tenant AND upper(vin) = v_vin ORDER BY created_at DESC LIMIT 1;
  IF coalesce(v_cond, 'used') IN ('used', 'cpo', 'certified')
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) x WHERE coalesce(x->>'department', 'service') = 'service') THEN
    IF to_regprocedure('public.get_ready_template_items(uuid,text,text)') IS NOT NULL THEN
      EXECUTE 'SELECT public.get_ready_template_items($1, $2, $3)' INTO v_extra USING p_tenant, coalesce(v_cond, 'used'), 'service';
    END IF;
    v_items := v_items || coalesce(v_extra, jsonb_build_array(jsonb_build_object(
      'id', gen_random_uuid()::text, 'category', 'safety', 'department', 'service',
      'label', 'Used-vehicle safety inspection', 'status', 'pending', 'internal', true)));
  END IF;

  PERFORM set_config('get_ready.new_episode', 'on', true);
  UPDATE public.get_ready_records SET
    items = v_items,
    accessories_to_install = '[]'::jsonb,
    condition = CASE WHEN coalesce(v_cond, 'used') IN ('used', 'cpo', 'certified') THEN 'used' ELSE 'new' END,
    inspection_required = coalesce(v_cond, 'used') IN ('used', 'cpo', 'certified'),
    status = 'pending',
    get_ready_start_date = now(),
    get_ready_complete_date = NULL,
    inventory_date = NULL,
    inspection_complete = false,
    inspection_date = NULL,
    inspection_by = NULL,
    inspection_signature_data = NULL,
    autocurb_inspection_id = NULL,
    assigned_technician = DEFAULT,
    ro_number = DEFAULT,
    acquired_date = coalesce((to_jsonb(v_inst)->>'acquired_at')::date, current_date),
    vehicle_instance_id = v_inst.id,
    vehicle_instance_link = 'relinked'
  WHERE id = g.id;
  PERFORM set_config('get_ready.new_episode', '', true);
  PERFORM set_config('vehicle_instance.relink', '', true);

  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES ('get_ready_reset_for_new_episode', 'get_ready_record', g.id::text, p_tenant::text, (SELECT auth.uid()),
          jsonb_build_object('vin', v_vin, 'prior_instance_id', g.vehicle_instance_id, 'new_instance_id', v_inst.id,
                             'opened_reason', v_inst.opened_reason));
  RETURN jsonb_build_object('action', 'reset', 'record_id', g.id, 'opened_reason', v_inst.opened_reason);
END $$;

CREATE OR REPLACE FUNCTION public.get_ready_on_episode_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'active' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'active') THEN
    PERFORM public.get_ready_open_episode(NEW.tenant_id, NEW.vin);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- Never block a custody write, but leave a trace an operator can find.
  RAISE WARNING 'get_ready_open_episode: %', SQLERRM;
  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, details)
  VALUES ('get_ready_episode_sync_failed', 'vehicle_instance', NEW.id::text, NEW.tenant_id::text,
          jsonb_build_object('vin', NEW.vin, 'opened_reason', NEW.opened_reason, 'error', SQLERRM));
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_get_ready_on_episode ON public.vehicle_instances;
CREATE TRIGGER trg_get_ready_on_episode AFTER INSERT OR UPDATE OF status ON public.vehicle_instances
  FOR EACH ROW EXECUTE FUNCTION public.get_ready_on_episode_trigger();

-- The isolation switch refuses unreviewed listeners on vehicle_instances. The
-- trigger above is local bookkeeping (no cross-app event), so it joins the
-- reviewed list. Otherwise the body is 20261206210000's.
CREATE OR REPLACE FUNCTION public.vehicle_instance_isolation_enforce(p_tenant uuid, p_on boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_extra text[]; v_vin text; v_n int := 0;
BEGIN
  IF NOT public.vehicle_instance_is_platform_operator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  IF p_on THEN
    IF NOT EXISTS (SELECT 1 FROM public.vehicle_instance_isolation_rollout
                    WHERE tenant_id = p_tenant AND backfilled_at IS NOT NULL) THEN
      RAISE EXCEPTION 'backfill_required';
    END IF;
    SELECT array_agg(tgname::text) INTO v_extra FROM pg_trigger
     WHERE tgrelid = 'public.vehicle_instances'::regclass AND NOT tgisinternal
       AND tgname NOT IN ('vehicle_instances_custody_guard', 'vehicle_instances_set_updated_at', 'trg_get_ready_on_episode');
    IF v_extra IS NOT NULL THEN
      RAISE EXCEPTION 'unreviewed_triggers_on_vehicle_instances: %', v_extra;
    END IF;
  END IF;
  UPDATE public.vehicle_instance_isolation_rollout
     SET enforced_at = CASE WHEN p_on THEN now() END,
         enforced_by = CASE WHEN p_on THEN (SELECT auth.uid()) END,
         updated_at = now()
   WHERE tenant_id = p_tenant;
  FOR v_vin IN SELECT vin FROM public.vehicle_delivery_clearance WHERE tenant_id = p_tenant LOOP
    BEGIN
      PERFORM public.recompute_delivery_clearance(p_tenant, v_vin);
      v_n := v_n + 1;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END LOOP;
  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES (CASE WHEN p_on THEN 'vehicle_instance_isolation_enforced' ELSE 'vehicle_instance_isolation_relaxed' END,
          'tenant', p_tenant::text, p_tenant::text, (SELECT auth.uid()), jsonb_build_object('recomputed', v_n));
  RETURN jsonb_build_object('tenant_id', p_tenant, 'enforced', p_on, 'recomputed', v_n);
END; $$;

-- Reassignment ----------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ready_reassign_task(p_task_id uuid, p_user_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.get_ready_tasks%ROWTYPE; v_uid uuid := (SELECT auth.uid()); v_reason text := nullif(trim(coalesce(p_reason, '')), '');
BEGIN
  SELECT * INTO t FROM public.get_ready_tasks WHERE id = p_task_id FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'task_not_found'; END IF;
  IF NOT (public.vehicle_instance_is_platform_operator() OR EXISTS (
      SELECT 1 FROM public.tenant_members m
       WHERE m.tenant_id = t.tenant_id AND m.user_id = v_uid AND m.accepted_at IS NOT NULL
         AND lower(trim(m.role)) = ANY (public.get_ready_manager_roles(t.department)))) THEN
    RAISE EXCEPTION 'not_authorized';
  END IF;
  IF t.completed_at IS NOT NULL OR t.superseded_at IS NOT NULL THEN RAISE EXCEPTION 'task_closed'; END IF;
  IF v_reason IS NULL OR length(v_reason) < 10 THEN RAISE EXCEPTION 'reason_required'; END IF;
  IF p_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.tenant_members m
       WHERE m.tenant_id = t.tenant_id AND m.user_id = p_user_id AND m.accepted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'assignee_not_a_member';
  END IF;
  IF p_user_id IS NOT DISTINCT FROM t.owner_user_id THEN RAISE EXCEPTION 'already_assigned'; END IF;
  UPDATE public.get_ready_tasks SET
    owner_user_id = p_user_id,
    assigned_at = CASE WHEN p_user_id IS NOT NULL THEN now() END,
    assignment_source = CASE WHEN p_user_id IS NOT NULL THEN 'manager' ELSE 'unassigned' END,
    reassigned_count = reassigned_count + CASE WHEN t.owner_user_id IS NOT NULL THEN 1 ELSE 0 END,
    updated_at = now()
  WHERE id = t.id;
  INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, actor, from_user, to_user, reason)
  VALUES (t.tenant_id, t.id, CASE WHEN t.owner_user_id IS NULL THEN 'assigned' ELSE 'reassigned' END,
          v_uid, t.owner_user_id, p_user_id, v_reason);
  RETURN jsonb_build_object('ok', true, 'task_id', t.id, 'owner_user_id', p_user_id);
END $$;

-- Escalation ------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ready_escalate_overdue(p_apply boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t record; v_level int; v_to uuid[]; u uuid; n1 int := 0; n2 int := 0; v_notes int := 0;
BEGIN
  IF NOT public.vehicle_instance_is_platform_operator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  FOR t IN
    SELECT k.*, g.ymm, g.stock_number FROM public.get_ready_tasks k JOIN public.get_ready_records g ON g.id = k.get_ready_record_id
     WHERE k.completed_at IS NULL AND k.superseded_at IS NULL AND k.due_at < now() AND k.escalation_level < 2
     ORDER BY k.due_at FOR UPDATE OF k
  LOOP
    v_level := CASE
      WHEN now() >= t.due_at + make_interval(hours => public.get_ready_escalation_hours(t.tenant_id)) THEN 2
      ELSE 1 END;
    IF v_level <= t.escalation_level THEN CONTINUE; END IF;
    IF v_level = 1 THEN n1 := n1 + 1; ELSE n2 := n2 + 1; END IF;
    IF NOT p_apply THEN CONTINUE; END IF;

    SELECT array_agg(DISTINCT m.user_id) INTO v_to FROM public.tenant_members m
     WHERE m.tenant_id = t.tenant_id AND m.accepted_at IS NOT NULL AND m.user_id IS NOT NULL
       AND (m.user_id = t.owner_user_id
            OR lower(trim(m.role)) = ANY (CASE WHEN v_level = 1
                 THEN ARRAY['used_car_manager', 'inventory_manager'] || CASE WHEN t.department = 'service' THEN ARRAY['service_manager'] ELSE ARRAY[]::text[] END
                 ELSE ARRAY['owner', 'general_manager', 'gsm', 'used_car_manager'] END));
    FOREACH u IN ARRAY coalesce(v_to, ARRAY[]::uuid[]) LOOP
      INSERT INTO public.user_notifications (tenant_id, user_id, type, dedupe_key, vin, payload)
      VALUES (t.tenant_id, u, 'get_ready_overdue',
              'get_ready_overdue:' || t.id || ':' || v_level || ':' || u, t.vin,
              jsonb_build_object('task_id', t.id, 'department', t.department, 'level', v_level, 'due_at', t.due_at,
                                 'ymm', t.ymm, 'stock_number', t.stock_number, 'owner_user_id', t.owner_user_id))
      ON CONFLICT (dedupe_key) DO NOTHING;
      v_notes := v_notes + 1;
    END LOOP;
    UPDATE public.get_ready_tasks SET escalation_level = v_level, escalated_at = now(), updated_at = now() WHERE id = t.id;
    INSERT INTO public.get_ready_task_events (tenant_id, task_id, event, detail)
    VALUES (t.tenant_id, t.id, 'escalated', jsonb_build_object('level', v_level, 'notified', coalesce(array_length(v_to, 1), 0)));
  END LOOP;
  RETURN jsonb_build_object('applied', p_apply, 'to_level_1', n1, 'to_level_2', n2, 'notifications', v_notes, 'at', now());
END $$;

-- Backfill (platform operator): tasks for current records, never auto-assigned.
CREATE OR REPLACE FUNCTION public.get_ready_tasks_backfill(p_tenant uuid, p_apply boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; v_records int := 0; v_tasks int := 0;
BEGIN
  IF NOT public.vehicle_instance_is_platform_operator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  FOR r IN
    SELECT g.id FROM public.get_ready_records g
     WHERE g.tenant_id = p_tenant
       AND EXISTS (SELECT 1 FROM public.vehicle_listings l WHERE l.tenant_id = g.tenant_id AND upper(trim(l.vin)) = upper(g.vin)
                     AND coalesce(l.status, '') <> 'archived')
       AND NOT EXISTS (SELECT 1 FROM public.get_ready_tasks t WHERE t.get_ready_record_id = g.id
                         AND t.vehicle_instance_id IS NOT DISTINCT FROM g.vehicle_instance_id)
  LOOP
    v_records := v_records + 1;
    IF p_apply THEN v_tasks := v_tasks + public.get_ready_sync_tasks(r.id, false); END IF;
  END LOOP;
  RETURN jsonb_build_object('tenant_id', p_tenant, 'applied', p_apply, 'records', v_records, 'tasks_created', v_tasks);
END $$;

-- Board -----------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ready_task_board(p_tenant uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d text[] := public.command_center_departments_for(p_tenant);
  v_depts text[]; v_uid uuid := (SELECT auth.uid()); v_role text; v_can_assign text[];
  v_tasks jsonb; v_summary jsonb; v_done jsonb; v_people jsonb;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'not_a_member'; END IF;
  v_depts := ARRAY(SELECT x FROM unnest(ARRAY['service', 'detail', 'vendor']) x
                    WHERE (x = 'vendor' AND ('used_car_manager' = ANY (d) OR 'inventory' = ANY (d))) OR x = ANY (d));
  SELECT lower(trim(role)) INTO v_role FROM public.tenant_members
   WHERE tenant_id = p_tenant AND user_id = v_uid AND accepted_at IS NOT NULL ORDER BY accepted_at LIMIT 1;
  v_can_assign := ARRAY(SELECT x FROM unnest(v_depts) x
                         WHERE public.vehicle_instance_is_platform_operator() OR v_role = ANY (public.get_ready_manager_roles(x)));

  SELECT coalesce(jsonb_agg(j ORDER BY (j->>'overdue')::boolean DESC, j->>'due_at'), '[]'::jsonb) INTO v_tasks FROM (
    SELECT jsonb_build_object('id', t.id, 'vin', t.vin, 'department', t.department, 'ymm', g.ymm, 'stock_number', g.stock_number,
             'record_id', g.id, 'owner_user_id', t.owner_user_id, 'assignment_source', t.assignment_source,
             'due_at', t.due_at, 'overdue', t.due_at < now(),
             'hours_left', round(extract(epoch FROM t.due_at - now()) / 3600.0)::int,
             'started_at', t.started_at, 'escalation_level', t.escalation_level,
             'reassigned_count', t.reassigned_count, 'mine', t.owner_user_id = v_uid,
             'can_reassign', t.department = ANY (v_can_assign)) AS j
      FROM public.get_ready_tasks t JOIN public.get_ready_records g ON g.id = t.get_ready_record_id
     WHERE t.tenant_id = p_tenant AND t.completed_at IS NULL AND t.superseded_at IS NULL
       AND t.department = ANY (v_depts)
     ORDER BY t.due_at LIMIT 500) s;

  SELECT jsonb_build_object(
      'open', count(*),
      'overdue', count(*) FILTER (WHERE due_at < now()),
      'unassigned', count(*) FILTER (WHERE owner_user_id IS NULL),
      'due_24h', count(*) FILTER (WHERE due_at >= now() AND due_at < now() + interval '24 hours'),
      'escalated', count(*) FILTER (WHERE escalation_level > 0))
    INTO v_summary FROM public.get_ready_tasks
   WHERE tenant_id = p_tenant AND completed_at IS NULL AND superseded_at IS NULL AND department = ANY (v_depts);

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
    'summary', v_summary, 'completed_30d', v_done, 'tasks', v_tasks, 'assignable', v_people);
END $$;

REVOKE ALL ON FUNCTION public.get_ready_sla_hours(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ready_escalation_hours(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ready_pick_owner(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_ready_sync_tasks(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_ready_open_episode(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_ready_escalate_overdue(boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_ready_tasks_backfill(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_ready_reassign_task(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ready_task_board(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ready_escalate_overdue(boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_ready_tasks_backfill(uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_ready_reassign_task(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ready_task_board(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.vehicle_instance_isolation_enforce(uuid, boolean) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
