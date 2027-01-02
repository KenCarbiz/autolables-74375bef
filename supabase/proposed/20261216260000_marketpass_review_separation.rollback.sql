-- PROPOSED rollback for 20261216260000_marketpass_review_separation.sql (supabase/proposed/20261216260000_marketpass_review_separation.sql).
-- Kept in supabase/proposed so that no tool applies it automatically. Apply by hand, only after the rollbacks of every later
-- migration. The whole file is one DO statement, so it runs in one transaction: a refusal or an error changes nothing.
-- Running it again, or on a database where the migration before it is absent, does nothing.
-- Rule:
--   refuses while a later migration is applied, and once any row is recorded in mp_artwork_business_approvals,
--   mp_artwork_engineering_certifications, mp_qc_control_versions.
-- Restores the previous definitions, copied from:
--   supabase/migrations/20261214110000_marketpass_generation_lifecycle.sql
--     mp_generation_review
DO $rb$
DECLARE found boolean; r text; t text;
BEGIN
 IF NOT (to_regclass('public.mp_plate_provenance') IS NOT NULL) THEN RAISE NOTICE 'nothing to roll back'; RETURN; END IF;
 IF EXISTS(SELECT 1 FROM pg_shdepend d JOIN pg_roles g ON g.oid=d.refobjid WHERE d.refclassid='pg_authid'::regclass AND g.rolname='mp_native_delivery_runtime' AND d.dbid=(SELECT oid FROM pg_database WHERE datname=current_database())) THEN RAISE EXCEPTION 'roll back 20270102110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_native_delivery_as_of()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101120000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_artwork_configuration_documents') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_photo_design_subject_guard()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217110000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_lineage_edges') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217100000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_reviewer_grants') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261216270000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_artwork_business_approvals') IS NOT NULL THEN
  LOCK TABLE public.mp_artwork_business_approvals IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_artwork_business_approvals)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_artwork_business_approvals; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_artwork_engineering_certifications') IS NOT NULL THEN
  LOCK TABLE public.mp_artwork_engineering_certifications IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_artwork_engineering_certifications)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_artwork_engineering_certifications; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_qc_control_versions') IS NOT NULL THEN
  LOCK TABLE public.mp_qc_control_versions IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_qc_control_versions)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_qc_control_versions; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;

 DROP TRIGGER IF EXISTS mp_artwork_output_approval_gate ON public.mp_generation_outputs;
 DROP FUNCTION IF EXISTS public.mp_qc_active_control(text);
 DROP TABLE IF EXISTS public.mp_artwork_business_approvals,
   public.mp_artwork_engineering_certifications,
   public.mp_qc_control_versions;
 DROP FUNCTION IF EXISTS public.mp_artwork_approval_blocker(uuid);
 DROP FUNCTION IF EXISTS public.mp_artwork_output_approval_gate();
 DROP FUNCTION IF EXISTS public.mp_business_decision_current(uuid,uuid);
 DROP FUNCTION IF EXISTS public.mp_generation_review_core(uuid,text,text);
 DROP FUNCTION IF EXISTS public.mp_owner_decide_artwork(uuid,text,text);
 DROP FUNCTION IF EXISTS public.mp_qc_approve_control(text,integer,text);
 DROP FUNCTION IF EXISTS public.mp_qc_body_sha(jsonb);
 DROP FUNCTION IF EXISTS public.mp_qc_certify_control(text,integer,text,text);
 DROP FUNCTION IF EXISTS public.mp_qc_control_for_review(text,integer);
 DROP FUNCTION IF EXISTS public.mp_qc_control_guard();
 DROP FUNCTION IF EXISTS public.mp_qc_control_shape(text,integer,jsonb);
 DROP FUNCTION IF EXISTS public.mp_qc_control_weakening(text,jsonb,jsonb);
 DROP FUNCTION IF EXISTS public.mp_qc_propose_control(text,jsonb,text,text);
 DROP FUNCTION IF EXISTS public.mp_qc_reject_control(text,integer,text);
 DROP FUNCTION IF EXISTS public.mp_require_independent_reviewer();
 DROP FUNCTION IF EXISTS public.mp_reviewer_certify_artwork(uuid,text,text,integer,integer,jsonb,text);
 DROP FUNCTION IF EXISTS public.mp_reviewer_still_independent(uuid);

