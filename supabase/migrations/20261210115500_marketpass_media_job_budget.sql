-- Draft only: no worker, provider dispatch or grants.
BEGIN;
CREATE TABLE public.mp_media_budgets (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 store_id uuid NOT NULL REFERENCES public.dealer_stores(id),
 period_start date NOT NULL CHECK(extract(day from period_start)=1),
 cap_cents bigint NOT NULL DEFAULT 0 CHECK(cap_cents>=0),
 reserved_cents bigint NOT NULL DEFAULT 0 CHECK(reserved_cents>=0),
 settled_cents bigint NOT NULL DEFAULT 0 CHECK(settled_cents>=0),
 enabled boolean NOT NULL DEFAULT false,
 frozen boolean NOT NULL DEFAULT false,
 PRIMARY KEY(tenant_id,store_id,period_start),
 CHECK(frozen OR (settled_cents<=cap_cents AND reserved_cents<=cap_cents-settled_cents))
);
CREATE TABLE public.mp_media_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL, store_id uuid NOT NULL, stay_id uuid NOT NULL, vin text NOT NULL,
 period_start date NOT NULL,
 identity_sha text NOT NULL CHECK(identity_sha ~ '^[a-f0-9]{64}$'),
 operation text NOT NULL CHECK(operation IN ('compose-approved-master','segment-actual-photo','prepare-reviewed-illustration')),
 trigger_kind text NOT NULL CHECK(trigger_kind IN ('inventory-upsert','photo-update','configuration-update','season-prewarm','authorized-backfill','authorized-reprocess')),
 source_revision text NOT NULL, publication_revision text NOT NULL, media_revision text NOT NULL,
 policy_revision text NOT NULL, settings_revision text NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','processing','reconciliation','review','ready','failed','cancelled')),
 max_cost_cents bigint NOT NULL CHECK(max_cost_cents>=0),
 reservation_cents bigint NOT NULL CHECK(reservation_cents BETWEEN 0 AND max_cost_cents),
 actual_cost_cents bigint CHECK(actual_cost_cents>=0),
 attempt integer NOT NULL DEFAULT 0 CHECK(attempt BETWEEN 0 AND 2),
 lease_token uuid, lease_until timestamptz,
 provider_id text, dispatch_key text, dispatched_at timestamptz, receipt_ref text,
 result_object_id uuid, result_sha text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(tenant_id,identity_sha),
 UNIQUE(id,tenant_id,store_id,period_start),
 FOREIGN KEY(stay_id,tenant_id,store_id,vin) REFERENCES public.mp_inventory_stays(id,tenant_id,store_id,vin),
 FOREIGN KEY(tenant_id,store_id,period_start) REFERENCES public.mp_media_budgets(tenant_id,store_id,period_start),
 FOREIGN KEY(result_object_id,tenant_id,result_sha) REFERENCES public.mp_media_objects(id,tenant_id,sha256),
 CHECK((result_object_id IS NULL)=(result_sha IS NULL)),
 CHECK((lease_token IS NULL)=(lease_until IS NULL)),
 CHECK((state='processing')=(lease_token IS NOT NULL)),
 CHECK((dispatch_key IS NULL)=(provider_id IS NULL)),
 CHECK((dispatch_key IS NULL)=(dispatched_at IS NULL)),
 CHECK(operation<>'compose-approved-master' OR (max_cost_cents=0 AND provider_id IS NULL AND coalesce(actual_cost_cents,0)=0)),
 CHECK(state NOT IN ('review','ready') OR (result_object_id IS NOT NULL AND actual_cost_cents IS NOT NULL)),
 CHECK(state<>'reconciliation' OR dispatch_key IS NOT NULL),
 CHECK(state IN ('queued','processing','reconciliation') OR reservation_cents=0)
);
CREATE UNIQUE INDEX mp_job_dispatch_unique ON public.mp_media_jobs(provider_id,dispatch_key) WHERE dispatch_key IS NOT NULL;
CREATE INDEX mp_job_queue ON public.mp_media_jobs(created_at) WHERE state='queued';
CREATE TABLE public.mp_media_budget_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 job_id uuid NOT NULL,tenant_id uuid NOT NULL,store_id uuid NOT NULL,period_start date NOT NULL,
 event_key text NOT NULL,event_kind text NOT NULL CHECK(event_kind IN ('reserve','release','settle','overage')),
 reserved_delta bigint NOT NULL,settled_delta bigint NOT NULL CHECK(settled_delta>=0),
 receipt_ref text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(job_id,event_key),
 FOREIGN KEY(job_id,tenant_id,store_id,period_start) REFERENCES public.mp_media_jobs(id,tenant_id,store_id,period_start),
 CHECK((event_kind='reserve' AND reserved_delta>=0 AND settled_delta=0)
 OR (event_kind='release' AND reserved_delta<=0 AND settled_delta=0)
 OR (event_kind IN ('settle','overage') AND reserved_delta<=0 AND receipt_ref IS NOT NULL))
);
CREATE TRIGGER mp_budget_events_immutable BEFORE UPDATE OR DELETE ON public.mp_media_budget_events FOR EACH ROW EXECUTE FUNCTION public.mp_reject_media_review_mutation();
ALTER TABLE public.mp_media_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_media_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_media_budget_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_media_budgets,public.mp_media_jobs,public.mp_media_budget_events FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_media_budgets,public.mp_media_jobs,public.mp_media_budget_events FROM sandbox_exec';
END IF; END $$;
COMMIT;
