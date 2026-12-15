-- PROPOSED ONLY. Independent native object binding; no bytes, route or publication.
BEGIN;
CREATE TABLE IF NOT EXISTS public.mp_cr_native_object_binding (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL, store_id uuid NOT NULL, stay_id uuid NOT NULL, instance_id uuid NOT NULL,
 vin text NOT NULL CHECK(vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
 review_id uuid NOT NULL REFERENCES public.mp_cr_native_composition_review(id),
 object_id uuid NOT NULL REFERENCES public.mp_media_objects(id),
 object_sha text NOT NULL CHECK(object_sha ~ '^[a-f0-9]{64}$'),
 configuration_sha text NOT NULL CHECK(configuration_sha ~ '^[a-f0-9]{64}$'),
 appearance_sha text NOT NULL CHECK(appearance_sha ~ '^[a-f0-9]{64}$'),
 evidence_sha text NOT NULL CHECK(evidence_sha ~ '^[a-f0-9]{64}$'),
 source_revision text NOT NULL, snapshot_revision bigint NOT NULL CHECK(snapshot_revision>0),
 custody_seq bigint NOT NULL CHECK(custody_seq>=0), settings_revision bigint NOT NULL CHECK(settings_revision>0),
 rights_valid_until timestamptz NOT NULL,
 submitted_by uuid NOT NULL, submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','revoked')),
 reviewed_by uuid, reviewed_at timestamptz, review_reason text,
 revoked_by uuid, revoked_at timestamptz, revoke_reason text,
 CHECK ((status='pending')=(reviewed_by IS NULL) AND (reviewed_by IS NULL)=(reviewed_at IS NULL) AND (reviewed_by IS NULL)=(review_reason IS NULL)),
 CHECK (reviewed_by IS NULL OR (reviewed_by<>submitted_by AND length(btrim(review_reason)) BETWEEN 3 AND 256)),
 CHECK ((status='revoked')=(revoked_by IS NOT NULL) AND (revoked_by IS NULL)=(revoked_at IS NULL) AND (revoked_by IS NULL)=(revoke_reason IS NULL)),
 CHECK (revoke_reason IS NULL OR length(btrim(revoke_reason)) BETWEEN 3 AND 256),
 UNIQUE(tenant_id,stay_id,review_id,object_id,snapshot_revision,settings_revision)
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_cr_one_current_object ON public.mp_cr_native_object_binding(tenant_id,stay_id,review_id) WHERE status='approved';
ALTER TABLE public.mp_cr_native_object_binding ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_cr_native_object_binding FROM PUBLIC,anon,authenticated,service_role;
-- Same append-only review lifecycle as the composition registry.
DROP TRIGGER IF EXISTS mp_cr_object_guard ON public.mp_cr_native_object_binding;
CREATE TRIGGER mp_cr_object_guard BEFORE UPDATE OR DELETE ON public.mp_cr_native_object_binding FOR EACH ROW EXECUTE FUNCTION public.mp_cr_native_review_guard();
DROP TRIGGER IF EXISTS mp_cr_object_no_truncate ON public.mp_cr_native_object_binding;
CREATE TRIGGER mp_cr_object_no_truncate BEFORE TRUNCATE ON public.mp_cr_native_object_binding FOR EACH STATEMENT EXECUTE FUNCTION public.mp_cr_native_review_guard();

-- Primary evidence read. No storage path or bytes returned. Scene is an exact
-- request selector only; a later independent scene authority is still required.
CREATE OR REPLACE FUNCTION public.mp_cr_native_object_current(p_tenant uuid,p_store uuid,p_instance uuid,p_vin text,p_profile text,p_scene text,p_grant uuid,p_binding uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $native_object$
 SELECT jsonb_build_object('family','customer-room-signature','bindingId',b.id,'reviewId',r.id,'compositionCode',r.composition_code,
  'compositionSha',r.composition_sha,'profile',r.profile,'scene',r.scene,'objectSha',o.sha256,
  'width',o.width,'height',o.height,'mime',o.mime_type,'byteCount',o.byte_count,
  'configurationSha',b.configuration_sha,'appearanceSha',b.appearance_sha,'evidenceSha',b.evidence_sha,
  'snapshotRevision',b.snapshot_revision::text,'custodySeq',b.custody_seq::text,'settingsRevision',b.settings_revision::text,
  'expiresAt',least(a.expires_at,b.rights_valid_until),'publicationAuthorized',false,'bytesAuthorized',false)
 FROM public.mp_cr_native_exchange_authority(p_tenant,p_store,p_instance,p_vin,'autofilm','customer-room',p_profile,p_grant) a
 JOIN public.mp_cr_native_object_binding b ON b.id=p_binding AND b.tenant_id=p_tenant AND b.store_id=p_store
  AND b.stay_id=a.stay_id AND b.instance_id=p_instance AND b.vin=p_vin
 JOIN public.mp_cr_native_composition_review r ON r.id=b.review_id AND r.profile=p_profile AND r.scene=p_scene
 JOIN public.mp_media_objects o ON o.id=b.object_id AND o.tenant_id=b.tenant_id AND o.sha256=b.object_sha
 JOIN public.mp_snapshot_state q ON q.stay_id=b.stay_id AND q.tenant_id=b.tenant_id AND q.store_id=b.store_id AND q.vin=b.vin
 JOIN public.mp_customer_room_settings s ON s.tenant_id=b.tenant_id AND s.store_id=b.store_id
 WHERE a.current AND b.status='approved' AND r.status='approved' AND b.rights_valid_until>clock_timestamp()
 AND public.mp_cr_native_review_current(p_tenant,p_store,r.composition_code,p_profile,p_scene,r.composition_sha) IS NOT NULL
 AND s.revision=b.settings_revision AND q.revision=b.snapshot_revision AND q.source_revision=b.source_revision
 AND public.mp_custody_seq(b.instance_id)=b.custody_seq
 AND o.verified_at IS NOT NULL AND o.verified_at<=clock_timestamp() AND o.mime_type='image/webp'
 AND o.width=r.width AND o.height=r.height AND o.byte_count BETWEEN 1 AND 16777216
 AND o.storage_key=b.tenant_id::text||'/'||o.sha256||'.webp'
 AND NOT public.mp_generation_digest_excluded(o.sha256)
 AND NOT public.mp_generation_digest_excluded(b.evidence_sha)
 AND NOT EXISTS(SELECT 1 FROM public.mp_media_renditions x WHERE x.tenant_id=b.tenant_id AND x.object_sha=b.object_sha)
 AND NOT EXISTS(SELECT 1 FROM public.mp_vehicle_masters x WHERE x.tenant_id=b.tenant_id AND x.object_sha=b.object_sha)
 AND NOT EXISTS(SELECT 1 FROM public.mp_background_masters x WHERE x.tenant_id=b.tenant_id AND x.object_sha=b.object_sha)
 AND (SELECT count(DISTINCT (e.full_configuration_sha,e.appearance_sha)) FROM public.mp_appearance_evidence e
  WHERE e.tenant_id=b.tenant_id AND e.store_id=b.store_id AND e.stay_id=b.stay_id AND e.vin=b.vin
  AND e.source_revision=b.source_revision AND e.appearance_kind='exterior')=1
 AND EXISTS(SELECT 1 FROM public.mp_appearance_evidence e WHERE e.tenant_id=b.tenant_id AND e.store_id=b.store_id AND e.stay_id=b.stay_id
  AND e.vin=b.vin AND e.source_revision=b.source_revision AND e.appearance_kind='exterior'
  AND e.full_configuration_sha=b.configuration_sha AND e.appearance_sha=b.appearance_sha)
$native_object$;
REVOKE ALL ON FUNCTION public.mp_cr_native_object_current(uuid,uuid,uuid,text,text,text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mp_cr_native_object_current(uuid,uuid,uuid,text,text,text,uuid,uuid) TO service_role;
-- Intentionally no write RPC or seed records. An independently reviewed native
-- ingestion pipeline must populate the binding; legacy artwork cannot be promoted.
COMMIT;