CREATE OR REPLACE FUNCTION public.mp_generation_review(p_output uuid,p_decision text,p_notes text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_rev uuid; o public.mp_generation_outputs%ROWTYPE; v_owner uuid; prior public.mp_generation_outputs%ROWTYPE; gate text;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_rev:=public.mp_generation_require_reviewer();
 IF p_decision NOT IN ('approved','rejected') OR p_notes IS NULL OR length(trim(p_notes)) NOT BETWEEN 3 AND 512 THEN
  RAISE EXCEPTION 'decision and notes required' USING ERRCODE='22023';
 END IF;
 SELECT * INTO o FROM public.mp_generation_outputs WHERE id=p_output FOR UPDATE;
 IF NOT FOUND OR o.state<>'pending-review' THEN RETURN NULL; END IF;
 SELECT a.owner_id INTO v_owner FROM public.mp_generation_jobs j JOIN public.mp_generation_authorizations a ON a.id=j.authorization_id WHERE j.id=o.job_id;
 IF v_owner=v_rev THEN RAISE EXCEPTION 'review must be independent of the authorizing owner' USING ERRCODE='42501'; END IF;
 IF p_decision='approved' THEN
  gate:=public.mp_generation_spec_admissible(o.spec);
  IF gate<>'ok' THEN RAISE EXCEPTION 'artwork is no longer admissible: %',gate USING ERRCODE='55000'; END IF;
  IF public.mp_generation_digest_excluded(o.result_sha) OR public.mp_generation_digest_excluded(o.composition_sha) OR public.mp_generation_digest_excluded(o.background_sha)
    OR public.mp_generation_digest_excluded(o.vehicle_source_sha) OR public.mp_generation_digest_excluded(o.configuration_sha) THEN
   RAISE EXCEPTION 'artwork lineage is excluded' USING ERRCODE='55000';
  END IF;
  IF public.mp_generation_required_lineage(o.spec) IS DISTINCT FROM jsonb_build_object('configurationSha',o.configuration_sha,'vehicleSourceSha',o.vehicle_source_sha,
    'compositionSha',o.composition_sha,'backgroundSha',o.background_sha) THEN
   RAISE EXCEPTION 'artwork lineage no longer matches its slot and evidence' USING ERRCODE='55000';
  END IF;
  IF o.replaces IS NOT NULL THEN
   SELECT * INTO prior FROM public.mp_generation_outputs WHERE id=o.replaces FOR UPDATE;
   IF prior.state='approved' AND prior.slot_identity=o.slot_identity THEN
    UPDATE public.mp_generation_outputs SET state='retired',retired_reason='superseded by '||o.id::text WHERE id=prior.id;
    PERFORM public.mp_generation_audit(prior.job_id,NULL,'retire',v_rev::text,jsonb_build_object('output',prior.id,'supersededBy',o.id));
   END IF;
  END IF;
 END IF;
 UPDATE public.mp_generation_outputs SET state=p_decision,reviewed_by=v_rev,review_notes=trim(p_notes) WHERE id=o.id;
 IF p_decision='rejected' THEN
  INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES(o.result_sha,'rejected-result','review '||o.id::text) ON CONFLICT DO NOTHING;
 END IF;
 PERFORM public.mp_generation_audit(o.job_id,NULL,'review-'||p_decision,v_rev::text,jsonb_build_object('output',o.id,'notes',trim(p_notes)));
 RETURN p_decision;
END $$;
END
$rb$;
