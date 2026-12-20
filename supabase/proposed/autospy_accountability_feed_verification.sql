-- Proposed independently admitted own-inventory feed reconciliation.
-- Owner-only scratch candidate. No live provider admission or application RPC.
BEGIN;
ALTER TABLE public.autospy_pricing_assignment_candidate ADD COLUMN IF NOT EXISTS verified_at timestamptz;
ALTER TABLE public.autospy_pricing_assignment_candidate ADD COLUMN IF NOT EXISTS verification_observation_id uuid;
ALTER TABLE public.autospy_pricing_assignment_candidate DROP CONSTRAINT IF EXISTS autospy_pricing_assignment_candidate_status_check;
ALTER TABLE public.autospy_pricing_assignment_candidate ADD CONSTRAINT autospy_pricing_assignment_candidate_status_check
 CHECK(status IN ('submitted','approved','assigned','implementation_reported','rejected','cancelled','verified'));
ALTER TABLE public.autospy_pricing_assignment_candidate DROP CONSTRAINT IF EXISTS autospy_verified_evidence_candidate_check;
ALTER TABLE public.autospy_pricing_assignment_candidate ADD CONSTRAINT autospy_verified_evidence_candidate_check CHECK(
 (status='verified' AND verified_at IS NOT NULL AND verification_observation_id IS NOT NULL
  AND implementation_reported_at IS NOT NULL AND verified_at>=implementation_reported_at
  AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND assignee_id IS NOT NULL
  AND implementation_reported_by IS NOT NULL AND implementation_reported_by=assignee_id AND implementation_ref IS NOT NULL)
 OR (status<>'verified' AND verified_at IS NULL AND verification_observation_id IS NULL));
ALTER TABLE public.autospy_pricing_event_candidate ALTER COLUMN actor_id DROP NOT NULL;
ALTER TABLE public.autospy_pricing_event_candidate DROP CONSTRAINT IF EXISTS autospy_pricing_event_candidate_event_type_check;
ALTER TABLE public.autospy_pricing_event_candidate ADD CONSTRAINT autospy_pricing_event_candidate_event_type_check
 CHECK(event_type IN ('submit','approve','assign','reject','cancel','report_implementation','feed_match','feed_mismatch'));
