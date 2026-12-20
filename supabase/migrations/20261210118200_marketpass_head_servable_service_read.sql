-- One service-callable current-eligibility read for image consumers. The fence
-- in 20261210117000 and the lookup in 20261210117300 are owner-only invoker
-- functions, so no service-role reader can call them, and the review-only
-- mp_delivery_reviews_current (granted to service_role by 20261210115300) says
-- true for a sold car. This wraps the controlled head fence (control revisions,
-- custody, stay, subscription, review pins) inside a definer boundary and adds
-- the global serving pause. The settings revision is derived by the fence from
-- the control tables, never accepted from the caller, and is returned so the
-- caller can compare it with the one it bound. It returns no URL, storage key
-- or grant; the caller still owns entitlement, byte and channel checks.
-- The review-only function is withdrawn from service_role so that "reviews are
-- current" cannot be mistaken for "servable". Replay-safe.
BEGIN;
CREATE OR REPLACE FUNCTION public.mp_media_head_servable(
 p_tenant uuid,p_store uuid,p_stay uuid,p_channel text,p_profile text,p_policy text
) RETURNS TABLE(version_id uuid,head_revision bigint,rendition_id uuid,object_sha text,eligible_until timestamptz,settings_revision text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT e.version_id,e.head_revision,e.rendition_id,e.object_sha,e.eligible_until,e.settings_revision
 FROM public.mp_snapshot_controls c
 CROSS JOIN LATERAL public.mp_media_controlled_head_candidate(p_tenant,p_store,p_stay,p_channel,p_profile,p_policy) e
 WHERE c.id AND NOT c.serving_paused
$$;
REVOKE ALL ON FUNCTION public.mp_media_head_servable(uuid,uuid,uuid,text,text,text) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mp_media_head_servable(uuid,uuid,uuid,text,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.mp_delivery_reviews_current(uuid,uuid,text) FROM service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_media_head_servable(uuid,uuid,uuid,text,text,text) FROM sandbox_exec';
END IF; END $$;
COMMIT;
