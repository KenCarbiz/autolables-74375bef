-- Proposed internal notification intent engine. Not a production migration.
-- No live send, email/SMS address, provider, scheduler or public route.
BEGIN;
CREATE TABLE IF NOT EXISTS public.autospy_notification_intent_candidate (
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 assignment_id uuid NOT NULL,
 recipient_id uuid NOT NULL,
 stage text NOT NULL CHECK(stage IN ('approval','assignment','implementation','verification')),
 kind text NOT NULL CHECK(kind IN ('approval_requested','assignment_required','implementation_assigned','verification_pending','stage_overdue','management_escalation')),
 episode_revision bigint NOT NULL CHECK(episode_revision>=1),
 channel text NOT NULL DEFAULT 'in_app' CHECK(channel='in_app'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,store_id,assignment_id,recipient_id,stage,kind,episode_revision),
 FOREIGN KEY(tenant_id,store_id,assignment_id) REFERENCES public.autospy_pricing_assignment_candidate(tenant_id,store_id,id),
 FOREIGN KEY(tenant_id,store_id,assignment_id,episode_revision) REFERENCES public.autospy_pricing_event_candidate(tenant_id,store_id,assignment_id,revision)
);
ALTER TABLE public.autospy_notification_intent_candidate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_notification_intent_candidate FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX IF NOT EXISTS autospy_notification_intent_recipient_candidate
 ON public.autospy_notification_intent_candidate(tenant_id,store_id,recipient_id,created_at);
CREATE OR REPLACE FUNCTION public.autospy_notification_intent_immutable_candidate()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'notification intents are immutable' USING ERRCODE='42501';
END $$;
DROP TRIGGER IF EXISTS notification_intent_no_edit ON public.autospy_notification_intent_candidate;
CREATE TRIGGER notification_intent_no_edit BEFORE UPDATE OR DELETE ON public.autospy_notification_intent_candidate
 FOR EACH ROW EXECUTE FUNCTION public.autospy_notification_intent_immutable_candidate();
DROP TRIGGER IF EXISTS notification_intent_no_truncate ON public.autospy_notification_intent_candidate;
CREATE TRIGGER notification_intent_no_truncate BEFORE TRUNCATE ON public.autospy_notification_intent_candidate
 FOR EACH STATEMENT EXECUTE FUNCTION public.autospy_notification_intent_immutable_candidate();

-- Desired current in-app intents for a single authoritative assignment scope.
-- No notification is inferred from a competitor feed or from employee claims.
-- The caller cannot supply a recipient, message body, stage or urgency.
-- The stage episode is anchored to the initiating ledger event. Reassignment
-- creates a new employee notice but cannot reset the management episode.
CREATE OR REPLACE FUNCTION public.autospy_notification_plan_candidate(
 p_tenant uuid,p_store uuid,p_assignment uuid,p_as_of timestamptz
) RETURNS TABLE(recipient_id uuid,stage text,kind text,episode_revision bigint)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE a public.autospy_pricing_assignment_candidate%ROWTYPE;
 d jsonb; v_stage text; v_state text; v_kind text; v_action text; v_episode bigint; owner_episode bigint;