ALTER TABLE public.autospy_pricing_event_candidate DROP CONSTRAINT IF EXISTS autospy_pricing_event_actor_candidate_check;
ALTER TABLE public.autospy_pricing_event_candidate ADD CONSTRAINT autospy_pricing_event_actor_candidate_check CHECK(
 (event_type IN ('feed_match','feed_mismatch') AND actor_id IS NULL)
 OR (event_type NOT IN ('feed_match','feed_mismatch') AND actor_id IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS autospy_feed_observation_event_once_candidate
 ON public.autospy_pricing_event_candidate((request->>'feed_observation_id'))
 WHERE event_type IN ('feed_match','feed_mismatch');

-- Source versions are separately admitted by trusted operators. A source must
-- be an independently collected OWN inventory feed, not a price worksheet,
-- an employee report, a competitor feed, or a mutable inventory cache.
CREATE TABLE IF NOT EXISTS public.autospy_own_feed_source_candidate (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 store_id uuid NOT NULL REFERENCES public.dealer_stores(id),
 source_version bigint NOT NULL CHECK(source_version>=1),
 provider text NOT NULL CHECK(provider='marketcheck_syndication'),
 scope_ref text NOT NULL CHECK(length(trim(scope_ref)) BETWEEN 1 AND 300),
 enabled boolean NOT NULL DEFAULT false,
 valid_until timestamptz NOT NULL CHECK(isfinite(valid_until)),
 max_age_seconds integer NOT NULL CHECK(max_age_seconds BETWEEN 60 AND 86400),
 retention_seconds integer NOT NULL CHECK(retention_seconds BETWEEN 60 AND 31536000 AND retention_seconds>=max_age_seconds),
 PRIMARY KEY(tenant_id,store_id,source_version)
);
CREATE UNIQUE INDEX IF NOT EXISTS autospy_own_feed_one_enabled_candidate
 ON public.autospy_own_feed_source_candidate(tenant_id,store_id) WHERE enabled;
-- An independently verified provider scope cannot authorize two rooftops.
CREATE UNIQUE INDEX IF NOT EXISTS autospy_own_feed_unique_enabled_scope_candidate
 ON public.autospy_own_feed_source_candidate(provider,scope_ref) WHERE enabled;
CREATE TABLE IF NOT EXISTS public.autospy_own_feed_listing_pin_candidate (
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 source_version bigint NOT NULL,
 listing_id uuid NOT NULL,
 vin text NOT NULL CHECK(vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
 provider_listing_ref text NOT NULL CHECK(length(trim(provider_listing_ref)) BETWEEN 1 AND 300),
 PRIMARY KEY(tenant_id,store_id,source_version,listing_id),
 UNIQUE(tenant_id,store_id,source_version,provider_listing_ref),
 FOREIGN KEY(tenant_id,store_id,source_version) REFERENCES public.autospy_own_feed_source_candidate(tenant_id,store_id,source_version)
);
CREATE TABLE IF NOT EXISTS public.autospy_own_feed_run_candidate (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 source_version bigint NOT NULL,
 run_sequence bigint NOT NULL CHECK(run_sequence>=1),
 scope_ref text NOT NULL,
 status text NOT NULL CHECK(status IN ('running','failed','partial','complete')),
 started_at timestamptz NOT NULL CHECK(isfinite(started_at)),
 completed_at timestamptz,
 receipt_sha256 text CHECK(receipt_sha256 ~ '^[a-f0-9]{64}$'),
 CHECK(completed_at IS NULL OR (isfinite(completed_at) AND completed_at>=started_at)),
 CHECK(status<>'complete' OR (completed_at IS NOT NULL AND receipt_sha256 IS NOT NULL)),
 UNIQUE(tenant_id,store_id,source_version,run_sequence),
 UNIQUE(id,tenant_id,store_id,source_version),
 FOREIGN KEY(tenant_id,store_id,source_version) REFERENCES public.autospy_own_feed_source_candidate(tenant_id,store_id,source_version)
);
CREATE TABLE IF NOT EXISTS public.autospy_own_feed_observation_candidate (
 id uuid PRIMARY KEY,
 run_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 source_version bigint NOT NULL,
 listing_id uuid NOT NULL,
 vin text NOT NULL CHECK(vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
 provider_listing_ref text NOT NULL,
 price_basis text NOT NULL CHECK(price_basis IN ('advertised','unknown','conditional')),
 currency text NOT NULL,
 observed_cents bigint CHECK(observed_cents BETWEEN 1 AND 1000000000),
 source_observed_at timestamptz CHECK(isfinite(source_observed_at)),
 captured_at timestamptz NOT NULL CHECK(isfinite(captured_at)),
 expires_at timestamptz NOT NULL CHECK(isfinite(expires_at) AND expires_at>captured_at),
 observation_sha256 text NOT NULL CHECK(observation_sha256 ~ '^[a-f0-9]{64}$'),
 CHECK(source_observed_at IS NULL OR source_observed_at<=captured_at),
 UNIQUE(run_id,listing_id),
 UNIQUE(run_id,provider_listing_ref),
 FOREIGN KEY(run_id,tenant_id,store_id,source_version) REFERENCES public.autospy_own_feed_run_candidate(id,tenant_id,store_id,source_version)
);
CREATE OR REPLACE FUNCTION public.autospy_own_feed_observation_guard_candidate()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' AND OLD.expires_at<=clock_timestamp() THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'feed evidence immutable until retention expiry' USING ERRCODE='42501';
END $$;
DROP TRIGGER IF EXISTS own_feed_observation_no_edit ON public.autospy_own_feed_observation_candidate;
CREATE TRIGGER own_feed_observation_no_edit BEFORE UPDATE OR DELETE ON public.autospy_own_feed_observation_candidate
 FOR EACH ROW EXECUTE FUNCTION public.autospy_own_feed_observation_guard_candidate();
DROP TRIGGER IF EXISTS own_feed_observation_no_truncate ON public.autospy_own_feed_observation_candidate;
CREATE TRIGGER own_feed_observation_no_truncate BEFORE TRUNCATE ON public.autospy_own_feed_observation_candidate
 FOR EACH STATEMENT EXECUTE FUNCTION public.autospy_own_feed_observation_guard_candidate();
ALTER TABLE public.autospy_own_feed_source_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_own_feed_listing_pin_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_own_feed_run_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_own_feed_observation_candidate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_own_feed_source_candidate,public.autospy_own_feed_listing_pin_candidate,
 public.autospy_own_feed_run_candidate,public.autospy_own_feed_observation_candidate FROM PUBLIC,anon,authenticated,service_role;

-- Only the independently admitted current run is eligible. A newer failed,
-- partial or running run blocks fallback to an older matching observation.
-- No caller-provided price, VIN, timestamp or recipient can decide the result.
CREATE OR REPLACE FUNCTION public.autospy_feed_reconcile_candidate(
 p_tenant uuid,p_store uuid,p_assignment uuid,p_expected bigint
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE a public.autospy_pricing_assignment_candidate%ROWTYPE;
 s public.autospy_own_feed_source_candidate%ROWTYPE;
 pin public.autospy_own_feed_listing_pin_candidate%ROWTYPE;
 r public.autospy_own_feed_run_candidate%ROWTYPE;
 o public.autospy_own_feed_observation_candidate%ROWTYPE;
 l record; stamp timestamptz; outcome text; prior_revision bigint;
BEGIN
 SELECT * INTO a FROM public.autospy_pricing_assignment_candidate
 WHERE tenant_id=p_tenant AND store_id=p_store AND id=p_assignment FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF a.status='verified' THEN RETURN jsonb_build_object('state','verified','revision',a.revision); END IF;
 IF a.status<>'implementation_reported' THEN RETURN jsonb_build_object('state','not_eligible'); END IF;
 IF p_expected IS DISTINCT FROM a.revision THEN RAISE EXCEPTION 'stale reconciliation revision' USING ERRCODE='22023'; END IF;
 stamp:=clock_timestamp();
 IF NOT EXISTS(SELECT 1 FROM public.dealer_stores WHERE id=p_store AND tenant_id=p_tenant AND status='active')
 OR NOT EXISTS(SELECT 1 FROM public.autospy_release_controls WHERE scope='global' AND enabled)
 OR EXISTS(SELECT 1 FROM public.autospy_release_controls WHERE scope='tenant:'||p_tenant::text AND NOT enabled)
 OR NOT EXISTS(SELECT 1 FROM public.autospy_entitlements WHERE tenant_id=p_tenant AND rooftop_id=p_store::text
  AND oem=a.oem AND paid_through>stamp AND (status='active' OR (status='canceled' AND cancel_at_period_end)))
 THEN RETURN jsonb_build_object('state','unavailable','reason','authority_unavailable'); END IF;
 SELECT * INTO s FROM public.autospy_own_feed_source_candidate
 WHERE tenant_id=p_tenant AND store_id=p_store AND enabled AND valid_until>stamp FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','unavailable','reason','source_unavailable'); END IF;
 SELECT * INTO pin FROM public.autospy_own_feed_listing_pin_candidate
 WHERE tenant_id=p_tenant AND store_id=p_store AND source_version=s.source_version
 AND listing_id=a.listing_id AND vin=a.vin FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','unavailable','reason','listing_mapping_unavailable'); END IF;
 SELECT * INTO l FROM public.autospy_pricing_listing_candidate(p_tenant,p_store,a.listing_id,a.oem);
 IF NOT FOUND OR l.vin IS DISTINCT FROM a.vin THEN
  RETURN jsonb_build_object('state','unavailable','reason','listing_unavailable'); END IF;
 SELECT * INTO r FROM public.autospy_own_feed_run_candidate
 WHERE tenant_id=p_tenant AND store_id=p_store AND source_version=s.source_version
 ORDER BY run_sequence DESC LIMIT 1 FOR SHARE;
 IF NOT FOUND OR r.status<>'complete' OR r.scope_ref<>s.scope_ref
 OR r.started_at<=a.implementation_reported_at OR r.completed_at>stamp
 OR r.completed_at<stamp-make_interval(secs=>s.max_age_seconds)
 THEN RETURN jsonb_build_object('state','unavailable','reason','current_run_unavailable'); END IF;
 SELECT * INTO o FROM public.autospy_own_feed_observation_candidate
 WHERE run_id=r.id AND tenant_id=p_tenant AND store_id=p_store AND source_version=s.source_version
 AND listing_id=a.listing_id AND vin=a.vin AND provider_listing_ref=pin.provider_listing_ref FOR SHARE;
 IF NOT FOUND OR o.source_observed_at IS NULL OR o.source_observed_at<=a.implementation_reported_at
 OR o.source_observed_at<stamp-make_interval(secs=>s.max_age_seconds)
 OR o.captured_at<r.started_at OR o.captured_at>r.completed_at
 OR o.expires_at<=stamp OR o.expires_at>o.captured_at+make_interval(secs=>s.retention_seconds)
 OR o.price_basis<>'advertised' OR o.currency<>'USD' OR o.observed_cents IS NULL
 THEN RETURN jsonb_build_object('state','unavailable','reason','observation_unavailable'); END IF;
 -- Keep chronological decisions. A more recent collection cannot make an old
 -- or equal source timestamp fresh again. An exact receipt replay is inert.
 SELECT e.revision INTO prior_revision FROM public.autospy_pricing_event_candidate e
 WHERE e.tenant_id=p_tenant AND e.store_id=p_store AND e.assignment_id=a.id
 AND e.event_type IN ('feed_match','feed_mismatch') AND e.request->>'feed_observation_id'=o.id::text;
 IF FOUND THEN RETURN jsonb_build_object('state','already_reconciled','revision',a.revision); END IF;
 IF EXISTS(SELECT 1 FROM public.autospy_pricing_event_candidate e
 WHERE e.tenant_id=p_tenant AND e.store_id=p_store AND e.assignment_id=a.id
 AND e.event_type IN ('feed_match','feed_mismatch')
 AND (e.request->>'source_observed_at')::timestamptz>=o.source_observed_at)
 THEN RETURN jsonb_build_object('state','unavailable','reason','out_of_order_observation'); END IF;
 outcome:=CASE WHEN o.observed_cents=a.submitted_cents THEN 'feed_match' ELSE 'feed_mismatch' END;
 a.revision:=a.revision+1;
 IF outcome='feed_match' THEN
  a.status:='verified'; a.verified_at:=stamp; a.verification_observation_id:=o.id;
 END IF;
 UPDATE public.autospy_pricing_assignment_candidate SET status=a.status,revision=a.revision,
 verified_at=a.verified_at,verification_observation_id=a.verification_observation_id WHERE id=a.id;
 -- Durable decision contains a receipt ID, source timestamp and derived outcome,
 -- never the provider's raw payload or observed monetary value. Evidence price
 -- retention is separate; do not copy it into the permanent event stream.
 INSERT INTO public.autospy_pricing_event_candidate VALUES(p_tenant,p_store,a.id,a.revision,gen_random_uuid(),NULL,
 outcome,stamp,'implementation_reported',a.status,
 jsonb_build_object('feed_observation_id',o.id,'source_observed_at',o.source_observed_at,'source_version',s.source_version,'run_id',r.id),
 to_jsonb(a));
 RETURN jsonb_build_object('state',CASE WHEN outcome='feed_match' THEN 'verified' ELSE 'price_mismatch' END,'revision',a.revision);
END $$;
REVOKE ALL ON FUNCTION public.autospy_feed_reconcile_candidate(uuid,uuid,uuid,bigint),
 public.autospy_own_feed_observation_guard_candidate() FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.autospy_own_feed_source_candidate,public.autospy_own_feed_listing_pin_candidate,public.autospy_own_feed_run_candidate,public.autospy_own_feed_observation_candidate FROM sandbox_exec';
 EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_feed_reconcile_candidate(uuid,uuid,uuid,bigint),public.autospy_own_feed_observation_guard_candidate() FROM sandbox_exec';
 END IF;
END $$;
COMMIT;
