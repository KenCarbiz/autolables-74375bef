-- Draft delivery pointer storage: no active publishing or delivery RPC installed.
-- Requires integration with custody-bound snapshot reader in producer PR #115.
BEGIN;
CREATE UNIQUE INDEX mp_rendition_delivery_scope
 ON public.mp_media_renditions(id,tenant_id,store_id,stay_id,vin,channel,profile);
CREATE TABLE public.mp_media_delivery_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL, store_id uuid NOT NULL, stay_id uuid NOT NULL, vin text NOT NULL,
 channel text NOT NULL, profile text NOT NULL,
 revision bigint NOT NULL CHECK(revision>0),
 action text NOT NULL CHECK(action IN ('assign','rollback','original','suppress')),
 rendition_id uuid,
 master_review_id uuid REFERENCES public.mp_media_review_decisions(id) ON DELETE RESTRICT,
 background_review_id uuid REFERENCES public.mp_media_review_decisions(id) ON DELETE RESTRICT,
 rendition_review_id uuid REFERENCES public.mp_media_review_decisions(id) ON DELETE RESTRICT,
 policy_revision text NOT NULL CHECK(length(trim(policy_revision)) BETWEEN 1 AND 128),
 settings_revision text NOT NULL CHECK(length(trim(settings_revision)) BETWEEN 1 AND 128),
 source_revision text NOT NULL CHECK(length(trim(source_revision)) BETWEEN 1 AND 256),
 publication_revision text NOT NULL CHECK(length(trim(publication_revision)) BETWEEN 1 AND 256),
 media_revision text NOT NULL CHECK(length(trim(media_revision)) BETWEEN 1 AND 256),
 previous_version_id uuid,
 actor_id uuid NOT NULL,
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 256),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(tenant_id,store_id,stay_id,vin,channel,profile,revision),
 UNIQUE(id,tenant_id,store_id,stay_id,vin,channel,profile,revision),
 UNIQUE(id,tenant_id,store_id,stay_id,vin,channel,profile),
 FOREIGN KEY(stay_id,tenant_id,store_id,vin) REFERENCES public.mp_inventory_stays(id,tenant_id,store_id,vin) ON DELETE RESTRICT,
 FOREIGN KEY(rendition_id,tenant_id,store_id,stay_id,vin,channel,profile)
 REFERENCES public.mp_media_renditions(id,tenant_id,store_id,stay_id,vin,channel,profile),
 FOREIGN KEY(previous_version_id,tenant_id,store_id,stay_id,vin,channel,profile)
 REFERENCES public.mp_media_delivery_versions(id,tenant_id,store_id,stay_id,vin,channel,profile),
 CHECK(channel IN ('marketpass','customer-room','website-vdp','website-srp','inventory-feed','my-domain-inventory','website-marketing','my-domain-marketing','social')),
 CHECK(length(trim(profile)) BETWEEN 1 AND 64),
 CHECK((revision=1 AND previous_version_id IS NULL) OR (revision>1 AND previous_version_id IS NOT NULL)),
 CHECK((action IN ('assign','rollback') AND rendition_id IS NOT NULL AND master_review_id IS NOT NULL
 AND background_review_id IS NOT NULL AND rendition_review_id IS NOT NULL)
 OR (action IN ('original','suppress') AND rendition_id IS NULL AND master_review_id IS NULL
 AND background_review_id IS NULL AND rendition_review_id IS NULL))
);
CREATE TABLE public.mp_media_delivery_heads (
 tenant_id uuid NOT NULL, store_id uuid NOT NULL, stay_id uuid NOT NULL, vin text NOT NULL,
 channel text NOT NULL, profile text NOT NULL,
 revision bigint NOT NULL CHECK(revision>0),
 version_id uuid NOT NULL,
 PRIMARY KEY(tenant_id,store_id,stay_id,vin,channel,profile),
 FOREIGN KEY(version_id,tenant_id,store_id,stay_id,vin,channel,profile,revision)
 REFERENCES public.mp_media_delivery_versions(id,tenant_id,store_id,stay_id,vin,channel,profile,revision)
);
CREATE TRIGGER mp_media_delivery_append_only BEFORE UPDATE OR DELETE ON public.mp_media_delivery_versions
 FOR EACH ROW EXECUTE FUNCTION public.mp_reject_media_review_mutation();
ALTER TABLE public.mp_media_delivery_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_media_delivery_heads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_media_delivery_versions,public.mp_media_delivery_heads FROM public,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_media_delivery_versions,public.mp_media_delivery_heads FROM sandbox_exec';
 END IF;
END $$;
-- Head CAS, exact review binding, custody fencing, actual channel policy, source/rights,
-- delivery storage and snapshot invalidation are mandatory in future transaction RPCs.
-- No direct grants until then.
COMMIT;
