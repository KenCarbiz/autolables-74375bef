-- Candidate, owner-only. Default deny. Not wired to current runtime.
BEGIN;
CREATE TABLE public.mp_media_platform_control (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0),
 enabled boolean NOT NULL DEFAULT false,
 preparation boolean NOT NULL DEFAULT false,
 paid_generation boolean NOT NULL DEFAULT false,
 delivery boolean NOT NULL DEFAULT false,
 CHECK(enabled OR NOT (preparation OR paid_generation OR delivery)),
 CHECK(NOT paid_generation OR preparation)
);
INSERT INTO public.mp_media_platform_control(singleton) VALUES(true);
CREATE TABLE public.mp_media_rooftop_control (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 store_id uuid NOT NULL REFERENCES public.dealer_stores(id),
 revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0),
 enabled boolean NOT NULL DEFAULT false,
 preparation boolean NOT NULL DEFAULT false,
 paid_generation boolean NOT NULL DEFAULT false,
 geographic boolean NOT NULL DEFAULT false,
 seasonal boolean NOT NULL DEFAULT false,
 marketpass boolean NOT NULL DEFAULT false,
 customer_room boolean NOT NULL DEFAULT false,
 website_inventory boolean NOT NULL DEFAULT false,
 inventory_feed boolean NOT NULL DEFAULT false,
 my_domain_inventory boolean NOT NULL DEFAULT false,
 marketing boolean NOT NULL DEFAULT false,
 used_enhancement boolean NOT NULL DEFAULT false,
 representative_used boolean NOT NULL DEFAULT false,
 cpo boolean NOT NULL DEFAULT false,
 PRIMARY KEY(tenant_id,store_id),
 CHECK(enabled OR NOT (preparation OR paid_generation OR geographic OR seasonal OR marketpass OR customer_room OR website_inventory OR inventory_feed OR my_domain_inventory OR marketing OR used_enhancement OR representative_used OR cpo)),
 CHECK(NOT paid_generation OR preparation),
 CHECK(NOT seasonal OR (geographic AND preparation))
);
CREATE TABLE public.mp_media_control_audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 scope text NOT NULL CHECK(scope IN ('platform','rooftop')),
 tenant_id uuid,store_id uuid,
 revision bigint NOT NULL CHECK(revision>0),
 actor_id uuid NOT NULL,
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 256),
 before_state jsonb NOT NULL,after_state jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((scope='platform' AND tenant_id IS NULL AND store_id IS NULL) OR
 (scope='rooftop' AND tenant_id IS NOT NULL AND store_id IS NOT NULL))
);
CREATE UNIQUE INDEX mp_media_control_audit_platform ON public.mp_media_control_audit(revision) WHERE scope='platform';
CREATE UNIQUE INDEX mp_media_control_audit_rooftop ON public.mp_media_control_audit(tenant_id,store_id,revision) WHERE scope='rooftop';
CREATE TRIGGER mp_media_control_audit_immutable BEFORE UPDATE OR DELETE ON public.mp_media_control_audit
 FOR EACH ROW EXECUTE FUNCTION public.mp_reject_media_review_mutation();
CREATE TRIGGER mp_media_control_audit_no_truncate BEFORE TRUNCATE ON public.mp_media_control_audit
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_reject_media_review_mutation();
ALTER TABLE public.mp_media_platform_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_media_rooftop_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_media_control_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_media_platform_control,public.mp_media_rooftop_control,public.mp_media_control_audit FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_media_platform_control,public.mp_media_rooftop_control,public.mp_media_control_audit FROM sandbox_exec';
END IF; END $$;
-- No edit grants. No auto-provisioning of opted-in rooftops. Future CAS writers
-- must verify global role and tenant/store mapping, lock platform then rooftop,
-- audit full before/after in one transaction, and invalidate current eligibility.
COMMIT;
