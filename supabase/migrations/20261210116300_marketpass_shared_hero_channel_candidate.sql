-- Integration candidate only. The shared snapshot pins the MarketPASS head.
-- Customer Room must independently authorize the identical approved image.
-- Trusted settings, configuration and origin must come from current server
-- records; the booleans below are not an entitlement implementation.
BEGIN;
CREATE OR REPLACE FUNCTION public.mp_shared_hero_channel_candidate(
 p_tenant uuid,p_store uuid,p_stay uuid,p_channel text,p_profile text,
 p_policy text,p_marketpass_settings text,p_room_settings text,
 p_marketpass_enabled boolean,p_room_enabled boolean,p_body jsonb,
 p_verified_configuration text,p_trusted_origin text
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT coalesce((
 SELECT
   p_marketpass_enabled IS TRUE
   AND p_channel IN ('marketpass','customer-room')
   AND cv.settings_revision=p_marketpass_settings
   AND (vi.store_id IS NULL OR vi.store_id::text=p_store::text)
   AND public.mp_snapshot_hero_reference_candidate(
     p_tenant,p_store,p_stay,'marketpass',p_profile,p_policy,
     p_body,p_verified_configuration,p_trusted_origin)
   AND CASE WHEN p_channel='marketpass' THEN true
     WHEN p_channel='customer-room' THEN p_room_enabled IS TRUE AND EXISTS (
       SELECT 1
       FROM public.mp_media_head_lifecycle_candidate(
         p_tenant,p_store,p_stay,'customer-room',p_profile,p_policy) ce
       JOIN public.mp_media_delivery_versions rv ON rv.id=ce.version_id
       JOIN public.mp_media_renditions rr ON rr.id=ce.rendition_id
       WHERE rv.settings_revision=p_room_settings
         AND rr.family='signature-v1'
         AND rr.object_id=cr.object_id AND rr.object_sha=cr.object_sha
         AND rr.master_id=cr.master_id AND rr.master_sha=cr.master_sha
         AND rr.background_id=cr.background_id AND rr.background_sha=cr.background_sha
         AND rr.source_revision=cr.source_revision
         AND rr.publication_revision=cr.publication_revision
         AND rr.media_revision=cr.media_revision
         AND rr.sign_revision=cr.sign_revision
         AND rr.compositor_revision=cr.compositor_revision
     ) ELSE false END
 FROM public.mp_media_head_lifecycle_candidate(
   p_tenant,p_store,p_stay,'marketpass',p_profile,p_policy) e
 JOIN public.mp_media_delivery_versions cv ON cv.id=e.version_id
 JOIN public.mp_media_renditions cr ON cr.id=e.rendition_id
 JOIN public.mp_inventory_stays s ON s.id=cv.stay_id
 JOIN public.vehicle_instances vi ON vi.id=s.instance_id
 ),false)
$$;
REVOKE ALL ON FUNCTION public.mp_shared_hero_channel_candidate(uuid,uuid,uuid,text,text,text,text,text,boolean,boolean,jsonb,text,text) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_shared_hero_channel_candidate(uuid,uuid,uuid,text,text,text,text,text,boolean,boolean,jsonb,text,text) FROM sandbox_exec';
END IF; END $$;
-- No changes to the hero-null publication gate. No public URL delivery.
-- A disabled/missing/mismatched channel falls back to governed vehicle facts
-- without a generated hero; it must not receive the canonical hero by cache.
-- Before wiring, implement authoritative settings/entitlements and an
-- authenticated channel-aware read adapter. Cache the facts separately from
-- the current hero eligibility decision. Never share a cached allow decision
-- between channels or across policy, custody, rights or settings changes.
COMMIT;
