-- Isolated media governance. Service-only; requires a trusted server reviewer authorization adapter.
-- These functions do not grant publication rights or write a delivery pointer.
BEGIN;
CREATE FUNCTION public.mp_record_media_review(
 p_tenant uuid,p_kind text,p_asset uuid,p_expected_revision bigint,
 p_decision text,p_reviewer uuid,p_evidence text,p_policy text,p_rights_until timestamptz
) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE h text; rev bigint; ts timestamptz;
BEGIN
 IF p_tenant IS NULL OR p_asset IS NULL OR p_reviewer IS NULL
 OR p_kind IS NULL OR p_kind NOT IN ('master','background','rendition')
 OR p_decision IS NULL OR p_decision NOT IN ('approved','rejected','revoked')
 OR p_expected_revision IS NULL OR p_expected_revision<0 OR p_expected_revision>=9223372036854775807
 OR p_evidence IS NULL OR length(trim(p_evidence)) NOT BETWEEN 1 AND 256
 OR p_policy IS NULL OR length(trim(p_policy)) NOT BETWEEN 1 AND 128 THEN RETURN NULL; END IF;
 -- Lock the scoped asset, so competing review writers cannot both claim a revision.
 IF p_kind='master' THEN
  SELECT object_sha INTO h FROM public.mp_vehicle_masters WHERE id=p_asset AND tenant_id=p_tenant FOR UPDATE;
 ELSIF p_kind='background' THEN
  SELECT object_sha INTO h FROM public.mp_background_masters WHERE id=p_asset AND tenant_id=p_tenant FOR UPDATE;
 ELSE
  SELECT object_sha INTO h FROM public.mp_media_renditions WHERE id=p_asset AND tenant_id=p_tenant FOR UPDATE;
 END IF;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT coalesce(max(decision_revision),0) INTO rev FROM public.mp_media_review_decisions
 WHERE tenant_id=p_tenant AND ((p_kind='master' AND master_id=p_asset) OR
 (p_kind='background' AND background_id=p_asset) OR (p_kind='rendition' AND rendition_id=p_asset));
 IF rev<>p_expected_revision THEN RETURN NULL; END IF;
 ts:=clock_timestamp();
 IF p_decision='approved' AND (p_rights_until IS NULL OR NOT isfinite(p_rights_until) OR p_rights_until<=ts) THEN RETURN NULL; END IF;
 INSERT INTO public.mp_media_review_decisions(tenant_id,master_id,background_id,rendition_id,object_sha,
 decision_revision,decision,reviewer_id,evidence_ref,policy_revision,reviewed_at,rights_valid_until)
 VALUES(p_tenant,CASE WHEN p_kind='master' THEN p_asset END,CASE WHEN p_kind='background' THEN p_asset END,
 CASE WHEN p_kind='rendition' THEN p_asset END,h,rev+1,p_decision,p_reviewer,trim(p_evidence),trim(p_policy),ts,
 CASE WHEN p_decision='approved' THEN p_rights_until END);
 RETURN rev+1;
END $$;

CREATE FUNCTION public.mp_media_approval_current(p_tenant uuid,p_kind text,p_asset uuid,p_sha text,p_policy text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((
  SELECT d.decision='approved' AND d.object_sha=p_sha AND d.policy_revision=p_policy
   AND d.rights_valid_until>statement_timestamp() AND isfinite(d.rights_valid_until)
  FROM public.mp_media_review_decisions d
  WHERE d.tenant_id=p_tenant AND ((p_kind='master' AND d.master_id=p_asset) OR
    (p_kind='background' AND d.background_id=p_asset) OR (p_kind='rendition' AND d.rendition_id=p_asset))
  ORDER BY d.decision_revision DESC LIMIT 1
 ),false)
$$;

-- This is approval evidence only. The future pointer transaction must additionally
-- recheck inventory custody, current source/settings/media revisions, channel grants,
-- configuration, signage, verified bytes, disclosure and the exact approval revisions.
CREATE FUNCTION public.mp_rendition_approvals_current(p_tenant uuid,p_rendition uuid,p_policy text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((
 SELECT public.mp_media_approval_current(r.tenant_id,'master',r.master_id,r.master_sha,p_policy)
 AND public.mp_media_approval_current(r.tenant_id,'background',r.background_id,r.background_sha,p_policy)
 AND public.mp_media_approval_current(r.tenant_id,'rendition',r.id,r.object_sha,p_policy)
 FROM public.mp_media_renditions r
 JOIN public.mp_vehicle_masters m ON m.id=r.master_id AND m.tenant_id=r.tenant_id AND m.object_sha=r.master_sha
 JOIN public.mp_background_masters b ON b.id=r.background_id AND b.tenant_id=r.tenant_id AND b.object_sha=r.background_sha
 WHERE r.id=p_rendition AND r.tenant_id=p_tenant AND b.family=r.family AND m.lighting=b.lighting
 AND (m.source_kind<>'actual-enhanced' OR (m.stay_id=r.stay_id AND m.store_id=r.store_id AND m.vin=r.vin))
 ),false)
$$;
REVOKE ALL ON FUNCTION public.mp_record_media_review(uuid,text,uuid,bigint,text,uuid,text,text,timestamptz),
 public.mp_media_approval_current(uuid,text,uuid,text,text),public.mp_rendition_approvals_current(uuid,uuid,text) FROM public,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_record_media_review(uuid,text,uuid,bigint,text,uuid,text,text,timestamptz),public.mp_media_approval_current(uuid,text,uuid,text,text),public.mp_rendition_approvals_current(uuid,uuid,text) FROM sandbox_exec';
 END IF;
END $$;
GRANT EXECUTE ON FUNCTION public.mp_record_media_review(uuid,text,uuid,bigint,text,uuid,text,text,timestamptz),
 public.mp_media_approval_current(uuid,text,uuid,text,text),public.mp_rendition_approvals_current(uuid,uuid,text) TO service_role;
COMMIT;
