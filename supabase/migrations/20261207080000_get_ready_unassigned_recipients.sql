-- Get Ready: unassigned tasks always reach someone (AutoLabels handoff V2).
--
-- Staging showed a rooftop whose members match none of the department
-- manager roles: unassigned tasks there notified nobody. The escalation job
-- now walks the rooftop's own escalation settings before falling back to
-- roles, and records the task in audit_log when no recipient exists at all.
-- Only get_ready_escalate_overdue changes (otherwise identical to
-- 20261207070000) plus a helper. Requires 20261207070000.

DO $$
BEGIN
  IF to_regprocedure('public.get_ready_policy(uuid)') IS NULL THEN
    RAISE EXCEPTION 'apply 20261207070000 first';
  END IF;
END $$;

-- Active members of a rooftop, from a named list (jsonb array of user ids)
-- or by role. NULL when nobody matches.
CREATE OR REPLACE FUNCTION public.get_ready_active_members(p_tenant uuid, p_named jsonb, p_roles text[])
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT array_agg(DISTINCT m.user_id ORDER BY m.user_id) FROM public.tenant_members m
   WHERE m.tenant_id = p_tenant AND m.accepted_at IS NOT NULL AND m.user_id IS NOT NULL
     AND CASE WHEN jsonb_typeof(p_named) = 'array' AND jsonb_array_length(p_named) > 0
              THEN m.user_id::text IN (SELECT jsonb_array_elements_text(p_named))
              WHEN p_roles IS NOT NULL THEN lower(trim(m.role)) = ANY (p_roles)
              ELSE false END;
$$;

CREATE OR REPLACE FUNCTION public.get_ready_escalate_overdue(p_apply boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t record; v_pol jsonb; v_level int; v_l2_at timestamptz; v_to uuid[]; u uuid;
  n1 int := 0; n2 int := 0; v_notes int := 0; v_unassigned int := 0; v_orphaned int := 0; v_resolved int := 0;
  v_l1_named jsonb; v_l2_named jsonb; v_l2_roles text[]; v_no_recipient int := 0;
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

    -- Unassigned work is never silent. Recipients, first that exists: the
    -- rooftop's named first-notice people for the department, the department
    -- manager by role, the named second-notice people, the second-notice
    -- roles, then owner / GM / GSM. With nobody at all, audit_log records it.
    IF t.owner_user_id IS NULL THEN
      v_l1_named := v_pol #> ARRAY['escalation', 'level1_users', t.department];
      v_l2_named := v_pol #> '{escalation,level2_users}';
      v_l2_roles := ARRAY(SELECT jsonb_array_elements_text(coalesce(v_pol #> '{escalation,level2_roles}', '["general_manager","gsm"]'::jsonb)));
      v_to := public.get_ready_active_members(t.tenant_id, v_l1_named, NULL);
      IF v_to IS NULL THEN v_to := public.get_ready_active_members(t.tenant_id, NULL, public.get_ready_department_manager_roles(t.department)); END IF;
      IF v_to IS NULL THEN v_to := public.get_ready_active_members(t.tenant_id, v_l2_named, NULL); END IF;
      IF v_to IS NULL THEN v_to := public.get_ready_active_members(t.tenant_id, NULL, v_l2_roles); END IF;
      IF v_to IS NULL THEN v_to := public.get_ready_active_members(t.tenant_id, NULL, ARRAY['owner', 'general_manager', 'gsm']); END IF;
      IF p_apply AND v_to IS NULL THEN
        INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, details)
        SELECT 'get_ready_unassigned_no_recipient', 'get_ready_task', t.id::text, t.tenant_id::text,
               jsonb_build_object('vin', t.vin, 'department', t.department)
         WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'get_ready_unassigned_no_recipient' AND entity_id = t.id::text);
        IF FOUND THEN v_no_recipient := v_no_recipient + 1; END IF;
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
    'unassigned_notices', v_unassigned, 'unassigned_without_recipient', v_no_recipient, 'owners_unassigned', v_orphaned, 'auto_resolved', v_resolved, 'at', now());
END $$;

REVOKE ALL ON FUNCTION public.get_ready_active_members(uuid, jsonb, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_ready_escalate_overdue(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ready_escalate_overdue(boolean) TO service_role;

NOTIFY pgrst, 'reload schema';
