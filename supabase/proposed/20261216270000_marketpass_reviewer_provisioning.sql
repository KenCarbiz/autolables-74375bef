-- PROPOSED ONLY: scratch certification, never a hosted migration until Ken
-- authorizes it. Applies after 20261216260000_marketpass_review_separation.
--
-- Restricted, auditable provisioning of the independent engineering reviewer:
--  * a reviewer exists only through a grant: who granted it, why, which
--    certifications it covers, and when it ends (at most 90 days);
--  * only the platform owner provisions or revokes, and never for himself, a
--    Super Admin, or an authorizing owner;
--  * grants are append-only; the single permitted change is the one-time
--    revocation record;
--  * independence now also requires an active grant, and each certification
--    requires its own scope. A certification relied on later stops counting
--    when its certifier's grant is revoked or has expired.
BEGIN;

CREATE OR REPLACE FUNCTION public.mp_revoke_all_clients(p_signature text) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE r text; BEGIN
 EXECUTE 'REVOKE ALL ON FUNCTION '||p_signature||' FROM PUBLIC';
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE 'REVOKE ALL ON FUNCTION '||p_signature||' FROM '||r; END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.mp_revoke_all_clients(text) FROM PUBLIC;

CREATE TABLE IF NOT EXISTS public.mp_reviewer_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL,
 granted_by uuid NOT NULL CHECK (granted_by<>user_id),
 purpose text NOT NULL CHECK (length(btrim(purpose)) BETWEEN 10 AND 500),
 scopes text[] NOT NULL CHECK (cardinality(scopes) BETWEEN 1 AND 4 AND scopes<@ARRAY['artwork-engineering-certification','qc-control-certification','camera-calibration-certification','oem-evidence-review']::text[]),
 granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz, revoked_by uuid, revoke_reason text,
 CHECK (expires_at>granted_at AND expires_at<=granted_at+interval '90 days'),
 CHECK ((revoked_at IS NULL)=(revoked_by IS NULL) AND (revoked_at IS NULL)=(revoke_reason IS NULL)),
 CHECK (revoke_reason IS NULL OR length(btrim(revoke_reason)) BETWEEN 3 AND 512)
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_reviewer_grants_one_open ON public.mp_reviewer_grants(user_id) WHERE revoked_at IS NULL;
ALTER TABLE public.mp_reviewer_grants ENABLE ROW LEVEL SECURITY;
DO $$ DECLARE r text; BEGIN
 REVOKE ALL ON public.mp_reviewer_grants FROM PUBLIC;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
   EXECUTE 'REVOKE ALL ON public.mp_reviewer_grants FROM '||r;
  END IF;
 END LOOP;
END $$;

-- A grant starts unrevoked and unexpired; the only later change is the single
-- revocation record. Nothing is deleted or truncated.
CREATE OR REPLACE FUNCTION public.mp_reviewer_grant_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'reviewer grants are append-only' USING ERRCODE='42501'; END IF;
 IF TG_OP='INSERT' THEN
  NEW.granted_at:=clock_timestamp();
  IF NEW.revoked_at IS NOT NULL OR NEW.revoked_by IS NOT NULL OR NEW.revoke_reason IS NOT NULL THEN
   RAISE EXCEPTION 'a reviewer grant starts unrevoked' USING ERRCODE='42501'; END IF;
  IF NEW.expires_at<=NEW.granted_at THEN RAISE EXCEPTION 'a reviewer grant must expire in the future' USING ERRCODE='22023'; END IF;
 ELSE
  IF (to_jsonb(NEW)-'revoked_at'-'revoked_by'-'revoke_reason') IS DISTINCT FROM (to_jsonb(OLD)-'revoked_at'-'revoked_by'-'revoke_reason')
   OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL THEN
   RAISE EXCEPTION 'reviewer grants change only by one revocation record' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_reviewer_grant_guard ON public.mp_reviewer_grants;
CREATE TRIGGER mp_reviewer_grant_guard BEFORE INSERT OR UPDATE OR DELETE ON public.mp_reviewer_grants
 FOR EACH ROW EXECUTE FUNCTION public.mp_reviewer_grant_guard();
