-- Combined-branch candidate only; requires 114000, 116000 and 116100.
-- Validates an embedded hero against its CURRENT delivery head, not merely
-- against an old approved catalog record. No grants or publish/read wiring.
BEGIN;
CREATE FUNCTION public.mp_snapshot_hero_reference_candidate(
 p_tenant uuid,p_store uuid,p_stay uuid,p_channel text,p_profile text,p_policy text,
 p_body jsonb,p_verified_configuration text,p_trusted_origin text
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT coalesce((
 SELECT p_body->>'contractVersion'='marketpass-shared-1.0.1'
 AND p_body#>>'{scope,tenantId}'=s.tenant_id::text
 AND p_body#>>'{scope,storeId}'=s.store_id::text
 AND p_body#>>'{scope,instanceId}'=s.instance_id::text
 AND p_body#>>'{scope,vin}'=s.vin
 AND p_body#>>'{vehicle,vin}'=s.vin
 AND p_body#>>'{vehicle,condition}'=i.condition
 AND p_body#>>'{revisions,source}'=v.source_revision
 AND p_body#>>'{revisions,publication}'=v.publication_revision
 AND p_body#>>'{revisions,media}'=v.media_revision
 AND p_body#>>'{revisions,custodySeq}'=q.custody_seq::text
 AND p_body#>>'{media,hero,deliveryVersionId}'=e.version_id::text
 AND p_body#>>'{media,hero,family}'='signature-v1' AND r.family='signature-v1'
 AND p_body#>>'{media,hero,mode}'=m.source_kind
 AND p_body#>>'{media,hero,sha256}'=o.sha256
 AND p_body#>'{media,hero,width}'=to_jsonb(o.width)
 AND p_body#>'{media,hero,height}'=to_jsonb(o.height)
 AND p_trusted_origin ~ '^https://[a-z0-9.-]+(/[A-Za-z0-9_-]+)*$'
 AND p_body#>>'{media,hero,url}'=p_trusted_origin||'/'||o.storage_key
 AND r.profile=b.profile
 AND r.source_revision=v.source_revision AND r.publication_revision=v.publication_revision AND r.media_revision=v.media_revision
 AND p_body#>>'{media,hero,label}'=CASE m.source_kind
 WHEN 'factory' THEN 'Vehicle illustration '||chr(8212)||' not actual VIN photography.'
 WHEN 'actual-enhanced' THEN 'Actual vehicle '||chr(8212)||' background digitally enhanced.'
 WHEN 'representative' THEN 'Representative vehicle illustration '||chr(8212)||' not a photo of this vehicle. Actual condition and equipment may differ.' END
 AND CASE
 WHEN m.source_kind='factory' THEN i.condition='new' AND p_verified_configuration ~ '^[a-f0-9]{64}$'
 AND m.exact_configuration_sha=p_verified_configuration AND p_body#>>'{media,hero,configurationSha}'=p_verified_configuration
 WHEN m.source_kind='representative' THEN i.condition IN ('used','cpo') AND p_verified_configuration ~ '^[a-f0-9]{64}$'
 AND m.exact_configuration_sha=p_verified_configuration AND p_body#>>'{media,hero,configurationSha}'=p_verified_configuration
 WHEN m.source_kind='actual-enhanced' THEN i.condition IN ('used','cpo') AND m.stay_id=s.id AND m.store_id=s.store_id AND m.vin=s.vin
 AND (p_body#>>'{media,hero,configurationSha}') IS NOT DISTINCT FROM m.exact_configuration_sha
 ELSE false END
 FROM public.mp_media_head_lifecycle_candidate(p_tenant,p_store,p_stay,p_channel,p_profile,p_policy) e
 JOIN public.mp_media_delivery_versions v ON v.id=e.version_id
 JOIN public.mp_inventory_stays s ON s.id=v.stay_id
 JOIN public.store_inventory i ON i.id=s.inventory_id
 JOIN public.mp_snapshot_state q ON q.stay_id=s.id
 JOIN public.mp_media_renditions r ON r.id=e.rendition_id
 JOIN public.mp_vehicle_masters m ON m.id=r.master_id AND m.tenant_id=r.tenant_id
 JOIN public.mp_background_masters b ON b.id=r.background_id AND b.tenant_id=r.tenant_id
 JOIN public.mp_media_objects o ON o.id=r.object_id AND o.tenant_id=r.tenant_id
 WHERE p_channel IN ('marketpass','customer-room')
 ),false)
$$;
REVOKE ALL ON FUNCTION public.mp_snapshot_hero_reference_candidate(uuid,uuid,uuid,text,text,text,jsonb,text,text) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_snapshot_hero_reference_candidate(uuid,uuid,uuid,text,text,text,jsonb,text,text) FROM sandbox_exec';
END IF; END $$;
-- Caller must derive current configuration, origin, entitlement, policy and
-- settings from authoritative server records, never from the snapshot itself.
-- The shared contract has one deliveryVersionId: cross-channel reuse requires
-- an explicit canonical-version/consumer-entitlement design. Until resolved,
-- do not enable hero publishing, renewal, cached delivery or public storage.
COMMIT;
