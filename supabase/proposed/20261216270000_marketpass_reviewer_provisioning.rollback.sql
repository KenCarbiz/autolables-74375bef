-- PROPOSED rollback for 20261216270000_marketpass_reviewer_provisioning.sql (supabase/proposed/20261216270000_marketpass_reviewer_provisioning.sql).
-- Kept in supabase/proposed so that no tool applies it automatically. Apply by hand, only after the rollbacks of every later
-- migration. The whole file is one DO statement, so it runs in one transaction: a refusal or an error changes nothing.
-- Running it again, or on a database where the migration before it is absent, does nothing.
-- Rule:
--   refuses while a later migration is applied, and once any row is recorded in mp_reviewer_grants, and once
--   mp_artwork_engineering_certifications holds a value in a column the migration added, and once
--   mp_qc_control_versions holds a value in a column the migration added.
-- Restores the previous definitions, copied from:
--   supabase/proposed/20261216260000_marketpass_review_separation.sql
--     mp_artwork_approval_blocker, mp_generation_review, mp_owner_decide_artwork, mp_qc_approve_control,
--     mp_qc_certify_control, mp_qc_control_guard, mp_require_independent_reviewer, mp_reviewer_certify_artwork,
--     mp_reviewer_still_independent
DO $rb$
DECLARE found boolean; r text; t text;
BEGIN
 IF NOT (to_regclass('public.mp_qc_control_versions') IS NOT NULL) THEN RAISE NOTICE 'nothing to roll back'; RETURN; END IF;
 IF EXISTS(SELECT 1 FROM pg_shdepend d JOIN pg_roles g ON g.oid=d.refobjid WHERE d.refclassid='pg_authid'::regclass AND g.rolname='mp_native_delivery_runtime' AND d.dbid=(SELECT oid FROM pg_database WHERE datname=current_database())) THEN RAISE EXCEPTION 'roll back 20270102110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_native_delivery_as_of()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101120000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_artwork_configuration_documents') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_photo_design_subject_guard()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217110000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_lineage_edges') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217100000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_reviewer_grants') IS NOT NULL THEN
  LOCK TABLE public.mp_reviewer_grants IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_reviewer_grants)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_reviewer_grants; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.mp_artwork_engineering_certifications') AND attname='grant_id' AND NOT attisdropped) THEN
  LOCK TABLE public.mp_artwork_engineering_certifications IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_artwork_engineering_certifications WHERE grant_id IS NOT NULL)' INTO found;
  IF found THEN RAISE EXCEPTION 'recorded values exist in new columns of mp_artwork_engineering_certifications; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.mp_qc_control_versions') AND attname='certified_grant_id' AND NOT attisdropped) THEN
  LOCK TABLE public.mp_qc_control_versions IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_qc_control_versions WHERE certified_grant_id IS NOT NULL)' INTO found;
  IF found THEN RAISE EXCEPTION 'recorded values exist in new columns of mp_qc_control_versions; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;

 ALTER TABLE IF EXISTS public.mp_artwork_engineering_certifications DROP COLUMN IF EXISTS grant_id;
 ALTER TABLE IF EXISTS public.mp_qc_control_versions DROP COLUMN IF EXISTS certified_grant_id;
 DROP TABLE IF EXISTS public.mp_reviewer_grants;
 DROP FUNCTION IF EXISTS public.mp_provision_reviewer(uuid,text,text[],timestamp with time zone);
 DROP FUNCTION IF EXISTS public.mp_require_independent_reviewer(text);
 DROP FUNCTION IF EXISTS public.mp_reviewer_active_grant(uuid,text);
 DROP FUNCTION IF EXISTS public.mp_reviewer_certification_current(uuid,uuid,text);
 DROP FUNCTION IF EXISTS public.mp_reviewer_grant_active(uuid,text);
 DROP FUNCTION IF EXISTS public.mp_reviewer_grant_any_active(uuid);
 DROP FUNCTION IF EXISTS public.mp_reviewer_grant_guard();
 DROP FUNCTION IF EXISTS public.mp_revoke_reviewer(uuid,text);

