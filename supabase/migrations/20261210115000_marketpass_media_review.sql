-- Draft media governance foundation; sibling of Claude's custody work.
-- No RPC, grants, storage upload, activation, or delivery pointer is installed here.
BEGIN;
CREATE TABLE public.mp_media_review_decisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
 master_id uuid, background_id uuid, rendition_id uuid,
 object_sha text NOT NULL CHECK(object_sha ~ '^[a-f0-9]{64}$'),
 decision_revision bigint NOT NULL CHECK(decision_revision>0),
 decision text NOT NULL CHECK(decision IN ('approved','rejected','revoked')),
 reviewer_id uuid NOT NULL,
 evidence_ref text NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 1 AND 256),
 policy_revision text NOT NULL CHECK(length(trim(policy_revision)) BETWEEN 1 AND 128),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 rights_valid_until timestamptz,
 CHECK(num_nonnulls(master_id,background_id,rendition_id)=1),
 CHECK(decision<>'approved' OR (rights_valid_until IS NOT NULL AND rights_valid_until>reviewed_at)),
 FOREIGN KEY(master_id,tenant_id,object_sha) REFERENCES public.mp_vehicle_masters(id,tenant_id,object_sha),
 FOREIGN KEY(background_id,tenant_id,object_sha) REFERENCES public.mp_background_masters(id,tenant_id,object_sha),
 FOREIGN KEY(rendition_id,tenant_id,object_sha) REFERENCES public.mp_media_renditions(id,tenant_id,object_sha)
);
CREATE UNIQUE INDEX mp_review_master_revision ON public.mp_media_review_decisions(master_id,decision_revision) WHERE master_id IS NOT NULL;
CREATE UNIQUE INDEX mp_review_background_revision ON public.mp_media_review_decisions(background_id,decision_revision) WHERE background_id IS NOT NULL;
CREATE UNIQUE INDEX mp_review_rendition_revision ON public.mp_media_review_decisions(rendition_id,decision_revision) WHERE rendition_id IS NOT NULL;
CREATE FUNCTION public.mp_reject_media_review_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'Media review decisions are append-only';
END $$;
CREATE TRIGGER mp_media_review_append_only BEFORE UPDATE OR DELETE ON public.mp_media_review_decisions
FOR EACH ROW EXECUTE FUNCTION public.mp_reject_media_review_mutation();
ALTER TABLE public.mp_media_review_decisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_media_review_decisions FROM public,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.mp_reject_media_review_mutation() FROM public,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_media_review_decisions FROM sandbox_exec';
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_reject_media_review_mutation() FROM sandbox_exec';
 END IF;
END $$;
COMMIT;
