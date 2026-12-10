-- Owner-only candidate: exact current full-rendition lookup, not public authorization.
BEGIN;
CREATE FUNCTION public.mp_private_rendition_lookup_candidate(
 p_tenant uuid,p_store uuid,p_stay uuid,p_channel text,p_profile text,p_policy text,
 p_settings text,p_version uuid,p_kind text,p_configuration_sha text,p_master_source_sha text,p_background_sha text
) RETURNS TABLE(version_id uuid,head_revision bigint,rendition_id uuid,object_sha text,
 mime_type text,byte_count bigint,width integer,height integer,eligible_until timestamptz,
 settings_revision text,source_revision text,publication_revision text,media_revision text,custody_seq bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT e.version_id,e.head_revision,e.rendition_id,o.sha256,o.mime_type,o.byte_count,o.width,o.height,
 e.eligible_until,e.settings_revision,v.source_revision,v.publication_revision,v.media_revision,q.custody_seq
 FROM public.mp_media_controlled_head_candidate(p_tenant,p_store,p_stay,p_channel,p_profile,p_policy) e
 JOIN public.mp_media_delivery_versions v ON v.id=e.version_id
 JOIN public.mp_media_renditions r ON r.id=e.rendition_id AND r.tenant_id=p_tenant
 JOIN public.mp_media_objects o ON o.id=r.object_id AND o.tenant_id=r.tenant_id AND o.sha256=r.object_sha
 JOIN public.mp_vehicle_masters m ON m.id=r.master_id AND m.tenant_id=r.tenant_id AND m.object_sha=r.master_sha
 JOIN public.mp_background_masters b ON b.id=r.background_id AND b.tenant_id=r.tenant_id AND b.object_sha=r.background_sha
 JOIN public.mp_snapshot_state q ON q.stay_id=v.stay_id AND q.tenant_id=p_tenant AND q.store_id=p_store AND q.vin=v.vin
 WHERE e.version_id=p_version AND e.settings_revision=p_settings
 AND r.stay_id=p_stay AND r.store_id=p_store AND r.vin=v.vin AND r.channel=p_channel AND r.profile=p_profile
 AND r.source_revision=v.source_revision AND r.publication_revision=v.publication_revision AND r.media_revision=v.media_revision
 AND m.source_kind=p_kind AND m.source_sha=p_master_source_sha AND b.object_sha=p_background_sha
 AND CASE WHEN m.source_kind IN ('factory','representative')
  THEN p_configuration_sha ~ '^[a-f0-9]{64}$' AND m.exact_configuration_sha=p_configuration_sha
  WHEN m.source_kind='actual-enhanced' THEN m.stay_id=p_stay AND m.store_id=p_store AND m.vin=v.vin
   AND m.exact_configuration_sha IS NOT DISTINCT FROM p_configuration_sha ELSE false END
 AND o.verified_at<=statement_timestamp() AND o.byte_count BETWEEN 1 AND 16777216
 AND o.width::bigint*o.height::bigint<=40000000
 AND isfinite(e.eligible_until) AND e.eligible_until>statement_timestamp()
$$;
REVOKE ALL ON FUNCTION public.mp_private_rendition_lookup_candidate(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text)
 FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_private_rendition_lookup_candidate(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text) FROM sandbox_exec';
END IF; END $$;
-- The caller MUST independently establish live app entitlement, customer/request
-- authorization, current verified source/configuration, permitted regional background
-- and placement/disclosure. No storage key or grant is returned. No hero activation.
COMMIT;
