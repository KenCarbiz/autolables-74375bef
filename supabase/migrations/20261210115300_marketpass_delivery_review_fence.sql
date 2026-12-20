-- Development only. This checks pinned review evidence, not delivery authorization.
-- No URL, storage object, snapshot or public response is returned.
BEGIN;
CREATE FUNCTION public.mp_delivery_reviews_current(
 p_tenant uuid,p_version uuid,p_policy text
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((
 SELECT
   v.policy_revision=p_policy
   AND md.master_id=r.master_id AND md.object_sha=r.master_sha
   AND bd.background_id=r.background_id AND bd.object_sha=r.background_sha
   AND rd.rendition_id=r.id AND rd.object_sha=r.object_sha
   AND md.tenant_id=v.tenant_id AND bd.tenant_id=v.tenant_id AND rd.tenant_id=v.tenant_id
   AND md.decision='approved' AND bd.decision='approved' AND rd.decision='approved'
   AND md.policy_revision=p_policy AND bd.policy_revision=p_policy AND rd.policy_revision=p_policy
   AND md.rights_valid_until>statement_timestamp() AND bd.rights_valid_until>statement_timestamp()
   AND rd.rights_valid_until>statement_timestamp()
   AND isfinite(md.rights_valid_until) AND isfinite(bd.rights_valid_until) AND isfinite(rd.rights_valid_until)
   AND NOT EXISTS(SELECT 1 FROM public.mp_media_review_decisions x WHERE x.master_id=md.master_id AND x.decision_revision>md.decision_revision)
   AND NOT EXISTS(SELECT 1 FROM public.mp_media_review_decisions x WHERE x.background_id=bd.background_id AND x.decision_revision>bd.decision_revision)
   AND NOT EXISTS(SELECT 1 FROM public.mp_media_review_decisions x WHERE x.rendition_id=rd.rendition_id AND x.decision_revision>rd.decision_revision)
   AND public.mp_rendition_approvals_current(v.tenant_id,r.id,p_policy)
 FROM public.mp_media_delivery_versions v
 JOIN public.mp_media_delivery_heads h ON h.version_id=v.id AND h.revision=v.revision
 JOIN public.mp_media_renditions r ON r.id=v.rendition_id AND r.tenant_id=v.tenant_id
 JOIN public.mp_media_review_decisions md ON md.id=v.master_review_id
 JOIN public.mp_media_review_decisions bd ON bd.id=v.background_review_id
 JOIN public.mp_media_review_decisions rd ON rd.id=v.rendition_review_id
 WHERE v.id=p_version AND v.tenant_id=p_tenant AND v.action IN ('assign','rollback')
 ),false)
$$;
REVOKE ALL ON FUNCTION public.mp_delivery_reviews_current(uuid,uuid,text) FROM public,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_delivery_reviews_current(uuid,uuid,text) FROM sandbox_exec';
 END IF;
END $$;
GRANT EXECUTE ON FUNCTION public.mp_delivery_reviews_current(uuid,uuid,text) TO service_role;
-- Future publish and read adapters must additionally validate the authoritative
-- custody/source/settings revisions, entitlement, rights, delivery origin,
-- asset bytes, and channel disclosure. A true return value is not a publish grant.
COMMIT;
