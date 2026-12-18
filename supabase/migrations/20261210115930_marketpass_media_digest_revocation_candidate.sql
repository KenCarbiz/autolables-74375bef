-- Draft: conservative tenant-wide digest revocation, across all asset roles.
-- Revocation is sticky; a later row approval cannot clear a digest hold.
-- Any future reinstatement requires a separately reviewed digest-level process.
BEGIN;
CREATE INDEX IF NOT EXISTS mp_media_revoked_digest
 ON public.mp_media_review_decisions(tenant_id,object_sha) WHERE decision='revoked';
-- Replay guard (independently proposed in CERT3): 117400/117500 redefine this function with the result-intake hold and
-- the local release; this file must never overwrite that newer definition when it is re-run.
DO $guard$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('public.mp_media_approval_current(uuid,text,uuid,text,text)')
   AND prosrc LIKE '%mp_media_result_intake%') THEN
  RAISE NOTICE 'mp_media_approval_current already carries the result-intake hold; 115930 leaves it unchanged';
  RETURN;
 END IF;
 IF to_regclass('public.mp_media_result_intake') IS NOT NULL OR to_regclass('public.mp_media_local_release') IS NOT NULL THEN
  RAISE EXCEPTION 'Refusing approval downgrade: advanced intake schema requires the newer approval function';
 END IF;
 EXECUTE $def$CREATE OR REPLACE FUNCTION public.mp_media_approval_current(p_tenant uuid,p_kind text,p_asset uuid,p_sha text,p_policy text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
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
$f$$def$;
END $guard$;
REVOKE ALL ON FUNCTION public.mp_media_approval_current(uuid,text,uuid,text,text) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_media_approval_current(uuid,text,uuid,text,text) FROM sandbox_exec';
END IF; END $$;
-- Preserve existing service-only evidence lookup; no delivery grant.
GRANT EXECUTE ON FUNCTION public.mp_media_approval_current(uuid,text,uuid,text,text) TO service_role;
COMMIT;