DROP TRIGGER IF EXISTS mp_reviewer_grant_no_truncate ON public.mp_reviewer_grants;
CREATE TRIGGER mp_reviewer_grant_no_truncate BEFORE TRUNCATE ON public.mp_reviewer_grants
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_photo_evidence_immutable();
ALTER TABLE public.mp_reviewer_grants ENABLE ALWAYS TRIGGER mp_reviewer_grant_guard;
ALTER TABLE public.mp_reviewer_grants ENABLE ALWAYS TRIGGER mp_reviewer_grant_no_truncate;

CREATE OR REPLACE FUNCTION public.mp_reviewer_grant_active(p_user uuid,p_scope text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_user IS NOT NULL AND p_scope IS NOT NULL AND EXISTS(SELECT 1 FROM public.mp_reviewer_grants g
  WHERE g.user_id=p_user AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND p_scope=ANY(g.scopes)) $$;

CREATE OR REPLACE FUNCTION public.mp_reviewer_grant_any_active(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_user IS NOT NULL AND EXISTS(SELECT 1 FROM public.mp_reviewer_grants g
  WHERE g.user_id=p_user AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()) $$;

CREATE OR REPLACE FUNCTION public.mp_provision_reviewer(p_user uuid,p_purpose text,p_scopes text[],p_expires_at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_now timestamptz:=clock_timestamp(); v_scopes text[]; v_id uuid; g public.mp_reviewer_grants;
BEGIN
 IF v_actor IS DISTINCT FROM public.mp_platform_owner() THEN
  RAISE EXCEPTION 'only the platform owner provisions reviewers' USING ERRCODE='42501'; END IF;
 IF p_user IS NULL THEN RAISE EXCEPTION 'a reviewer is required' USING ERRCODE='22023'; END IF;
 IF p_user=v_actor THEN RAISE EXCEPTION 'the platform owner cannot be provisioned as a reviewer' USING ERRCODE='42501'; END IF;
 IF public.has_role(p_user,'admin'::public.app_role) IS TRUE OR p_user IS NOT DISTINCT FROM public.mp_platform_owner()
    OR EXISTS(SELECT 1 FROM public.mp_generation_owners o WHERE o.user_id=p_user) THEN
  RAISE EXCEPTION 'a reviewer cannot hold a business role' USING ERRCODE='42501'; END IF;
 IF p_purpose IS NULL OR length(btrim(p_purpose)) NOT BETWEEN 10 AND 500 THEN
  RAISE EXCEPTION 'a purpose of 10 to 500 characters is required' USING ERRCODE='22023'; END IF;
 IF p_scopes IS NULL OR cardinality(p_scopes)=0 OR array_position(p_scopes,NULL) IS NOT NULL
    OR NOT p_scopes<@ARRAY['artwork-engineering-certification','qc-control-certification','camera-calibration-certification','oem-evidence-review']::text[] THEN
  RAISE EXCEPTION 'scopes must be a non-empty subset of the reviewer scopes' USING ERRCODE='22023'; END IF;
 IF p_expires_at IS NULL OR p_expires_at<=v_now OR p_expires_at>v_now+interval '90 days' THEN
  RAISE EXCEPTION 'a reviewer grant expires in the future and within 90 days' USING ERRCODE='22023'; END IF;
 SELECT array_agg(DISTINCT s ORDER BY s) INTO v_scopes FROM unnest(p_scopes) s;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-reviewer:'||p_user::text,0));
 SELECT * INTO g FROM public.mp_reviewer_grants WHERE user_id=p_user AND revoked_at IS NULL;
 IF FOUND THEN
  IF g.expires_at>clock_timestamp() THEN RAISE EXCEPTION 'this user already holds an active reviewer grant' USING ERRCODE='23505'; END IF;
  UPDATE public.mp_reviewer_grants SET revoked_at=clock_timestamp(),revoked_by=v_actor,revoke_reason='expired grant replaced' WHERE id=g.id;
 END IF;
 INSERT INTO public.mp_reviewer_grants(user_id,granted_by,purpose,scopes,expires_at)
 VALUES (p_user,v_actor,btrim(p_purpose),v_scopes,p_expires_at) RETURNING id INTO v_id;
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES (p_user) ON CONFLICT (user_id) DO NOTHING;
 RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.mp_revoke_reviewer(p_user uuid,p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_revoked boolean; v_removed boolean;
BEGIN
 IF v_actor IS DISTINCT FROM public.mp_platform_owner() THEN
  RAISE EXCEPTION 'only the platform owner revokes reviewers' USING ERRCODE='42501'; END IF;
 IF p_user IS NULL THEN RAISE EXCEPTION 'a reviewer is required' USING ERRCODE='22023'; END IF;
 IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 512 THEN
  RAISE EXCEPTION 'a revocation reason is required' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-reviewer:'||p_user::text,0));
 UPDATE public.mp_reviewer_grants SET revoked_at=clock_timestamp(),revoked_by=v_actor,revoke_reason=btrim(p_reason)
  WHERE user_id=p_user AND revoked_at IS NULL;
 v_revoked:=FOUND;
 DELETE FROM public.mp_generation_reviewers WHERE user_id=p_user;
 v_removed:=FOUND;
 RETURN v_revoked OR v_removed;
END $$;

-- An independent reviewer: listed as a reviewer, neither a Super Admin nor the
-- platform owner nor an authorizing owner, and holding an active grant.
CREATE OR REPLACE FUNCTION public.mp_require_independent_reviewer() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v uuid:=(SELECT auth.uid());
BEGIN
 IF v IS NULL OR NOT EXISTS(SELECT 1 FROM public.mp_generation_reviewers r WHERE r.user_id=v) THEN
  RAISE EXCEPTION 'an independent reviewer is required' USING ERRCODE='42501'; END IF;
 IF public.has_role(v,'admin'::public.app_role) IS TRUE OR v IS NOT DISTINCT FROM public.mp_platform_owner()
    OR EXISTS(SELECT 1 FROM public.mp_generation_owners o WHERE o.user_id=v) THEN
  RAISE EXCEPTION 'an engineering reviewer cannot hold a business role' USING ERRCODE='42501'; END IF;
 IF NOT public.mp_reviewer_grant_any_active(v) THEN
  RAISE EXCEPTION 'the reviewer has no active grant' USING ERRCODE='42501'; END IF;
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.mp_require_independent_reviewer(p_scope text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v uuid:=public.mp_require_independent_reviewer();
BEGIN
 IF NOT public.mp_reviewer_grant_active(v,p_scope) THEN
  RAISE EXCEPTION 'the reviewer grant does not cover %',p_scope USING ERRCODE='42501'; END IF;
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.mp_reviewer_still_independent(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_user IS NOT NULL AND EXISTS(SELECT 1 FROM public.mp_generation_reviewers r WHERE r.user_id=p_user)
  AND public.has_role(p_user,'admin'::public.app_role) IS NOT TRUE AND p_user IS DISTINCT FROM public.mp_platform_owner()
  AND NOT EXISTS(SELECT 1 FROM public.mp_generation_owners o WHERE o.user_id=p_user)
  AND public.mp_reviewer_grant_any_active(p_user) $$;

-- The two certification entry points, as in 20261216260000, each now
-- requiring its own grant scope.
CREATE OR REPLACE FUNCTION public.mp_qc_certify_control(p_kind text,p_version integer,p_body_sha256 text,p_evidence_sha256 text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_require_independent_reviewer('qc-control-certification'); c public.mp_qc_control_versions;
BEGIN
 SELECT * INTO c FROM public.mp_qc_control_versions WHERE kind=p_kind AND version=p_version AND status='proposed' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'no open proposal for this version' USING ERRCODE='55000'; END IF;
 IF c.body_sha256 IS DISTINCT FROM p_body_sha256 THEN RAISE EXCEPTION 'the reviewed body is not the proposed body' USING ERRCODE='22023'; END IF;
 IF c.proposed_by=v_actor THEN RAISE EXCEPTION 'the proposer cannot certify' USING ERRCODE='42501'; END IF;
 UPDATE public.mp_qc_control_versions SET status='certified',certified_by=v_actor,certified_at=clock_timestamp(),certification_evidence_sha256=p_evidence_sha256
  WHERE id=c.id;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_reviewer_certify_artwork(p_output uuid,p_qc_report_sha256 text,p_qc_overall text,
 p_tolerance_version integer,p_checklist_version integer,p_answers jsonb,p_notes text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_require_independent_reviewer('artwork-engineering-certification'); o public.mp_generation_outputs; v_owner uuid;
 tol public.mp_qc_control_versions; chk public.mp_qc_control_versions; ids text[]; keys text[]; d text;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 SELECT * INTO o FROM public.mp_generation_outputs WHERE id=p_output FOR UPDATE;
 IF NOT FOUND OR o.state<>'pending-review' THEN RAISE EXCEPTION 'output is not awaiting review' USING ERRCODE='55000'; END IF;
 SELECT a.owner_id INTO v_owner FROM public.mp_generation_jobs j JOIN public.mp_generation_authorizations a ON a.id=j.authorization_id WHERE j.id=o.job_id;
 IF v_owner=v_actor THEN RAISE EXCEPTION 'the authorizing owner cannot certify' USING ERRCODE='42501'; END IF;
 tol:=public.mp_qc_active_control('tolerances'); chk:=public.mp_qc_active_control('acceptance-checklist');
 IF tol.version IS NULL OR chk.version IS NULL THEN RAISE EXCEPTION 'no approved QC tolerances or acceptance checklist' USING ERRCODE='55000'; END IF;
 IF p_tolerance_version IS DISTINCT FROM tol.version OR p_checklist_version IS DISTINCT FROM chk.version THEN
  RAISE EXCEPTION 'certification must use the approved QC versions' USING ERRCODE='22023'; END IF;
 IF p_qc_overall NOT IN ('pass','fail','hold') OR p_qc_report_sha256 !~ '^[a-f0-9]{64}$' OR jsonb_typeof(p_answers)<>'object' THEN
  RAISE EXCEPTION 'QC report and answers required' USING ERRCODE='22023'; END IF;
 SELECT array_agg(x->>'id' ORDER BY x->>'id') INTO ids FROM jsonb_array_elements(chk.body->'items') x;
 SELECT array_agg(k ORDER BY k) INTO keys FROM jsonb_object_keys(p_answers) k;
 IF keys IS DISTINCT FROM ids THEN RAISE EXCEPTION 'every checklist item must be answered, and only those' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each(p_answers) a WHERE a.value NOT IN ('"pass"'::jsonb,'"fail"'::jsonb)) THEN
  RAISE EXCEPTION 'checklist answers are pass or fail' USING ERRCODE='22023'; END IF;
 d:=CASE WHEN p_qc_overall='pass' AND NOT EXISTS(SELECT 1 FROM jsonb_each(p_answers) a WHERE a.value='"fail"'::jsonb) THEN 'certified' ELSE 'failed' END;
 INSERT INTO public.mp_artwork_engineering_certifications(output_id,reviewer_id,decision,qc_report_sha256,qc_overall,tolerance_version,checklist_version,answers,notes)
 VALUES (o.id,v_actor,d,p_qc_report_sha256,p_qc_overall,tol.version,chk.version,p_answers,btrim(p_notes));
 PERFORM public.mp_generation_audit(o.job_id,NULL,'engineering-'||d,v_actor::text,jsonb_build_object('output',o.id,'qcReport',p_qc_report_sha256,
  'toleranceVersion',tol.version,'checklistVersion',chk.version));
 RETURN d;
END $$;

SELECT public.mp_revoke_all_clients(s) FROM unnest(ARRAY[
 'public.mp_reviewer_grant_guard()','public.mp_reviewer_grant_active(uuid,text)','public.mp_reviewer_grant_any_active(uuid)',
 'public.mp_provision_reviewer(uuid,text,text[],timestamptz)','public.mp_revoke_reviewer(uuid,text)',
 'public.mp_require_independent_reviewer()','public.mp_require_independent_reviewer(text)','public.mp_reviewer_still_independent(uuid)',
 'public.mp_qc_certify_control(text,integer,text,text)','public.mp_reviewer_certify_artwork(uuid,text,text,integer,integer,jsonb,text)']) s;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.mp_provision_reviewer(uuid,text,text[],timestamptz),public.mp_revoke_reviewer(uuid,text),
   public.mp_qc_certify_control(text,integer,text,text),
   public.mp_reviewer_certify_artwork(uuid,text,text,integer,integer,jsonb,text) TO authenticated;
 END IF;
END $$;
DROP FUNCTION IF EXISTS public.mp_revoke_all_clients(text);
COMMIT;
