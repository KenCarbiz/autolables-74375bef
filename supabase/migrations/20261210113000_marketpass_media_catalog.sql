-- Draft service-only asset catalog. No object storage provisioning or publish grants.
-- Replay-safe: every statement is guarded, so a second run changes nothing.
BEGIN;
CREATE TABLE IF NOT EXISTS public.mp_media_objects (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 storage_key text NOT NULL CHECK(storage_key ~ '^[a-zA-Z0-9/_-]+[.](png|webp|jpg|jpeg)$'),
 mime_type text NOT NULL CHECK(mime_type IN ('image/png','image/webp','image/jpeg')),
 byte_count bigint NOT NULL CHECK(byte_count BETWEEN 1 AND 52428800),
 width integer NOT NULL CHECK(width BETWEEN 1 AND 16384),
 height integer NOT NULL CHECK(height BETWEEN 1 AND 16384),
 verified_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(tenant_id,sha256), UNIQUE(tenant_id,storage_key), UNIQUE(id,tenant_id,sha256),
 CHECK(storage_key = tenant_id::text || '/' || sha256 || CASE mime_type WHEN 'image/png' THEN '.png' WHEN 'image/webp' THEN '.webp' ELSE '.jpg' END)
);
CREATE TABLE IF NOT EXISTS public.mp_vehicle_masters (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
 stay_id uuid, store_id uuid, vin text,
 source_kind text NOT NULL CHECK(source_kind IN ('factory','actual-enhanced','representative')),
 source_sha text NOT NULL CHECK(source_sha ~ '^[a-f0-9]{64}$'),
 exact_configuration_sha text CHECK(exact_configuration_sha ~ '^[a-f0-9]{64}$'),
 camera_revision text NOT NULL CHECK(length(camera_revision) BETWEEN 1 AND 128),
 lighting text NOT NULL CHECK(lighting IN ('daylight','dusk')),
 design_revision text NOT NULL CHECK(length(design_revision) BETWEEN 1 AND 128),
 processor_revision text NOT NULL CHECK(length(processor_revision) BETWEEN 1 AND 128),
 identity_sha text NOT NULL CHECK(identity_sha ~ '^[a-f0-9]{64}$'),
 object_id uuid NOT NULL, object_sha text NOT NULL,
 rights_evidence_ref text NOT NULL CHECK(length(rights_evidence_ref) BETWEEN 1 AND 256),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(tenant_id,identity_sha), UNIQUE(id,tenant_id,object_sha),
 FOREIGN KEY(object_id,tenant_id,object_sha) REFERENCES public.mp_media_objects(id,tenant_id,sha256),
 FOREIGN KEY(stay_id,tenant_id,store_id,vin) REFERENCES public.mp_inventory_stays(id,tenant_id,store_id,vin),
 CHECK ((source_kind='actual-enhanced' AND stay_id IS NOT NULL AND store_id IS NOT NULL AND vin IS NOT NULL)
 OR (source_kind IN ('factory','representative') AND exact_configuration_sha IS NOT NULL AND stay_id IS NULL AND store_id IS NULL AND vin IS NULL))
);
-- Each tenant gets its own licensed background assignment and byte record.
-- Shared OEM catalog is a separate, platform-controlled future layer.
CREATE TABLE IF NOT EXISTS public.mp_background_masters (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
 oem text NOT NULL CHECK(length(oem) BETWEEN 1 AND 64),
 family text NOT NULL CHECK(family IN ('signature-v1','retail-inventory-v1','retail-marketing-v1')),
 geometry_id text NOT NULL CHECK(length(geometry_id) BETWEEN 1 AND 128),
 collection_revision text NOT NULL CHECK(length(collection_revision) BETWEEN 1 AND 128),
 season text NOT NULL CHECK(season IN ('master','spring','summer','fall','winter')),
 lighting text NOT NULL CHECK(lighting IN ('daylight','dusk')),
 profile text NOT NULL CHECK(profile IN ('wide-16x9','compact-4x3','landscape-4x3','landscape-3x2','square-1x1')),
 object_id uuid NOT NULL, object_sha text NOT NULL,
 facility_evidence_ref text NOT NULL CHECK(length(facility_evidence_ref) BETWEEN 1 AND 256),
 rights_evidence_ref text NOT NULL CHECK(length(rights_evidence_ref) BETWEEN 1 AND 256),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(tenant_id,oem,family,geometry_id,collection_revision,season,lighting,profile,object_sha),
 UNIQUE(id,tenant_id,object_sha),
 FOREIGN KEY(object_id,tenant_id,object_sha) REFERENCES public.mp_media_objects(id,tenant_id,sha256),
 CHECK(family='signature-v1' OR lighting='daylight')
);
CREATE TABLE IF NOT EXISTS public.mp_media_renditions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL, store_id uuid NOT NULL, stay_id uuid NOT NULL, vin text NOT NULL,
 master_id uuid NOT NULL, master_sha text NOT NULL,
 background_id uuid NOT NULL, background_sha text NOT NULL,
 object_id uuid NOT NULL, object_sha text NOT NULL,
 family text NOT NULL CHECK(family IN ('signature-v1','retail-inventory-v1','retail-marketing-v1')),
 channel text NOT NULL CHECK(channel IN ('marketpass','customer-room','website-vdp','website-srp','inventory-feed','my-domain-inventory','website-marketing','my-domain-marketing','social')),
 profile text NOT NULL CHECK(length(profile) BETWEEN 1 AND 64),
 source_revision text NOT NULL CHECK(length(source_revision) BETWEEN 1 AND 256),
 publication_revision text NOT NULL CHECK(length(publication_revision) BETWEEN 1 AND 256),
 media_revision text NOT NULL CHECK(length(media_revision) BETWEEN 1 AND 256),
 sign_revision text NOT NULL CHECK(length(sign_revision) BETWEEN 1 AND 128),
 compositor_revision text NOT NULL CHECK(length(compositor_revision) BETWEEN 1 AND 128),
 identity_sha text NOT NULL CHECK(identity_sha ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(tenant_id,identity_sha), UNIQUE(id,tenant_id,object_sha),
 FOREIGN KEY(stay_id,tenant_id,store_id,vin) REFERENCES public.mp_inventory_stays(id,tenant_id,store_id,vin),
 FOREIGN KEY(master_id,tenant_id,master_sha) REFERENCES public.mp_vehicle_masters(id,tenant_id,object_sha),
 FOREIGN KEY(background_id,tenant_id,background_sha) REFERENCES public.mp_background_masters(id,tenant_id,object_sha),
 FOREIGN KEY(object_id,tenant_id,object_sha) REFERENCES public.mp_media_objects(id,tenant_id,sha256),
 CHECK((family='signature-v1' AND channel IN ('marketpass','customer-room')) OR
 (family='retail-inventory-v1' AND channel IN ('website-vdp','website-srp','inventory-feed','my-domain-inventory')) OR
 (family='retail-marketing-v1' AND channel IN ('website-marketing','my-domain-marketing','social')))
);
CREATE INDEX IF NOT EXISTS mp_renditions_stay_channel ON public.mp_media_renditions(stay_id,channel,profile);
ALTER TABLE public.mp_media_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_vehicle_masters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_background_masters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_media_renditions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_media_objects,public.mp_vehicle_masters,public.mp_background_masters,public.mp_media_renditions FROM public,anon,authenticated,service_role;
-- Hosted Lovable Cloud gives the sandbox_exec role (BYPASSRLS) default SELECT and
-- INSERT on every new public table; row security does not stop it.
DO $sbx$ DECLARE t text; BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  FOREACH t IN ARRAY ARRAY['mp_media_objects','mp_vehicle_masters','mp_background_masters','mp_media_renditions'] LOOP EXECUTE format('REVOKE ALL ON public.%I FROM sandbox_exec', t); END LOOP;
 END IF;
END $sbx$;
-- No ingestion or direct table access until scoped RPCs and storage verification exist.
COMMIT;
