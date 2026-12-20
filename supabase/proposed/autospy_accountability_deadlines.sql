-- Proposed deadline and escalation foundation. Not a production migration.
-- No live worker, employee configuration endpoint, scheduler or notifications.
BEGIN;
CREATE TABLE IF NOT EXISTS public.autospy_deadline_policy_candidate (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 store_id uuid NOT NULL REFERENCES public.dealer_stores(id),
 version bigint NOT NULL CHECK(version>=1),
 approval_minutes integer NOT NULL CHECK(approval_minutes BETWEEN 15 AND 10080),
 assignment_minutes integer NOT NULL CHECK(assignment_minutes BETWEEN 15 AND 10080),
 implementation_minutes integer NOT NULL CHECK(implementation_minutes BETWEEN 15 AND 10080),
 verification_minutes integer NOT NULL CHECK(verification_minutes BETWEEN 15 AND 10080),
 escalation_minutes integer NOT NULL CHECK(escalation_minutes BETWEEN 15 AND 10080),
 configured_by uuid NOT NULL,
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,store_id,version)
);
CREATE TABLE IF NOT EXISTS public.autospy_deadline_head_candidate (
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 version bigint NOT NULL,
 PRIMARY KEY(tenant_id,store_id),
 FOREIGN KEY(tenant_id,store_id,version) REFERENCES public.autospy_deadline_policy_candidate(tenant_id,store_id,version)
);
CREATE TABLE IF NOT EXISTS public.autospy_assignment_deadline_pin_candidate (
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 assignment_id uuid NOT NULL,
 policy_version bigint NOT NULL,
 PRIMARY KEY(tenant_id,store_id,assignment_id),
 FOREIGN KEY(tenant_id,store_id,assignment_id) REFERENCES public.autospy_pricing_assignment_candidate(tenant_id,store_id,id),
 FOREIGN KEY(tenant_id,store_id,policy_version) REFERENCES public.autospy_deadline_policy_candidate(tenant_id,store_id,version)
);
ALTER TABLE public.autospy_deadline_policy_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_deadline_head_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_assignment_deadline_pin_candidate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_deadline_policy_candidate,public.autospy_deadline_head_candidate,public.autospy_assignment_deadline_pin_candidate FROM PUBLIC,anon,authenticated,service_role;

-- Owner-only configuration prototype. No inferred employee permissions.
-- Serialize first publication as well as subsequent revisions on store row.
CREATE OR REPLACE FUNCTION public.autospy_deadline_publish_candidate(
 p_tenant uuid,p_store uuid,p_expected bigint,p_configured_by uuid,
 p_approval integer,p_assignment integer,p_implementation integer,p_verification integer,p_escalation integer,p_reason text
) RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v bigint;
BEGIN
 IF p_expected IS NULL OR p_expected<0 OR p_configured_by IS NULL OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 1 AND 1000
 THEN RAISE EXCEPTION 'invalid policy command' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.dealer_stores WHERE id=p_store AND tenant_id=p_tenant AND status='active' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'store unavailable' USING ERRCODE='42501'; END IF;
 SELECT version INTO v FROM public.autospy_deadline_head_candidate WHERE tenant_id=p_tenant AND store_id=p_store;
 IF coalesce(v,0)<>p_expected THEN RAISE EXCEPTION 'stale policy revision' USING ERRCODE='22023'; END IF;
 v:=p_expected+1;
 INSERT INTO public.autospy_deadline_policy_candidate(tenant_id,store_id,version,approval_minutes,assignment_minutes,
 implementation_minutes,verification_minutes,escalation_minutes,configured_by,reason)
 VALUES(p_tenant,p_store,v,p_approval,p_assignment,p_implementation,p_verification,p_escalation,p_configured_by,p_reason);
 INSERT INTO public.autospy_deadline_head_candidate VALUES(p_tenant,p_store,v)
 ON CONFLICT(tenant_id,store_id) DO UPDATE SET version=EXCLUDED.version;
 RETURN v;
END $$;

-- Pin only the policy current at creation; missing configuration is explicit.
-- No automatic retroactive policy assignment.
CREATE OR REPLACE FUNCTION public.autospy_deadline_pin_candidate()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO public.autospy_assignment_deadline_pin_candidate(tenant_id,store_id,assignment_id,policy_version)
 SELECT NEW.tenant_id,NEW.store_id,NEW.id,h.version FROM public.autospy_deadline_head_candidate h
 WHERE h.tenant_id=NEW.tenant_id AND h.store_id=NEW.store_id;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS autospy_deadline_pin_candidate ON public.autospy_pricing_assignment_candidate;
CREATE TRIGGER autospy_deadline_pin_candidate AFTER INSERT ON public.autospy_pricing_assignment_candidate
 FOR EACH ROW EXECUTE FUNCTION public.autospy_deadline_pin_candidate();