CREATE OR REPLACE FUNCTION public.mp_artwork_approval_blocker(p_output uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c public.mp_artwork_engineering_certifications; b public.mp_artwork_business_approvals; v_owner uuid;
BEGIN
 SELECT * INTO c FROM public.mp_artwork_engineering_certifications WHERE output_id=p_output;
 IF NOT FOUND OR c.decision<>'certified' THEN RETURN 'not-engineering-certified'; END IF;
 IF c.tolerance_version IS DISTINCT FROM (public.mp_qc_active_control('tolerances')).version
    OR c.checklist_version IS DISTINCT FROM (public.mp_qc_active_control('acceptance-checklist')).version THEN RETURN 'certified-under-superseded-qc-version'; END IF;
 IF NOT public.mp_reviewer_still_independent(c.reviewer_id) THEN RETURN 'certifier-no-longer-independent'; END IF;
 SELECT * INTO b FROM public.mp_artwork_business_approvals WHERE output_id=p_output;
 IF NOT FOUND OR b.decision<>'approved' THEN RETURN 'not-business-approved'; END IF;
 IF b.approver_id=c.reviewer_id THEN RETURN 'approver-is-certifier'; END IF;
 SELECT a.owner_id INTO v_owner FROM public.mp_generation_outputs o JOIN public.mp_generation_jobs j ON j.id=o.job_id
  JOIN public.mp_generation_authorizations a ON a.id=j.authorization_id WHERE o.id=p_output;
 IF NOT public.mp_business_decision_current(b.approver_id,v_owner) THEN RETURN 'business-decision-not-current'; END IF;
 RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_review(p_output uuid,p_decision text,p_notes text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_decision='approved' THEN
  PERFORM public.mp_require_independent_reviewer();
  IF public.mp_artwork_approval_blocker(p_output) IS NOT NULL THEN
   RAISE EXCEPTION 'approval needs engineering certification and the business approval (%)',public.mp_artwork_approval_blocker(p_output) USING ERRCODE='55000'; END IF;
 END IF;
 RETURN public.mp_generation_review_core(p_output,p_decision,p_notes);
END $$;

CREATE OR REPLACE FUNCTION public.mp_owner_decide_artwork(p_output uuid,p_decision text,p_notes text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); c public.mp_artwork_engineering_certifications; v_owner uuid; o public.mp_generation_outputs; m text;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 IF p_decision NOT IN ('approved','rejected') THEN RAISE EXCEPTION 'decision is approved or rejected' USING ERRCODE='22023'; END IF;
 SELECT * INTO o FROM public.mp_generation_outputs WHERE id=p_output FOR UPDATE;
 IF NOT FOUND OR o.state<>'pending-review' THEN RAISE EXCEPTION 'output is not awaiting review' USING ERRCODE='55000'; END IF;
 SELECT * INTO c FROM public.mp_artwork_engineering_certifications WHERE output_id=p_output;
 IF NOT FOUND THEN RAISE EXCEPTION 'engineering certification comes first' USING ERRCODE='55000'; END IF;
 IF p_decision='approved' AND c.decision<>'certified' THEN RAISE EXCEPTION 'artwork that failed engineering certification cannot be approved' USING ERRCODE='55000'; END IF;
 IF p_decision='approved' AND (c.tolerance_version IS DISTINCT FROM (public.mp_qc_active_control('tolerances')).version
    OR c.checklist_version IS DISTINCT FROM (public.mp_qc_active_control('acceptance-checklist')).version) THEN
  RAISE EXCEPTION 'the certification was made under superseded QC versions; recertify' USING ERRCODE='55000'; END IF;
 IF p_decision='approved' AND NOT public.mp_reviewer_still_independent(c.reviewer_id) THEN
  RAISE EXCEPTION 'the certifier is no longer an independent reviewer' USING ERRCODE='42501'; END IF;
 IF v_actor=c.reviewer_id THEN RAISE EXCEPTION 'the certifier cannot make the business decision' USING ERRCODE='42501'; END IF;
 SELECT a.owner_id INTO v_owner FROM public.mp_generation_jobs j JOIN public.mp_generation_authorizations a ON a.id=j.authorization_id WHERE j.id=o.job_id;
 m:=public.mp_business_approval(v_owner,v_actor);
 INSERT INTO public.mp_artwork_business_approvals(output_id,approver_id,decision,approval_mode,notes) VALUES (p_output,v_actor,p_decision,m,btrim(p_notes));
 PERFORM public.mp_generation_audit(o.job_id,NULL,'business-'||p_decision,v_actor::text,jsonb_build_object('output',o.id,'mode',m));
 RETURN m;
END $$;

CREATE OR REPLACE FUNCTION public.mp_qc_approve_control(p_kind text,p_version integer,p_body_sha256 text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); c public.mp_qc_control_versions; m text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-qc-control:'||coalesce(p_kind,''),0));
 SELECT * INTO c FROM public.mp_qc_control_versions WHERE kind=p_kind AND version=p_version AND status='certified' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'no certified version to approve' USING ERRCODE='55000'; END IF;
 IF c.body_sha256 IS DISTINCT FROM p_body_sha256 THEN RAISE EXCEPTION 'the approved body is not the certified body' USING ERRCODE='22023'; END IF;
 m:=public.mp_business_approval(c.proposed_by,v_actor);
 IF v_actor=c.certified_by THEN RAISE EXCEPTION 'the certifier cannot approve' USING ERRCODE='42501'; END IF;
 IF NOT public.mp_reviewer_still_independent(c.certified_by) THEN RAISE EXCEPTION 'the certifier is no longer an independent reviewer' USING ERRCODE='42501'; END IF;
 UPDATE public.mp_qc_control_versions SET status='approved',approved_by=v_actor,approved_at=clock_timestamp(),approval_mode=m WHERE id=c.id;
 RETURN m;
END $$;

CREATE OR REPLACE FUNCTION public.mp_qc_certify_control(p_kind text,p_version integer,p_body_sha256 text,p_evidence_sha256 text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_require_independent_reviewer(); c public.mp_qc_control_versions;
BEGIN
 SELECT * INTO c FROM public.mp_qc_control_versions WHERE kind=p_kind AND version=p_version AND status='proposed' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'no open proposal for this version' USING ERRCODE='55000'; END IF;
 IF c.body_sha256 IS DISTINCT FROM p_body_sha256 THEN RAISE EXCEPTION 'the reviewed body is not the proposed body' USING ERRCODE='22023'; END IF;
 IF c.proposed_by=v_actor THEN RAISE EXCEPTION 'the proposer cannot certify' USING ERRCODE='42501'; END IF;
 UPDATE public.mp_qc_control_versions SET status='certified',certified_by=v_actor,certified_at=clock_timestamp(),certification_evidence_sha256=p_evidence_sha256
  WHERE id=c.id;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_qc_control_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE cur public.mp_qc_control_versions; why text;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'QC control versions are append-only' USING ERRCODE='42501'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'proposed' OR NEW.certified_by IS NOT NULL OR NEW.approved_by IS NOT NULL OR NEW.rejected_by IS NOT NULL THEN
   RAISE EXCEPTION 'a QC control version starts as a proposal' USING ERRCODE='42501'; END IF;
 ELSE
  IF (to_jsonb(NEW)-'status'-'certified_by'-'certified_at'-'certification_evidence_sha256'-'approved_by'-'approved_at'-'approval_mode'-'rejected_by'-'rejected_at'-'rejected_reason')
     IS DISTINCT FROM (to_jsonb(OLD)-'status'-'certified_by'-'certified_at'-'certification_evidence_sha256'-'approved_by'-'approved_at'-'approval_mode'-'rejected_by'-'rejected_at'-'rejected_reason')
   OR NOT ((OLD.status='proposed' AND NEW.status IN ('certified','rejected')) OR (OLD.status='certified' AND NEW.status IN ('approved','rejected')))
   OR (OLD.certified_by IS NOT NULL AND (NEW.certified_by IS DISTINCT FROM OLD.certified_by OR NEW.certification_evidence_sha256 IS DISTINCT FROM OLD.certification_evidence_sha256)) THEN
   RAISE EXCEPTION 'QC control versions only move forward through their states' USING ERRCODE='42501'; END IF;
 END IF;
 IF NEW.body_sha256<>public.mp_qc_body_sha(NEW.body) THEN RAISE EXCEPTION 'body digest mismatch' USING ERRCODE='22023'; END IF;
 why:=public.mp_qc_control_shape(NEW.kind,NEW.version,NEW.body);
 IF why IS NOT NULL THEN RAISE EXCEPTION 'invalid QC control: %',why USING ERRCODE='22023'; END IF;
 IF NEW.status IN ('proposed','approved') THEN
  cur:=public.mp_qc_active_control(NEW.kind);
  IF NEW.version<>coalesce(cur.version,0)+1 THEN RAISE EXCEPTION 'a QC control version follows the approved one directly' USING ERRCODE='22023'; END IF;
  why:=public.mp_qc_control_weakening(NEW.kind,cur.body,NEW.body);
  IF why IS NOT NULL THEN RAISE EXCEPTION 'QC controls are never weakened: %',why USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.mp_require_independent_reviewer() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v uuid:=(SELECT auth.uid());
BEGIN
 IF v IS NULL OR NOT EXISTS(SELECT 1 FROM public.mp_generation_reviewers r WHERE r.user_id=v) THEN
  RAISE EXCEPTION 'an independent reviewer is required' USING ERRCODE='42501'; END IF;
 IF public.has_role(v,'admin'::public.app_role) IS TRUE OR v IS NOT DISTINCT FROM public.mp_platform_owner()
    OR EXISTS(SELECT 1 FROM public.mp_generation_owners o WHERE o.user_id=v) THEN
  RAISE EXCEPTION 'an engineering reviewer cannot hold a business role' USING ERRCODE='42501'; END IF;
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.mp_reviewer_certify_artwork(p_output uuid,p_qc_report_sha256 text,p_qc_overall text,
 p_tolerance_version integer,p_checklist_version integer,p_answers jsonb,p_notes text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_require_independent_reviewer(); o public.mp_generation_outputs; v_owner uuid;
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

CREATE OR REPLACE FUNCTION public.mp_reviewer_still_independent(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_user IS NOT NULL AND EXISTS(SELECT 1 FROM public.mp_generation_reviewers r WHERE r.user_id=p_user)
  AND public.has_role(p_user,'admin'::public.app_role) IS NOT TRUE AND p_user IS DISTINCT FROM public.mp_platform_owner()
  AND NOT EXISTS(SELECT 1 FROM public.mp_generation_owners o WHERE o.user_id=p_user) $$;
END
$rb$;
