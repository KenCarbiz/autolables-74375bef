-- PROPOSED ONLY: scratch certification, never a hosted migration until Ken
-- authorizes it. Applies after 20261215250000_marketpass_charge_settlement.
--
-- Separates the two decisions on generated artwork and versions the quality
-- controls they rely on:
--  * engineering certification: an independent reviewer (in
--    mp_generation_reviewers, not a Super Admin, not the platform owner, not the
--    authorizing owner) certifies an output against the QC report and every item
--    of the approved real-render acceptance checklist, under the approved QC
--    tolerance version;
--  * business approval: the owner (single-owner policy) or a second Super Admin
--    (two-admin policy) approves the certified artwork. Neither role can make
--    the other's record, and an output becomes approved only with both;
--  * QC controls (tolerances and the acceptance checklist) are versioned rows:
--    proposed by a Super Admin, certified by an independent reviewer, approved
--    by the business approver, append-only, and never weaker than the version
--    they replace.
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

-- Versioned QC controls.
CREATE TABLE IF NOT EXISTS public.mp_qc_control_versions (
 id bigserial PRIMARY KEY,
 kind text NOT NULL CHECK (kind IN ('tolerances','acceptance-checklist')),
 version integer NOT NULL CHECK (version>=1),
 body jsonb NOT NULL,
 body_sha256 text NOT NULL CHECK (body_sha256 ~ '^[a-f0-9]{64}$'),
 source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 512),
 status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','certified','approved','rejected')),
 proposed_by uuid NOT NULL, proposed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 certified_by uuid, certified_at timestamptz, certification_evidence_sha256 text CHECK (certification_evidence_sha256 ~ '^[a-f0-9]{64}$'),
 approved_by uuid, approved_at timestamptz, approval_mode text CHECK (approval_mode IN ('single-owner','two-admin')),
 rejected_by uuid, rejected_at timestamptz,
 CHECK (certified_by IS NULL OR certified_by<>proposed_by),
 CHECK (approved_by IS NULL OR (approved_by<>certified_by AND approval_mode IS NOT NULL)),
 CHECK (status<>'certified' OR (certified_by IS NOT NULL AND certification_evidence_sha256 IS NOT NULL AND approved_by IS NULL)),
 CHECK (status<>'approved' OR (certified_by IS NOT NULL AND approved_by IS NOT NULL)),
 CHECK ((status='rejected')=(rejected_by IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_qc_control_one_version ON public.mp_qc_control_versions(kind,version) WHERE status<>'rejected';
CREATE UNIQUE INDEX IF NOT EXISTS mp_qc_control_one_open ON public.mp_qc_control_versions(kind) WHERE status IN ('proposed','certified');
ALTER TABLE public.mp_qc_control_versions ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.mp_qc_body_sha(p_body jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$ SELECT encode(sha256(convert_to(p_body::text,'UTF8')),'hex') $$;

-- The approved version in force for a kind.
CREATE OR REPLACE FUNCTION public.mp_qc_active_control(p_kind text) RETURNS public.mp_qc_control_versions
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM public.mp_qc_control_versions WHERE kind=p_kind AND status='approved' ORDER BY version DESC LIMIT 1 $$;

-- Shape of a control body; NULL when valid, otherwise the reason.
CREATE OR REPLACE FUNCTION public.mp_qc_control_shape(p_kind text,p_version integer,p_body jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE e jsonb; names text[]:='{}';
BEGIN
 IF jsonb_typeof(p_body)<>'object' OR (p_body->>'version') IS DISTINCT FROM p_version::text THEN RETURN 'version mismatch'; END IF;
 IF p_kind='tolerances' THEN
  IF p_body->>'schema' IS DISTINCT FROM 'mp-image-qc-tolerances-v1' OR jsonb_typeof(p_body->'tolerances')<>'array'
     OR jsonb_array_length(p_body->'tolerances')=0 THEN RETURN 'tolerance profile schema'; END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_body->'tolerances') LOOP
   IF jsonb_typeof(e)<>'object' OR jsonb_typeof(e->'name')<>'string' OR (e->>'name') !~ '^[A-Z][A-Z0-9_]{1,63}$'
      OR jsonb_typeof(e->'value')<>'number' OR jsonb_typeof(e->'unit')<>'string' OR (e->>'direction') NOT IN ('max','min')
      OR jsonb_typeof(e->'meaning')<>'string' OR length(e->>'meaning') NOT BETWEEN 3 AND 256 THEN RETURN 'tolerance entry'; END IF;
   IF e->>'name'=ANY(names) THEN RETURN 'duplicate tolerance '||(e->>'name'); END IF;
   names:=names||(e->>'name');
  END LOOP;
  IF p_body ? 'fixed_parameters' AND jsonb_typeof(p_body->'fixed_parameters')<>'array' THEN RETURN 'fixed parameters'; END IF;
 ELSE
  IF p_body->>'schema' IS DISTINCT FROM 'mp-real-render-acceptance-checklist-v1' OR jsonb_typeof(p_body->'items')<>'array'
     OR jsonb_array_length(p_body->'items')=0 THEN RETURN 'checklist schema'; END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_body->'items') LOOP
   IF jsonb_typeof(e)<>'object' OR (e->>'id') !~ '^[a-z0-9][a-z0-9-]{2,63}$' OR jsonb_typeof(e->'area')<>'string'
      OR jsonb_typeof(e->'requirement')<>'string' OR length(e->>'requirement') NOT BETWEEN 10 AND 1024
      OR jsonb_typeof(e->'evidence')<>'string' THEN RETURN 'checklist item'; END IF;
   IF e->>'id'=ANY(names) THEN RETURN 'duplicate checklist item '||(e->>'id'); END IF;
   names:=names||(e->>'id');
  END LOOP;
 END IF;
 RETURN NULL;
END $$;

-- A new version may only tighten: the same tolerances with the same units and
-- directions, each value equal or stricter; or every existing checklist item
-- kept word for word, items only added. NULL when not weaker.
CREATE OR REPLACE FUNCTION public.mp_qc_control_weakening(p_kind text,p_old jsonb,p_new jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE o jsonb; n jsonb;
BEGIN
 IF p_old IS NULL THEN RETURN NULL; END IF;
 IF p_kind='tolerances' THEN
  IF (SELECT array_agg(x->>'name' ORDER BY x->>'name') FROM jsonb_array_elements(p_old->'tolerances') x)
     IS DISTINCT FROM (SELECT array_agg(x->>'name' ORDER BY x->>'name') FROM jsonb_array_elements(p_new->'tolerances') x) THEN
   RETURN 'tolerance names changed'; END IF;
  FOR o IN SELECT * FROM jsonb_array_elements(p_old->'tolerances') LOOP
   SELECT x INTO n FROM jsonb_array_elements(p_new->'tolerances') x WHERE x->>'name'=o->>'name';
   IF n->>'unit' IS DISTINCT FROM o->>'unit' OR n->>'direction' IS DISTINCT FROM o->>'direction' THEN RETURN 'unit or direction changed: '||(o->>'name'); END IF;
   IF (o->>'direction'='max' AND (n->>'value')::numeric>(o->>'value')::numeric)
      OR (o->>'direction'='min' AND (n->>'value')::numeric<(o->>'value')::numeric) THEN RETURN 'weakens '||(o->>'name'); END IF;
  END LOOP;
  -- Fixed parameters (search grids, mask levels, size limits) carry no
  -- direction, so they never change between versions.
  IF (p_new->'fixed_parameters') IS DISTINCT FROM (p_old->'fixed_parameters') THEN RETURN 'fixed parameters changed'; END IF;
 ELSE
  FOR o IN SELECT * FROM jsonb_array_elements(p_old->'items') LOOP
   SELECT x INTO n FROM jsonb_array_elements(p_new->'items') x WHERE x->>'id'=o->>'id';
   IF n IS NULL THEN RETURN 'removes checklist item '||(o->>'id'); END IF;
   IF n IS DISTINCT FROM o THEN RETURN 'changes checklist item '||(o->>'id'); END IF;
  END LOOP;
 END IF;
 RETURN NULL;
END $$;

-- Every row change is a permitted transition; nothing is deleted or rewritten.
CREATE OR REPLACE FUNCTION public.mp_qc_control_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE cur public.mp_qc_control_versions; why text;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'QC control versions are append-only' USING ERRCODE='42501'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'proposed' OR NEW.certified_by IS NOT NULL OR NEW.approved_by IS NOT NULL OR NEW.rejected_by IS NOT NULL THEN
   RAISE EXCEPTION 'a QC control version starts as a proposal' USING ERRCODE='42501'; END IF;
 ELSE
  IF (to_jsonb(NEW)-'status'-'certified_by'-'certified_at'-'certification_evidence_sha256'-'approved_by'-'approved_at'-'approval_mode'-'rejected_by'-'rejected_at')
     IS DISTINCT FROM (to_jsonb(OLD)-'status'-'certified_by'-'certified_at'-'certification_evidence_sha256'-'approved_by'-'approved_at'-'approval_mode'-'rejected_by'-'rejected_at')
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
DROP TRIGGER IF EXISTS mp_qc_control_guard ON public.mp_qc_control_versions;
CREATE TRIGGER mp_qc_control_guard BEFORE INSERT OR UPDATE OR DELETE ON public.mp_qc_control_versions
 FOR EACH ROW EXECUTE FUNCTION public.mp_qc_control_guard();
DROP TRIGGER IF EXISTS mp_qc_control_no_truncate ON public.mp_qc_control_versions;
CREATE TRIGGER mp_qc_control_no_truncate BEFORE TRUNCATE ON public.mp_qc_control_versions
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_photo_evidence_immutable();

-- An independent reviewer: listed as a reviewer, and neither a Super Admin nor
-- the platform owner. Engineering certification is never a business role.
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

CREATE OR REPLACE FUNCTION public.mp_qc_propose_control(p_kind text,p_body jsonb,p_source_sha256 text,p_reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v integer;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-qc-control:'||coalesce(p_kind,''),0));
 v:=coalesce((public.mp_qc_active_control(p_kind)).version,0)+1;
 INSERT INTO public.mp_qc_control_versions(kind,version,body,body_sha256,source_sha256,reason,proposed_by)
 VALUES (p_kind,v,p_body,public.mp_qc_body_sha(p_body),p_source_sha256,btrim(p_reason),v_actor);
 RETURN v;
END $$;

-- The reviewer names the digest of the body reviewed, so what is certified is
-- exactly what was read.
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
 UPDATE public.mp_qc_control_versions SET status='approved',approved_by=v_actor,approved_at=clock_timestamp(),approval_mode=m WHERE id=c.id;
 RETURN m;
END $$;

CREATE OR REPLACE FUNCTION public.mp_qc_reject_control(p_kind text,p_version integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid());
BEGIN
 IF v_actor IS NULL OR NOT (public.has_role(v_actor,'admin'::public.app_role) IS TRUE OR EXISTS(SELECT 1 FROM public.mp_generation_reviewers r WHERE r.user_id=v_actor)) THEN
  RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 UPDATE public.mp_qc_control_versions SET status='rejected',rejected_by=v_actor,rejected_at=clock_timestamp()
  WHERE kind=p_kind AND version=p_version AND status IN ('proposed','certified');
 RETURN FOUND;
END $$;

-- Engineering certification and business approval of one generated output.
CREATE TABLE IF NOT EXISTS public.mp_artwork_engineering_certifications (
 output_id uuid PRIMARY KEY REFERENCES public.mp_generation_outputs(id),
 reviewer_id uuid NOT NULL,
 decision text NOT NULL CHECK (decision IN ('certified','failed')),
 qc_report_sha256 text NOT NULL CHECK (qc_report_sha256 ~ '^[a-f0-9]{64}$'),
 qc_overall text NOT NULL CHECK (qc_overall IN ('pass','fail','hold')),
 tolerance_version integer NOT NULL, checklist_version integer NOT NULL,
 answers jsonb NOT NULL CHECK (jsonb_typeof(answers)='object'),
 notes text NOT NULL CHECK (length(btrim(notes)) BETWEEN 3 AND 1024),
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (decision<>'certified' OR qc_overall='pass')
);
CREATE TABLE IF NOT EXISTS public.mp_artwork_business_approvals (
 output_id uuid PRIMARY KEY REFERENCES public.mp_artwork_engineering_certifications(output_id),
 approver_id uuid NOT NULL,
 decision text NOT NULL CHECK (decision IN ('approved','rejected')),
 approval_mode text NOT NULL CHECK (approval_mode IN ('single-owner','two-admin')),
 notes text NOT NULL CHECK (length(btrim(notes)) BETWEEN 3 AND 1024),
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.mp_artwork_engineering_certifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_artwork_business_approvals ENABLE ROW LEVEL SECURITY;
DO $$ DECLARE t text; r text; BEGIN
 FOREACH t IN ARRAY ARRAY['mp_qc_control_versions','mp_artwork_engineering_certifications','mp_artwork_business_approvals'] LOOP
  EXECUTE 'REVOKE ALL ON public.'||t||' FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE 'REVOKE ALL ON public.'||t||' FROM '||r; END IF;
  END LOOP;
 END LOOP;
END $$;
DROP TRIGGER IF EXISTS mp_artwork_certifications_immutable ON public.mp_artwork_engineering_certifications;
CREATE TRIGGER mp_artwork_certifications_immutable BEFORE UPDATE OR DELETE ON public.mp_artwork_engineering_certifications
 FOR EACH ROW EXECUTE FUNCTION public.mp_photo_evidence_immutable();
DROP TRIGGER IF EXISTS mp_artwork_certifications_no_truncate ON public.mp_artwork_engineering_certifications;
CREATE TRIGGER mp_artwork_certifications_no_truncate BEFORE TRUNCATE ON public.mp_artwork_engineering_certifications
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_photo_evidence_immutable();
DROP TRIGGER IF EXISTS mp_artwork_approvals_immutable ON public.mp_artwork_business_approvals;
CREATE TRIGGER mp_artwork_approvals_immutable BEFORE UPDATE OR DELETE ON public.mp_artwork_business_approvals
 FOR EACH ROW EXECUTE FUNCTION public.mp_photo_evidence_immutable();
DROP TRIGGER IF EXISTS mp_artwork_approvals_no_truncate ON public.mp_artwork_business_approvals;
CREATE TRIGGER mp_artwork_approvals_no_truncate BEFORE TRUNCATE ON public.mp_artwork_business_approvals
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_photo_evidence_immutable();

CREATE OR REPLACE FUNCTION public.mp_reviewer_certify_artwork(p_output uuid,p_qc_report_sha256 text,p_qc_overall text,
 p_tolerance_version integer,p_checklist_version integer,p_answers jsonb,p_notes text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_require_independent_reviewer(); o public.mp_generation_outputs; v_owner uuid;
 tol public.mp_qc_control_versions; chk public.mp_qc_control_versions; ids text[]; keys text[]; d text;
BEGIN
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

-- The business decision on certified artwork: the owner under the single-owner
-- policy, a second Super Admin under the two-admin policy. Never the certifier.
CREATE OR REPLACE FUNCTION public.mp_owner_decide_artwork(p_output uuid,p_decision text,p_notes text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); c public.mp_artwork_engineering_certifications; v_owner uuid; o public.mp_generation_outputs; m text;
BEGIN
 IF p_decision NOT IN ('approved','rejected') THEN RAISE EXCEPTION 'decision is approved or rejected' USING ERRCODE='22023'; END IF;
 SELECT * INTO o FROM public.mp_generation_outputs WHERE id=p_output FOR UPDATE;
 IF NOT FOUND OR o.state<>'pending-review' THEN RAISE EXCEPTION 'output is not awaiting review' USING ERRCODE='55000'; END IF;
 SELECT * INTO c FROM public.mp_artwork_engineering_certifications WHERE output_id=p_output;
 IF NOT FOUND THEN RAISE EXCEPTION 'engineering certification comes first' USING ERRCODE='55000'; END IF;
 IF p_decision='approved' AND c.decision<>'certified' THEN RAISE EXCEPTION 'artwork that failed engineering certification cannot be approved' USING ERRCODE='55000'; END IF;
 IF v_actor=c.reviewer_id THEN RAISE EXCEPTION 'the certifier cannot make the business decision' USING ERRCODE='42501'; END IF;
 SELECT a.owner_id INTO v_owner FROM public.mp_generation_jobs j JOIN public.mp_generation_authorizations a ON a.id=j.authorization_id WHERE j.id=o.job_id;
 m:=public.mp_business_approval(v_owner,v_actor);
 INSERT INTO public.mp_artwork_business_approvals(output_id,approver_id,decision,approval_mode,notes) VALUES (p_output,v_actor,p_decision,m,btrim(p_notes));
 PERFORM public.mp_generation_audit(o.job_id,NULL,'business-'||p_decision,v_actor::text,jsonb_build_object('output',o.id,'mode',m));
 RETURN m;
END $$;

-- The output state change stays with the reviewer path, and approval now needs
-- both records. Rejection needs neither: refusing artwork is always allowed.
DO $$ BEGIN
 IF to_regprocedure('public.mp_generation_review_core(uuid,text,text)') IS NULL THEN
  ALTER FUNCTION public.mp_generation_review(uuid,text,text) RENAME TO mp_generation_review_core;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.mp_generation_review(p_output uuid,p_decision text,p_notes text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_decision='approved' THEN
  PERFORM public.mp_require_independent_reviewer();
  IF NOT EXISTS(SELECT 1 FROM public.mp_artwork_engineering_certifications c JOIN public.mp_artwork_business_approvals b ON b.output_id=c.output_id
     WHERE c.output_id=p_output AND c.decision='certified' AND b.decision='approved') THEN
   RAISE EXCEPTION 'approval needs engineering certification and the business approval' USING ERRCODE='55000'; END IF;
 END IF;
 RETURN public.mp_generation_review_core(p_output,p_decision,p_notes);
END $$;

SELECT public.mp_revoke_all_clients(s) FROM unnest(ARRAY[
 'public.mp_qc_body_sha(jsonb)','public.mp_qc_active_control(text)','public.mp_qc_control_shape(text,integer,jsonb)',
 'public.mp_qc_control_weakening(text,jsonb,jsonb)','public.mp_qc_control_guard()','public.mp_require_independent_reviewer()',
 'public.mp_qc_propose_control(text,jsonb,text,text)','public.mp_qc_certify_control(text,integer,text,text)',
 'public.mp_qc_approve_control(text,integer,text)','public.mp_qc_reject_control(text,integer)',
 'public.mp_reviewer_certify_artwork(uuid,text,text,integer,integer,jsonb,text)','public.mp_owner_decide_artwork(uuid,text,text)',
 'public.mp_generation_review(uuid,text,text)','public.mp_generation_review_core(uuid,text,text)']) s;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.mp_qc_propose_control(text,jsonb,text,text),public.mp_qc_certify_control(text,integer,text,text),
   public.mp_qc_approve_control(text,integer,text),public.mp_qc_reject_control(text,integer),
   public.mp_reviewer_certify_artwork(uuid,text,text,integer,integer,jsonb,text),public.mp_owner_decide_artwork(uuid,text,text),
   public.mp_generation_review(uuid,text,text) TO authenticated;
 END IF;
END $$;
COMMIT;
