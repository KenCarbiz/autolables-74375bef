-- Draft: conservative tenant-wide digest revocation, across all asset roles.
-- Revocation is sticky; a later row approval cannot clear a digest hold.
-- Any future reinstatement requires a separately reviewed digest-level process.
BEGIN;
CREATE INDEX IF NOT EXISTS mp_media_revoked_digest
 ON public.mp_media_review_decisions(tenant_id,object_sha) WHERE decision='revoked';
CREATE OR REPLACE FUNCTION public.mp_media_approval_current(p_tenant uuid,p_kind text,p_asset uuid,p_sha text,p_policy text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((
  SELECT d.decision='approved' AND d.object_sha=p_sha AND d.policy_revision=p_policy
   AND d.rights_valid_until>statement_timestamp() AND isfinite(d.rights_valid_until)
   AND NOT EXISTS(SELECT 1 FROM public.mp_media_review_decisions blocked
     WHERE blocked.tenant_id=p_tenant AND blocked.object_sha=p_sha AND blocked.decision='revoked')
  FROM public.mp_media_review_decisions d
  WHERE d.tenant_id=p_tenant AND ((p_kind='master' AND d.master_id=p_asset) OR
    (p_kind='background' AND d.background_id=p_asset) OR (p_kind='rendition' AND d.rendition_id=p_asset))
  ORDER BY d.decision_revision DESC LIMIT 1
 ),false)
$$;
REVOKE ALL ON FUNCTION public.mp_media_approval_current(uuid,text,uuid,text,text) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_media_approval_current(uuid,text,uuid,text,text) FROM sandbox_exec';
END IF; END $$;
-- Preserve existing service-only evidence lookup; no delivery grant.
GRANT EXECUTE ON FUNCTION public.mp_media_approval_current(uuid,text,uuid,text,text) TO service_role;
COMMIT;
