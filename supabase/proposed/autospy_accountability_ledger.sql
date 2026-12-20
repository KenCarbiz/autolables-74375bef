-- Proposed durable pricing accountability ledger. Disposable DB only.
-- No service-role execution, live routes, pricing writes or feed verification.
BEGIN;
CREATE TABLE IF NOT EXISTS public.autospy_pricing_assignment_candidate (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 store_id uuid NOT NULL REFERENCES public.dealer_stores(id),
 listing_id uuid NOT NULL,
 vin text NOT NULL CHECK(vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
 oem text NOT NULL CHECK(oem=upper(trim(oem)) AND length(oem) BETWEEN 2 AND 40),
 original_cents bigint NOT NULL CHECK(original_cents BETWEEN 1 AND 1000000000),
 recommended_cents bigint CHECK(recommended_cents BETWEEN 1 AND 1000000000),
 submitted_cents bigint NOT NULL CHECK(submitted_cents BETWEEN 1 AND 1000000000 AND submitted_cents<>original_cents),
 recommendation_ref text CHECK(length(recommendation_ref) BETWEEN 1 AND 200),
 status text NOT NULL CHECK(status IN ('submitted','approved','assigned','implementation_reported','rejected','cancelled')),
 revision bigint NOT NULL CHECK(revision>=1),
 submitted_by uuid NOT NULL,
 submitted_at timestamptz NOT NULL,
 approved_by uuid,
 approved_at timestamptz,
 assignee_id uuid,
 implementation_reported_by uuid,
 implementation_reported_at timestamptz,
 implementation_ref text,
 UNIQUE(tenant_id,store_id,id),
 CHECK((approved_at IS NULL)=(approved_by IS NULL)),
 CHECK(status NOT IN ('approved','assigned','implementation_reported') OR approved_at IS NOT NULL),
 CHECK(status NOT IN ('assigned','implementation_reported') OR assignee_id IS NOT NULL),
 CHECK(status<>'implementation_reported' OR (implementation_reported_at IS NOT NULL AND implementation_reported_by=assignee_id AND implementation_ref IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS autospy_pricing_assignment_candidate_one_open
 ON public.autospy_pricing_assignment_candidate(tenant_id,store_id,listing_id)
 WHERE status IN ('submitted','approved','assigned','implementation_reported');

CREATE TABLE IF NOT EXISTS public.autospy_pricing_event_candidate (
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 assignment_id uuid NOT NULL,
 revision bigint NOT NULL CHECK(revision>=1),
 command_id uuid NOT NULL UNIQUE,
 actor_id uuid NOT NULL,
 event_type text NOT NULL CHECK(event_type IN ('submit','approve','assign','reject','cancel','report_implementation')),
 event_at timestamptz NOT NULL,
 prior_status text,
 result_status text NOT NULL,
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 PRIMARY KEY(tenant_id,store_id,assignment_id,revision),
 FOREIGN KEY(tenant_id,store_id,assignment_id)
  REFERENCES public.autospy_pricing_assignment_candidate(tenant_id,store_id,id)
);
CREATE INDEX IF NOT EXISTS autospy_pricing_event_candidate_scope
 ON public.autospy_pricing_event_candidate(tenant_id,store_id,event_at);
ALTER TABLE public.autospy_pricing_assignment_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_pricing_event_candidate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_pricing_assignment_candidate,public.autospy_pricing_event_candidate FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.autospy_pricing_event_candidate_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'accountability events are append-only' USING ERRCODE='42501';
END $$;
DROP TRIGGER IF EXISTS autospy_pricing_event_candidate_no_edit ON public.autospy_pricing_event_candidate;
CREATE TRIGGER autospy_pricing_event_candidate_no_edit BEFORE UPDATE OR DELETE ON public.autospy_pricing_event_candidate
 FOR EACH ROW EXECUTE FUNCTION public.autospy_pricing_event_candidate_immutable();
DROP TRIGGER IF EXISTS autospy_pricing_event_candidate_no_truncate ON public.autospy_pricing_event_candidate;
CREATE TRIGGER autospy_pricing_event_candidate_no_truncate BEFORE TRUNCATE ON public.autospy_pricing_event_candidate
 FOR EACH STATEMENT EXECUTE FUNCTION public.autospy_pricing_event_candidate_immutable();

-- Existing own-listing source. Never infer scope from a tenant-only or stock
-- number match. The returned price is the current stored advertised-price
-- field, NOT independently verified provider evidence.
CREATE OR REPLACE FUNCTION public.autospy_pricing_listing_candidate(
 p_tenant uuid,p_store uuid,p_listing uuid,p_oem text
) RETURNS TABLE(vin text,price_cents bigint)
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT upper(trim(v.vin)),
 CASE WHEN v.price::numeric BETWEEN 0.01 AND 10000000
  AND v.price::numeric*100=trunc(v.price::numeric*100)
  THEN (v.price::numeric*100)::bigint ELSE NULL END
 FROM public.vehicle_listings v
 WHERE v.id=p_listing AND v.tenant_id=p_tenant
 AND coalesce(v.owning_store_id::text,v.store_id::text)=p_store::text
 AND v.archived_at IS NULL AND lower(trim(v.condition))='new'
 AND lower(trim(coalesce(v.status,''))) NOT IN ('sold','archived','removed','deleted','retired','delivered','')
 AND upper(trim(v.vin)) ~ '^[A-HJ-NPR-Z0-9]{17}$'
 AND upper(trim(coalesce(nullif(v.mc_raw::jsonb#>>'{build,make}',''),split_part(trim(v.ymm),' ',2))))=p_oem
 FOR UPDATE OF v
$$;

-- All mutation functions are owner-only prototypes; no caller-facing RPC.
-- Command id is globally unique; exact retries return the original receipt.
CREATE OR REPLACE FUNCTION public.autospy_pricing_submit_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_assignment uuid,p_command uuid,
 p_listing uuid,p_original bigint,p_recommended bigint,p_submitted bigint,p_recommendation_ref text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE a public.autospy_pricing_assignment_candidate%ROWTYPE;
 e public.autospy_pricing_event_candidate%ROWTYPE; l record;
 request_data jsonb; stamp timestamptz;
BEGIN
 IF NOT public.autospy_accountability_authorized_candidate(p_user,p_tenant,p_store,p_oem,'submit') THEN
  RAISE EXCEPTION 'accountability denied' USING ERRCODE='42501'; END IF;
 IF p_assignment IS NULL OR p_command IS NULL OR p_listing IS NULL OR p_original IS NULL OR p_submitted IS NULL
  OR p_original NOT BETWEEN 1 AND 1000000000 OR p_submitted NOT BETWEEN 1 AND 1000000000
  OR p_submitted=p_original OR (p_recommended IS NOT NULL AND p_recommended NOT BETWEEN 1 AND 1000000000)
  OR (p_recommendation_ref IS NOT NULL AND (length(trim(p_recommendation_ref)) NOT BETWEEN 1 AND 200))
 THEN RAISE EXCEPTION 'invalid submission' USING ERRCODE='22023'; END IF;
 request_data:=jsonb_build_object('oem',p_oem,'listing',p_listing,'original',p_original,
  'recommended',p_recommended,'submitted',p_submitted,'recommendation_ref',p_recommendation_ref);
 SELECT * INTO e FROM public.autospy_pricing_event_candidate WHERE command_id=p_command;
 IF FOUND THEN
  IF e.tenant_id=p_tenant AND e.store_id=p_store AND e.assignment_id=p_assignment AND e.actor_id=p_user
   AND e.event_type='submit' AND e.request=request_data THEN RETURN e.snapshot; END IF;
  RAISE EXCEPTION 'command conflict' USING ERRCODE='22023';
 END IF;
 SELECT * INTO l FROM public.autospy_pricing_listing_candidate(p_tenant,p_store,p_listing,p_oem);
 IF NOT FOUND OR l.price_cents IS DISTINCT FROM p_original THEN
  RAISE EXCEPTION 'listing or baseline unavailable' USING ERRCODE='22023'; END IF;
 IF NOT public.autospy_accountability_authorized_candidate(p_user,p_tenant,p_store,p_oem,'submit') THEN
  RAISE EXCEPTION 'accountability denied' USING ERRCODE='42501'; END IF;
 stamp:=clock_timestamp();
 INSERT INTO public.autospy_pricing_assignment_candidate(
 id,tenant_id,store_id,listing_id,vin,oem,original_cents,recommended_cents,submitted_cents,
 recommendation_ref,status,revision,submitted_by,submitted_at)
 VALUES(p_assignment,p_tenant,p_store,p_listing,l.vin,p_oem,p_original,p_recommended,p_submitted,
 p_recommendation_ref,'submitted',1,p_user,stamp) RETURNING * INTO a;
 INSERT INTO public.autospy_pricing_event_candidate VALUES
 (p_tenant,p_store,a.id,a.revision,p_command,p_user,'submit',stamp,NULL,a.status,request_data,to_jsonb(a));
 RETURN to_jsonb(a);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_pricing_transition_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_assignment uuid,p_command uuid,
 p_expected bigint,p_action text,p_confirmed_cents bigint,p_assignee uuid,p_reason text,p_implementation_ref text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE a public.autospy_pricing_assignment_candidate%ROWTYPE;
 e public.autospy_pricing_event_candidate%ROWTYPE; l record;
 request_data jsonb; stamp timestamptz; prior text;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('approve','assign','reject','cancel','report_implementation')
  OR NOT public.autospy_accountability_authorized_candidate(p_user,p_tenant,p_store,p_oem,p_action)
 THEN RAISE EXCEPTION 'accountability denied' USING ERRCODE='42501'; END IF;
 IF p_assignment IS NULL OR p_command IS NULL OR p_expected IS NULL OR p_expected<1
  OR (p_reason IS NOT NULL AND length(trim(p_reason)) NOT BETWEEN 1 AND 1000)
  OR (p_implementation_ref IS NOT NULL AND length(trim(p_implementation_ref)) NOT BETWEEN 1 AND 200)
  OR (p_confirmed_cents IS NOT NULL AND p_action<>'approve')
  OR (p_assignee IS NOT NULL AND p_action<>'assign')
  OR (p_implementation_ref IS NOT NULL AND p_action<>'report_implementation')
 THEN RAISE EXCEPTION 'invalid command' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM public.autospy_pricing_assignment_candidate
 WHERE id=p_assignment AND tenant_id=p_tenant AND store_id=p_store AND oem=p_oem FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'assignment unavailable' USING ERRCODE='42501'; END IF;
 IF NOT public.autospy_accountability_authorized_candidate(p_user,p_tenant,p_store,p_oem,p_action) THEN
  RAISE EXCEPTION 'accountability denied' USING ERRCODE='42501'; END IF;
 request_data:=jsonb_build_object('oem',p_oem,'expected',p_expected,'confirmed_cents',p_confirmed_cents,
  'assignee',p_assignee,'reason',p_reason,'implementation_ref',p_implementation_ref);
 SELECT * INTO e FROM public.autospy_pricing_event_candidate WHERE command_id=p_command;
 IF FOUND THEN
  IF e.tenant_id=p_tenant AND e.store_id=p_store AND e.assignment_id=p_assignment AND e.actor_id=p_user
   AND e.event_type=p_action AND e.request=request_data THEN RETURN e.snapshot; END IF;
  RAISE EXCEPTION 'command conflict' USING ERRCODE='22023';
 END IF;
 IF a.revision<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='22023'; END IF;
 prior:=a.status;
 IF p_action IN ('approve','assign','report_implementation') THEN
  SELECT * INTO l FROM public.autospy_pricing_listing_candidate(p_tenant,p_store,a.listing_id,p_oem);
  IF NOT FOUND OR l.vin IS DISTINCT FROM a.vin OR l.price_cents IS NULL
   OR (p_action='approve' AND l.price_cents IS DISTINCT FROM a.original_cents)
  THEN RAISE EXCEPTION 'listing or baseline unavailable' USING ERRCODE='22023'; END IF;
 END IF;
 stamp:=clock_timestamp();
 CASE p_action
 WHEN 'approve' THEN
  IF a.status<>'submitted' OR p_confirmed_cents IS DISTINCT FROM a.submitted_cents
   THEN RAISE EXCEPTION 'exact approval required' USING ERRCODE='22023'; END IF;
  a.status:='approved'; a.approved_at:=stamp; a.approved_by:=p_user;
 WHEN 'assign' THEN
  IF a.status NOT IN ('approved','assigned') OR p_assignee IS NULL OR p_assignee IS NOT DISTINCT FROM a.assignee_id
   OR NOT public.autospy_accountability_authorized_candidate(p_assignee,p_tenant,p_store,p_oem,'report_implementation')
   THEN RAISE EXCEPTION 'invalid assignee or state' USING ERRCODE='22023'; END IF;
  a.status:='assigned'; a.assignee_id:=p_assignee;
 WHEN 'report_implementation' THEN
  IF a.status<>'assigned' OR a.assignee_id IS DISTINCT FROM p_user OR p_implementation_ref IS NULL
   THEN RAISE EXCEPTION 'assigned implementer and reference required' USING ERRCODE='42501'; END IF;
  a.status:='implementation_reported'; a.implementation_reported_at:=stamp;
  a.implementation_reported_by:=p_user; a.implementation_ref:=p_implementation_ref;
 WHEN 'reject' THEN
  IF a.status<>'submitted' OR p_reason IS NULL THEN RAISE EXCEPTION 'invalid rejection' USING ERRCODE='22023'; END IF;
  a.status:='rejected';
 WHEN 'cancel' THEN
  IF a.status NOT IN ('submitted','approved','assigned') OR p_reason IS NULL
   THEN RAISE EXCEPTION 'invalid cancellation' USING ERRCODE='22023'; END IF;
  a.status:='cancelled';
 ELSE RAISE EXCEPTION 'unsupported command' USING ERRCODE='22023';
 END CASE;
 a.revision:=a.revision+1;
 UPDATE public.autospy_pricing_assignment_candidate SET status=a.status,revision=a.revision,
  approved_by=a.approved_by,approved_at=a.approved_at,assignee_id=a.assignee_id,
  implementation_reported_by=a.implementation_reported_by,implementation_reported_at=a.implementation_reported_at,
  implementation_ref=a.implementation_ref WHERE id=a.id;
 INSERT INTO public.autospy_pricing_event_candidate VALUES
  (p_tenant,p_store,a.id,a.revision,p_command,p_user,p_action,stamp,prior,a.status,request_data,to_jsonb(a));
 RETURN to_jsonb(a);
END $$;

REVOKE ALL ON FUNCTION public.autospy_pricing_event_candidate_immutable(),
 public.autospy_pricing_listing_candidate(uuid,uuid,uuid,text),
 public.autospy_pricing_submit_candidate(uuid,uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,bigint,text),
 public.autospy_pricing_transition_candidate(uuid,uuid,uuid,text,uuid,uuid,bigint,text,bigint,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON public.autospy_pricing_assignment_candidate,public.autospy_pricing_event_candidate FROM sandbox_exec';
  EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_pricing_event_candidate_immutable(),public.autospy_pricing_listing_candidate(uuid,uuid,uuid,text),public.autospy_pricing_submit_candidate(uuid,uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,bigint,text),public.autospy_pricing_transition_candidate(uuid,uuid,uuid,text,uuid,uuid,bigint,text,bigint,uuid,text,text) FROM sandbox_exec';
 END IF;
END $$;
COMMIT;