CREATE OR REPLACE FUNCTION public.autospy_deadline_immutable_candidate()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'deadline policy revisions and assignment pins are immutable' USING ERRCODE='42501';
END $$;
DO $$ DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['autospy_deadline_policy_candidate','autospy_assignment_deadline_pin_candidate'] LOOP
 EXECUTE format('DROP TRIGGER IF EXISTS deadline_no_edit ON public.%I',t);
 EXECUTE format('CREATE TRIGGER deadline_no_edit BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.autospy_deadline_immutable_candidate()',t);
 EXECUTE format('DROP TRIGGER IF EXISTS deadline_no_truncate ON public.%I',t);
 EXECUTE format('CREATE TRIGGER deadline_no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.autospy_deadline_immutable_candidate()',t);
 END LOOP;
END $$;

-- Read only the current assignment scope. This is a present-state projection,
-- not a historical replay. Future/as-of-before-current-event queries deny.
-- Deadline equality is due; only a strictly later instant is overdue.
-- The first assignment event anchors the rooftop implementation clock;
-- reassignment does not reset the rooftop clock. A separate current-owner
-- clock is informational and never changes the escalation deadline.
CREATE OR REPLACE FUNCTION public.autospy_deadline_status_candidate(
 p_tenant uuid,p_store uuid,p_assignment uuid,p_as_of timestamptz
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE a public.autospy_pricing_assignment_candidate%ROWTYPE;
 p public.autospy_deadline_policy_candidate%ROWTYPE;
 stage text; responsibility text; started timestamptz; owner_started timestamptz;
 duration integer; due_at timestamptz; escalates_at timestamptz; last_at timestamptz; state text;
BEGIN
 IF p_as_of IS NULL OR NOT isfinite(p_as_of) OR p_as_of>statement_timestamp() THEN RETURN NULL; END IF;
 SELECT * INTO a FROM public.autospy_pricing_assignment_candidate
 WHERE tenant_id=p_tenant AND store_id=p_store AND id=p_assignment;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT event_at INTO last_at FROM public.autospy_pricing_event_candidate
 WHERE tenant_id=p_tenant AND store_id=p_store AND assignment_id=p_assignment AND revision=a.revision;
 IF NOT FOUND OR p_as_of<last_at THEN RETURN NULL; END IF;
 IF a.status IN ('rejected','cancelled','verified') THEN
  RETURN jsonb_build_object('assignment_id',a.id,'state','closed','stage',NULL);
 END IF;
 SELECT v.* INTO p FROM public.autospy_assignment_deadline_pin_candidate pin
 JOIN public.autospy_deadline_policy_candidate v ON v.tenant_id=pin.tenant_id AND v.store_id=pin.store_id AND v.version=pin.policy_version
 WHERE pin.tenant_id=p_tenant AND pin.store_id=p_store AND pin.assignment_id=p_assignment;
 IF NOT FOUND THEN
  RETURN jsonb_build_object('assignment_id',a.id,'state','configuration_required','stage',NULL);
 END IF;
 CASE a.status
 WHEN 'submitted' THEN stage:='approval'; responsibility:='management'; started:=a.submitted_at; duration:=p.approval_minutes;
 WHEN 'approved' THEN stage:='assignment'; responsibility:='management'; started:=a.approved_at; duration:=p.assignment_minutes;
 WHEN 'assigned' THEN
  stage:='implementation'; responsibility:='implementation_owner'; duration:=p.implementation_minutes;
  SELECT min(event_at),max(event_at) INTO started,owner_started FROM public.autospy_pricing_event_candidate
  WHERE tenant_id=p_tenant AND store_id=p_store AND assignment_id=p_assignment AND event_type='assign';
 WHEN 'implementation_reported' THEN stage:='verification'; responsibility:='feed_reconciliation'; started:=a.implementation_reported_at; duration:=p.verification_minutes;
 ELSE RETURN NULL;
 END CASE;
 IF started IS NULL OR started>p_as_of THEN RETURN NULL; END IF;
 due_at:=started+make_interval(mins=>duration);
 escalates_at:=due_at+make_interval(mins=>p.escalation_minutes);
 state:=CASE WHEN p_as_of>=escalates_at THEN 'escalate' WHEN p_as_of>due_at THEN 'overdue' WHEN p_as_of=due_at THEN 'due' ELSE 'on_track' END;
 RETURN jsonb_build_object('assignment_id',a.id,'policy_version',p.version,'stage',stage,'responsibility',responsibility,
 'state',state,'started_at',started,'due_at',due_at,'escalates_at',escalates_at,
 'implementation_owner_id',CASE WHEN stage='implementation' THEN a.assignee_id ELSE NULL END,
 'current_owner_started_at',owner_started,'as_of',p_as_of);
END $$;
REVOKE ALL ON FUNCTION public.autospy_deadline_publish_candidate(uuid,uuid,bigint,uuid,integer,integer,integer,integer,integer,text),
 public.autospy_deadline_pin_candidate(),public.autospy_deadline_immutable_candidate(),
 public.autospy_deadline_status_candidate(uuid,uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.autospy_deadline_policy_candidate,public.autospy_deadline_head_candidate,public.autospy_assignment_deadline_pin_candidate FROM sandbox_exec';
 EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_deadline_publish_candidate(uuid,uuid,bigint,uuid,integer,integer,integer,integer,integer,text),public.autospy_deadline_pin_candidate(),public.autospy_deadline_immutable_candidate(),public.autospy_deadline_status_candidate(uuid,uuid,uuid,timestamptz) FROM sandbox_exec';
 END IF;
END $$;
COMMIT;
