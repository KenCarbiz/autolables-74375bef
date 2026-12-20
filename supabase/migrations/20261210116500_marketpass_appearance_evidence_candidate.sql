-- Draft appearance evidence registry; no existing hash reinterpretation.
BEGIN;
CREATE TABLE public.mp_appearance_evidence (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 stay_id uuid NOT NULL, store_id uuid NOT NULL, vin text NOT NULL,
 source_revision text NOT NULL CHECK(length(source_revision) BETWEEN 1 AND 256),
 full_configuration_sha text NOT NULL CHECK(full_configuration_sha ~ '^[a-f0-9]{64}$'),
 appearance_kind text NOT NULL CHECK(appearance_kind IN ('exterior','interior')),
 appearance_sha text NOT NULL CHECK(appearance_sha ~ '^[a-f0-9]{64}$'),
 profile_revision text NOT NULL CHECK(length(profile_revision) BETWEEN 1 AND 256),
 evidence_ref text NOT NULL CHECK(length(evidence_ref) BETWEEN 1 AND 2048),
 reviewer_ref text NOT NULL CHECK(length(reviewer_ref) BETWEEN 1 AND 256),
 upholstery_visibility text NOT NULL CHECK(upholstery_visibility IN ('not-material','material','interior')),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((appearance_kind='interior' AND upholstery_visibility='interior') OR
 (appearance_kind='exterior' AND upholstery_visibility IN ('not-material','material'))),
 FOREIGN KEY(stay_id,tenant_id,store_id,vin) REFERENCES public.mp_inventory_stays(id,tenant_id,store_id,vin),
 UNIQUE(tenant_id,stay_id,source_revision,appearance_kind,profile_revision,appearance_sha)
);
ALTER TABLE public.mp_appearance_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_appearance_evidence FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_appearance_evidence FROM sandbox_exec';
END IF; END $$;
CREATE TRIGGER mp_appearance_evidence_immutable BEFORE UPDATE OR DELETE ON public.mp_appearance_evidence
 FOR EACH ROW EXECUTE FUNCTION public.mp_reject_media_review_mutation();
CREATE TRIGGER mp_appearance_evidence_no_truncate BEFORE TRUNCATE ON public.mp_appearance_evidence
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_reject_media_review_mutation();
-- Evidence is not authorization. Conflicting mappings must fail closed.
-- Future current-head/revocation registry and trusted source adapter required.
-- No delivery integration, no service grants, no changes to existing hashes.
COMMIT;