BEGIN
 IF p_as_of IS NULL OR NOT isfinite(p_as_of) OR p_as_of>statement_timestamp() THEN RETURN; END IF;
 SELECT * INTO a FROM public.autospy_pricing_assignment_candidate
 WHERE tenant_id=p_tenant AND store_id=p_store AND id=p_assignment;
 IF NOT FOUND OR a.status IN ('rejected','cancelled') THEN RETURN; END IF;
 d:=public.autospy_deadline_status_candidate(p_tenant,p_store,p_assignment,p_as_of);
 IF d IS NULL THEN RETURN; END IF;
 v_state:=d->>'state';
 CASE a.status
 WHEN 'submitted' THEN v_stage:='approval';v_action:='approve';v_kind:='approval_requested';
  SELECT min(e.revision) INTO v_episode FROM public.autospy_pricing_event_candidate e
   WHERE e.tenant_id=p_tenant AND e.store_id=p_store AND e.assignment_id=p_assignment AND e.event_type='submit';
 WHEN 'approved' THEN v_stage:='assignment';v_action:='assign';v_kind:='assignment_required';
  SELECT min(e.revision) INTO v_episode FROM public.autospy_pricing_event_candidate e
   WHERE e.tenant_id=p_tenant AND e.store_id=p_store AND e.assignment_id=p_assignment AND e.event_type='approve';
 WHEN 'assigned' THEN v_stage:='implementation';v_action:='read_management';v_kind:=NULL;
  SELECT min(e.revision),max(e.revision) INTO v_episode,owner_episode FROM public.autospy_pricing_event_candidate e
   WHERE e.tenant_id=p_tenant AND e.store_id=p_store AND e.assignment_id=p_assignment AND e.event_type='assign';
 WHEN 'implementation_reported' THEN v_stage:='verification';v_action:='read_management';v_kind:='verification_pending';
  SELECT min(e.revision) INTO v_episode FROM public.autospy_pricing_event_candidate e
   WHERE e.tenant_id=p_tenant AND e.store_id=p_store AND e.assignment_id=p_assignment AND e.event_type='report_implementation';
 ELSE RETURN;
 END CASE;
 IF v_episode IS NULL OR v_episode>a.revision THEN RETURN; END IF;
 IF v_stage='implementation' AND owner_episode IS NOT NULL AND owner_episode<=a.revision AND a.assignee_id IS NOT NULL
  AND public.autospy_accountability_authorized_candidate(a.assignee_id,p_tenant,p_store,a.oem,'read_assigned')
  AND public.autospy_accountability_authorized_candidate(a.assignee_id,p_tenant,p_store,a.oem,'report_implementation')
 THEN RETURN QUERY SELECT a.assignee_id,v_stage,'implementation_assigned'::text,owner_episode;
 END IF;
 -- The current urgency supersedes the less urgent notice. Missing deadline
 -- policy permits an ordinary stage notice, but never a timed escalation.
 IF v_state='escalate' THEN v_kind:='management_escalation';
 ELSIF v_state='overdue' THEN v_kind:='stage_overdue';
 ELSIF v_state NOT IN ('on_track','due','configuration_required') THEN RETURN;
 END IF;
 IF v_kind IS NULL THEN RETURN; END IF;
 RETURN QUERY SELECT DISTINCT g.user_id,v_stage,v_kind,v_episode
 FROM public.autospy_accountability_grants g
 WHERE g.tenant_id=p_tenant AND g.store_id=p_store AND g.action='read_management'
 AND public.autospy_accountability_authorized_candidate(g.user_id,p_tenant,p_store,a.oem,'read_management')
 AND public.autospy_accountability_authorized_candidate(g.user_id,p_tenant,p_store,a.oem,v_action);
END $$;

-- Repeated scans and concurrent inserts are idempotent. Lock the assignment
-- against stage transitions. Before any future read/delivery, recheck the
-- desired plan, never trust the persisted recipient or old authorization.
CREATE OR REPLACE FUNCTION public.autospy_notification_enqueue_candidate(
 p_tenant uuid,p_store uuid,p_assignment uuid
) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n integer;
BEGIN
 PERFORM 1 FROM public.autospy_pricing_assignment_candidate a
 WHERE a.tenant_id=p_tenant AND a.store_id=p_store AND a.id=p_assignment FOR UPDATE;
 IF NOT FOUND THEN RETURN 0; END IF;
 INSERT INTO public.autospy_notification_intent_candidate(tenant_id,store_id,assignment_id,recipient_id,stage,kind,episode_revision)
 SELECT p_tenant,p_store,p_assignment,p.recipient_id,p.stage,p.kind,p.episode_revision
 FROM public.autospy_notification_plan_candidate(p_tenant,p_store,p_assignment,statement_timestamp()) p
 ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;
CREATE OR REPLACE FUNCTION public.autospy_notification_current_candidate(
 p_tenant uuid,p_store uuid,p_assignment uuid,p_recipient uuid
) RETURNS TABLE(stage text,kind text,episode_revision bigint,created_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT i.stage,i.kind,i.episode_revision,i.created_at
 FROM public.autospy_notification_intent_candidate i
 JOIN public.autospy_notification_plan_candidate(p_tenant,p_store,p_assignment,statement_timestamp()) p
 ON p.recipient_id=i.recipient_id AND p.stage=i.stage AND p.kind=i.kind AND p.episode_revision=i.episode_revision
 WHERE i.tenant_id=p_tenant AND i.store_id=p_store AND i.assignment_id=p_assignment AND i.recipient_id=p_recipient
 ORDER BY i.created_at,i.kind
$$;
REVOKE ALL ON FUNCTION public.autospy_notification_intent_immutable_candidate(),
 public.autospy_notification_plan_candidate(uuid,uuid,uuid,timestamptz),
 public.autospy_notification_enqueue_candidate(uuid,uuid,uuid),
 public.autospy_notification_current_candidate(uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.autospy_notification_intent_candidate FROM sandbox_exec';
 EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_notification_intent_immutable_candidate(),public.autospy_notification_plan_candidate(uuid,uuid,uuid,timestamptz),public.autospy_notification_enqueue_candidate(uuid,uuid,uuid),public.autospy_notification_current_candidate(uuid,uuid,uuid,uuid) FROM sandbox_exec';
 END IF;
END $$;
COMMIT;
