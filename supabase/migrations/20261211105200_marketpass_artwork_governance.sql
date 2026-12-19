-- Artwork governance for the Super Admin: library projection, lineage and
-- approval history, and approve / revoke / replace / rollback. Candidate;
-- disposable databases only until release is approved. Replay-safe.
--
-- Reuses the immutable catalog (20261210113000, 115920), the append-only review
-- decisions and their writer mp_record_media_review (115000/115100) and the
-- sticky digest revocation (115930). An approval binds the exact immutable
-- artwork revision (asset id), its SHA-256 digest, the policy revision, the
-- reviewer (the authenticated Super Admin) and the database clock; a wrong
-- digest is refused. A revoked digest is never approved again by anything here.
-- Replace marks the old artwork superseded (a rejected decision, not a
-- revocation) so a rollback can bring it back; a revoked artwork cannot be.
-- No storage key, URL or byte leaves these functions. No delivery is written.
BEGIN;

DO $$ BEGIN
 IF to_regprocedure('public.mp_record_media_review(uuid,text,uuid,bigint,text,uuid,text,text,timestamptz)') IS NULL
  OR to_regprocedure('public.mp_admin_require_super()') IS NULL OR to_regclass('public.mp_image_family_masters') IS NULL THEN
  RAISE EXCEPTION 'requires the MarketPASS chain through 20261211105100';
 END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.mp_artwork_governance_events (
 seq bigserial PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
 asset_kind text NOT NULL CHECK (asset_kind IN ('master','background','rendition')),
 asset_id uuid NOT NULL,
 action text NOT NULL CHECK (action IN ('approve','revoke','replace','rollback')),
 digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
 policy_revision text NOT NULL CHECK (length(btrim(policy_revision)) BETWEEN 1 AND 128),
 decision_revision bigint NOT NULL CHECK (decision_revision>0),
 related_asset_id uuid,
 actor_id uuid NOT NULL,
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 256),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK ((action IN ('replace','rollback'))=(related_asset_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS mp_artwork_governance_asset ON public.mp_artwork_governance_events(asset_id,seq);
DROP TRIGGER IF EXISTS mp_artwork_governance_append_only ON public.mp_artwork_governance_events;
CREATE TRIGGER mp_artwork_governance_append_only BEFORE UPDATE OR DELETE ON public.mp_artwork_governance_events
 FOR EACH ROW EXECUTE FUNCTION public.mp_media_admin_audit_append_only();
DROP TRIGGER IF EXISTS mp_artwork_governance_no_truncate ON public.mp_artwork_governance_events;
CREATE TRIGGER mp_artwork_governance_no_truncate BEFORE TRUNCATE ON public.mp_artwork_governance_events
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only();

-- Digest, family and owning tenant of one catalog asset, or no row.
CREATE OR REPLACE FUNCTION public.mp_artwork_asset(p_kind text,p_asset uuid)
RETURNS TABLE(tenant_id uuid,digest text,family text,library_kind text,scope_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT b.tenant_id,b.object_sha,public.mp_image_family_of(b.family),
  CASE WHEN b.season='master' THEN 'oem-background' ELSE 'regional-seasonal-variant' END,
  concat_ws('|',b.oem,b.family,b.geometry_id,b.season,b.lighting,b.profile)
 FROM public.mp_background_masters b WHERE p_kind='background' AND b.id=p_asset
 UNION ALL
 SELECT m.tenant_id,m.object_sha,(SELECT x.family FROM public.mp_image_family_masters x WHERE x.master_id=m.id),
  CASE WHEN o.mime_type='image/png' THEN 'transparent-vehicle-layer' ELSE 'vehicle-master' END,
  concat_ws('|',m.source_kind,coalesce(m.exact_configuration_sha,m.stay_id::text),m.lighting)
 FROM public.mp_vehicle_masters m JOIN public.mp_media_objects o ON o.id=m.object_id AND o.tenant_id=m.tenant_id
 WHERE p_kind='master' AND m.id=p_asset
 UNION ALL
 SELECT r.tenant_id,r.object_sha,public.mp_image_family_of(r.family),'finished-composition',
  concat_ws('|',r.stay_id::text,r.channel,r.profile)
 FROM public.mp_media_renditions r WHERE p_kind='rendition' AND r.id=p_asset
$$;

-- approved (current), expired, rejected, revoked (sticky digest), conflict
-- (latest decision names another digest) or unreviewed.
CREATE OR REPLACE FUNCTION public.mp_artwork_approval_state(p_tenant uuid,p_kind text,p_asset uuid,p_digest text)
RETURNS TABLE(state text,decision_revision bigint,policy_revision text,reviewed_at timestamptz,valid_until timestamptz,reviewer_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH l AS (
  SELECT d.* FROM public.mp_media_review_decisions d
  WHERE d.tenant_id=p_tenant AND ((p_kind='master' AND d.master_id=p_asset) OR (p_kind='background' AND d.background_id=p_asset)
   OR (p_kind='rendition' AND d.rendition_id=p_asset))
  ORDER BY d.decision_revision DESC LIMIT 1
 )
 SELECT CASE
   WHEN EXISTS(SELECT 1 FROM public.mp_media_review_decisions b WHERE b.tenant_id=p_tenant AND b.object_sha=p_digest AND b.decision='revoked') THEN 'revoked'
   WHEN l.id IS NULL THEN 'unreviewed'
   WHEN l.object_sha<>p_digest THEN 'conflict'
   WHEN l.decision='rejected' THEN 'rejected'
   WHEN l.decision='approved' AND isfinite(l.rights_valid_until) AND l.rights_valid_until>statement_timestamp() THEN 'approved'
   ELSE 'expired' END,
  coalesce(l.decision_revision,0),l.policy_revision,l.reviewed_at,l.rights_valid_until,l.reviewer_id
 FROM (SELECT 1) one LEFT JOIN l ON true
$$;

CREATE OR REPLACE FUNCTION public.mp_admin_artwork_item(p_kind text,p_asset uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('assetKind',p_kind,'assetId',p_asset,'tenantId',a.tenant_id,'libraryKind',a.library_kind,
  'family',a.family,'sha256',a.digest,
  'approval',jsonb_build_object('state',s.state,'decisionRevision',s.decision_revision::text,'policyRevision',s.policy_revision,
   'reviewedAt',s.reviewed_at,'validUntil',s.valid_until),
  'detail',CASE p_kind
   WHEN 'background' THEN (SELECT jsonb_build_object('oem',b.oem,'catalogFamily',b.family,'geometry',b.geometry_id,'collectionRevision',b.collection_revision,
     'season',b.season,'lighting',b.lighting,'profile',b.profile,'rightsEvidence',b.rights_evidence_ref,'facilityEvidence',b.facility_evidence_ref,
     'origin','original','createdAt',b.created_at) FROM public.mp_background_masters b WHERE b.id=p_asset)
   WHEN 'master' THEN (SELECT jsonb_build_object('sourceKind',m.source_kind,'sourceSha',m.source_sha,'configurationSha',m.exact_configuration_sha,
     'camera',m.camera_revision,'lighting',m.lighting,'design',m.design_revision,'processor',m.processor_revision,'rightsEvidence',m.rights_evidence_ref,
     'origin','original','createdAt',m.created_at) FROM public.mp_vehicle_masters m WHERE m.id=p_asset)
   ELSE (SELECT jsonb_build_object('catalogFamily',r.family,'channel',r.channel,'profile',r.profile,'vin',r.vin,'storeId',r.store_id,
     'origin','derived','masterId',r.master_id,'masterSha',r.master_sha,'backgroundId',r.background_id,'backgroundSha',r.background_sha,
     'compositor',r.compositor_revision,'signRevision',r.sign_revision,'createdAt',r.created_at) FROM public.mp_media_renditions r WHERE r.id=p_asset) END)
 FROM public.mp_artwork_asset(p_kind,p_asset) a
 CROSS JOIN LATERAL public.mp_artwork_approval_state(a.tenant_id,p_kind,p_asset,a.digest) s
$$;

CREATE OR REPLACE FUNCTION public.mp_admin_artwork_library(p_tenant uuid DEFAULT NULL,p_library_kind text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super();
BEGIN
 IF p_library_kind IS NOT NULL AND p_library_kind NOT IN ('oem-background','regional-seasonal-variant','vehicle-master','transparent-vehicle-layer','finished-composition') THEN
  RAISE EXCEPTION 'invalid library kind' USING ERRCODE='22023';
 END IF;
 RETURN coalesce((SELECT jsonb_agg(item ORDER BY item->>'libraryKind',item->>'sha256') FROM (
  SELECT public.mp_admin_artwork_item(k.kind,k.id) AS item FROM (
   SELECT 'background'::text AS kind,b.id,b.tenant_id FROM public.mp_background_masters b
   UNION ALL SELECT 'master',m.id,m.tenant_id FROM public.mp_vehicle_masters m
   UNION ALL SELECT 'rendition',r.id,r.tenant_id FROM public.mp_media_renditions r) k
  WHERE p_tenant IS NULL OR k.tenant_id=p_tenant
  LIMIT 2000) q WHERE p_library_kind IS NULL OR item->>'libraryKind'=p_library_kind),'[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_artwork_detail(p_kind text,p_asset uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); item jsonb;
BEGIN
 item:=public.mp_admin_artwork_item(p_kind,p_asset);
 IF item IS NULL THEN RAISE EXCEPTION 'artwork not found' USING ERRCODE='22023'; END IF;
 RETURN item||jsonb_build_object(
  'decisions',coalesce((SELECT jsonb_agg(jsonb_build_object('revision',d.decision_revision::text,'decision',d.decision,'sha256',d.object_sha,
    'policyRevision',d.policy_revision,'reviewerId',d.reviewer_id,'reviewedAt',d.reviewed_at,'validUntil',d.rights_valid_until,'evidence',d.evidence_ref)
    ORDER BY d.decision_revision DESC) FROM public.mp_media_review_decisions d
    WHERE (p_kind='master' AND d.master_id=p_asset) OR (p_kind='background' AND d.background_id=p_asset) OR (p_kind='rendition' AND d.rendition_id=p_asset)),'[]'::jsonb),
  'events',coalesce((SELECT jsonb_agg(jsonb_build_object('action',e.action,'sha256',e.digest,'policyRevision',e.policy_revision,
    'decisionRevision',e.decision_revision::text,'relatedAssetId',e.related_asset_id,'actorId',e.actor_id,'reason',e.reason,'at',e.created_at) ORDER BY e.seq DESC)
    FROM public.mp_artwork_governance_events e WHERE e.asset_id=p_asset OR e.related_asset_id=p_asset),'[]'::jsonb),
  'derived',CASE WHEN p_kind IN ('master','background') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('assetId',r.id,'sha256',r.object_sha,'channel',r.channel,'profile',r.profile) ORDER BY r.created_at)
    FROM public.mp_media_renditions r WHERE (p_kind='master' AND r.master_id=p_asset) OR (p_kind='background' AND r.background_id=p_asset)),'[]'::jsonb) ELSE '[]'::jsonb END);
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_artwork_record(p_tenant uuid,p_kind text,p_asset uuid,p_expected bigint,p_decision text,
 p_actor uuid,p_evidence text,p_policy text,p_until timestamptz) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE rev bigint;
BEGIN
 rev:=public.mp_record_media_review(p_tenant,p_kind,p_asset,p_expected,p_decision,p_actor,p_evidence,p_policy,p_until);
 IF rev IS NULL THEN RAISE EXCEPTION 'stale revision or invalid review' USING ERRCODE='40001'; END IF;
 RETURN rev;
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_artwork_check(p_tenant uuid,p_kind text,p_asset uuid,p_digest text) RETURNS record
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a record;
BEGIN
 IF p_tenant IS NULL OR p_kind IS NULL OR p_kind NOT IN ('master','background','rendition') OR p_asset IS NULL
  OR p_digest IS NULL OR p_digest!~'^[a-f0-9]{64}$' THEN
  RAISE EXCEPTION 'invalid request' USING ERRCODE='22023';
 END IF;
 SELECT * INTO a FROM public.mp_artwork_asset(p_kind,p_asset) x WHERE x.tenant_id=p_tenant;
 IF NOT FOUND THEN RAISE EXCEPTION 'artwork not found' USING ERRCODE='22023'; END IF;
 IF a.digest<>p_digest THEN RAISE EXCEPTION 'digest does not match the artwork revision' USING ERRCODE='22023'; END IF;
 RETURN a;
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_artwork_approve(p_tenant uuid,p_kind text,p_asset uuid,p_expected bigint,p_digest text,
 p_policy text,p_valid_until timestamptz,p_evidence text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason); a record; rev bigint;
BEGIN
 a:=public.mp_admin_artwork_check(p_tenant,p_kind,p_asset,p_digest);
 IF a.family IS NULL THEN RAISE EXCEPTION 'artwork belongs to no governed image family' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.mp_media_review_decisions b WHERE b.tenant_id=p_tenant AND b.object_sha=p_digest AND b.decision='revoked') THEN
  RAISE EXCEPTION 'revoked artwork cannot be reapproved' USING ERRCODE='42501';
 END IF;
 IF p_valid_until IS NULL OR NOT isfinite(p_valid_until) OR p_valid_until<=clock_timestamp() OR p_valid_until>clock_timestamp()+interval '3 years' THEN
  RAISE EXCEPTION 'approval expiry must be in the next three years' USING ERRCODE='22023';
 END IF;
 rev:=public.mp_admin_artwork_record(p_tenant,p_kind,p_asset,p_expected,'approved',v_actor,coalesce(nullif(btrim(p_evidence),''),v_reason),p_policy,p_valid_until);
 INSERT INTO public.mp_artwork_governance_events(tenant_id,asset_kind,asset_id,action,digest,policy_revision,decision_revision,actor_id,reason)
 VALUES(p_tenant,p_kind,p_asset,'approve',p_digest,btrim(p_policy),rev,v_actor,v_reason);
 RETURN jsonb_build_object('decisionRevision',rev::text,'state','approved');
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_artwork_revoke(p_tenant uuid,p_kind text,p_asset uuid,p_expected bigint,p_digest text,p_policy text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason); a record; rev bigint;
BEGIN
 a:=public.mp_admin_artwork_check(p_tenant,p_kind,p_asset,p_digest);
 rev:=public.mp_admin_artwork_record(p_tenant,p_kind,p_asset,p_expected,'revoked',v_actor,v_reason,p_policy,NULL);
 INSERT INTO public.mp_artwork_governance_events(tenant_id,asset_kind,asset_id,action,digest,policy_revision,decision_revision,actor_id,reason)
 VALUES(p_tenant,p_kind,p_asset,'revoke',p_digest,btrim(p_policy),rev,v_actor,v_reason);
 RETURN jsonb_build_object('decisionRevision',rev::text,'state','revoked');
END $$;

-- Replace: the current approved artwork is superseded by another artwork of the
-- same kind, family, tenant and placement scope.
CREATE OR REPLACE FUNCTION public.mp_admin_artwork_replace(p_tenant uuid,p_kind text,p_old uuid,p_old_expected bigint,p_old_digest text,
 p_new uuid,p_new_expected bigint,p_new_digest text,p_policy text,p_valid_until timestamptz,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
 o record; n record; st text; r_old bigint; r_new bigint;
BEGIN
 o:=public.mp_admin_artwork_check(p_tenant,p_kind,p_old,p_old_digest);
 n:=public.mp_admin_artwork_check(p_tenant,p_kind,p_new,p_new_digest);
 IF p_old=p_new OR o.family IS DISTINCT FROM n.family OR o.family IS NULL OR (p_kind='rendition' AND o.scope_key<>n.scope_key)
  OR (p_kind='background' AND split_part(o.scope_key,'|',6)<>split_part(n.scope_key,'|',6)) THEN
  RAISE EXCEPTION 'cross-family or cross-scope replacement refused' USING ERRCODE='23514';
 END IF;
 SELECT s.state INTO st FROM public.mp_artwork_approval_state(p_tenant,p_kind,p_old,p_old_digest) s;
 IF st<>'approved' THEN RAISE EXCEPTION 'only a currently approved artwork can be replaced' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.mp_media_review_decisions b WHERE b.tenant_id=p_tenant AND b.object_sha=p_new_digest AND b.decision='revoked') THEN
  RAISE EXCEPTION 'revoked artwork cannot be reapproved' USING ERRCODE='42501';
 END IF;
 IF p_valid_until IS NULL OR NOT isfinite(p_valid_until) OR p_valid_until<=clock_timestamp() OR p_valid_until>clock_timestamp()+interval '3 years' THEN
  RAISE EXCEPTION 'approval expiry must be in the next three years' USING ERRCODE='22023';
 END IF;
 r_old:=public.mp_admin_artwork_record(p_tenant,p_kind,p_old,p_old_expected,'rejected',v_actor,'superseded: '||v_reason,p_policy,NULL);
 r_new:=public.mp_admin_artwork_record(p_tenant,p_kind,p_new,p_new_expected,'approved',v_actor,v_reason,p_policy,p_valid_until);
 INSERT INTO public.mp_artwork_governance_events(tenant_id,asset_kind,asset_id,action,digest,policy_revision,decision_revision,related_asset_id,actor_id,reason)
 VALUES(p_tenant,p_kind,p_new,'replace',p_new_digest,btrim(p_policy),r_new,p_old,v_actor,v_reason);
 RETURN jsonb_build_object('oldDecisionRevision',r_old::text,'newDecisionRevision',r_new::text);
END $$;

-- Rollback of a replacement: the replacement is superseded and the artwork it
-- replaced is approved again, only if its digest was never revoked.
CREATE OR REPLACE FUNCTION public.mp_admin_artwork_rollback(p_tenant uuid,p_kind text,p_replacement uuid,p_replacement_expected bigint,
 p_previous uuid,p_previous_expected bigint,p_previous_digest text,p_policy text,p_valid_until timestamptz,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
 cur record; prev record; r1 bigint; r2 bigint;
BEGIN
 prev:=public.mp_admin_artwork_check(p_tenant,p_kind,p_previous,p_previous_digest);
 SELECT * INTO cur FROM public.mp_artwork_asset(p_kind,p_replacement) x WHERE x.tenant_id=p_tenant;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.mp_artwork_governance_events e WHERE e.tenant_id=p_tenant AND e.action='replace'
   AND e.asset_id=p_replacement AND e.related_asset_id=p_previous) THEN
  RAISE EXCEPTION 'no replacement to roll back' USING ERRCODE='22023';
 END IF;
 IF EXISTS(SELECT 1 FROM public.mp_media_review_decisions b WHERE b.tenant_id=p_tenant AND b.object_sha=p_previous_digest AND b.decision='revoked') THEN
  RAISE EXCEPTION 'revoked artwork cannot be restored' USING ERRCODE='42501';
 END IF;
 IF p_valid_until IS NULL OR NOT isfinite(p_valid_until) OR p_valid_until<=clock_timestamp() OR p_valid_until>clock_timestamp()+interval '3 years' THEN
  RAISE EXCEPTION 'approval expiry must be in the next three years' USING ERRCODE='22023';
 END IF;
 r1:=public.mp_admin_artwork_record(p_tenant,p_kind,p_replacement,p_replacement_expected,'rejected',v_actor,'rolled back: '||v_reason,p_policy,NULL);
 r2:=public.mp_admin_artwork_record(p_tenant,p_kind,p_previous,p_previous_expected,'approved',v_actor,v_reason,p_policy,p_valid_until);
 INSERT INTO public.mp_artwork_governance_events(tenant_id,asset_kind,asset_id,action,digest,policy_revision,decision_revision,related_asset_id,actor_id,reason)
 VALUES(p_tenant,p_kind,p_previous,'rollback',p_previous_digest,btrim(p_policy),r2,p_replacement,v_actor,v_reason);
 RETURN jsonb_build_object('replacementDecisionRevision',r1::text,'previousDecisionRevision',r2::text);
END $$;

ALTER TABLE public.mp_artwork_governance_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_artwork_governance_events FROM public,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.mp_artwork_governance_events_seq_seq FROM public,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION
 public.mp_artwork_asset(text,uuid),
 public.mp_artwork_approval_state(uuid,text,uuid,text),
 public.mp_admin_artwork_item(text,uuid),
 public.mp_admin_artwork_library(uuid,text),
 public.mp_admin_artwork_detail(text,uuid),
 public.mp_admin_artwork_record(uuid,text,uuid,bigint,text,uuid,text,text,timestamptz),
 public.mp_admin_artwork_check(uuid,text,uuid,text),
 public.mp_admin_artwork_approve(uuid,text,uuid,bigint,text,text,timestamptz,text,text),
 public.mp_admin_artwork_revoke(uuid,text,uuid,bigint,text,text,text),
 public.mp_admin_artwork_replace(uuid,text,uuid,bigint,text,uuid,bigint,text,text,timestamptz,text),
 public.mp_admin_artwork_rollback(uuid,text,uuid,bigint,uuid,bigint,text,text,timestamptz,text)
 FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION
 public.mp_admin_artwork_library(uuid,text),
 public.mp_admin_artwork_detail(text,uuid),
 public.mp_admin_artwork_approve(uuid,text,uuid,bigint,text,text,timestamptz,text,text),
 public.mp_admin_artwork_revoke(uuid,text,uuid,bigint,text,text,text),
 public.mp_admin_artwork_replace(uuid,text,uuid,bigint,text,uuid,bigint,text,text,timestamptz,text),
 public.mp_admin_artwork_rollback(uuid,text,uuid,bigint,uuid,bigint,text,text,timestamptz,text)
 TO authenticated;
DO $sbx$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON public.mp_artwork_governance_events FROM sandbox_exec';
  EXECUTE 'REVOKE ALL ON SEQUENCE public.mp_artwork_governance_events_seq_seq FROM sandbox_exec';
 END IF;
END $sbx$;

COMMIT;
NOTIFY pgrst, 'reload schema';
