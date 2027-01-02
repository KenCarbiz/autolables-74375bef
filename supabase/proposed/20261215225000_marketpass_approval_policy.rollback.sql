-- PROPOSED rollback for 20261215225000_marketpass_approval_policy.sql (supabase/proposed/20261215225000_marketpass_approval_policy.sql).
-- Kept in supabase/proposed so that no tool applies it automatically. Apply by hand, only after the rollbacks of every later
-- migration. The whole file is one DO statement, so it runs in one transaction: a refusal or an error changes nothing.
-- Running it again, or on a database where the migration before it is absent, does nothing.
-- Rule:
--   refuses while a later migration is applied, and once any row is recorded in mp_approval_policy_changes,
--   mp_generation_authorization_approvals, mp_generation_evidence_reviews, mp_owner_activation_challenges,
--   mp_platform_owner_designations, mp_platform_owner_handovers.
-- Restores the previous definitions, copied from:
--   supabase/migrations/20261215100000_marketpass_consolidated_authority.sql
--     mp_admin_camera_evidence, mp_admin_review_camera_evidence
DO $rb$
DECLARE found boolean; r text; t text;
BEGIN
 IF NOT (to_regclass('public.mp_photographic_design_revisions') IS NOT NULL) THEN RAISE NOTICE 'nothing to roll back'; RETURN; END IF;
 IF EXISTS(SELECT 1 FROM pg_shdepend d JOIN pg_roles g ON g.oid=d.refobjid WHERE d.refclassid='pg_authid'::regclass AND g.rolname='mp_native_delivery_runtime' AND d.dbid=(SELECT oid FROM pg_database WHERE datname=current_database())) THEN RAISE EXCEPTION 'roll back 20270102110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_native_delivery_as_of()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101120000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_artwork_configuration_documents') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_photo_design_subject_guard()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217110000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_lineage_edges') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217100000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_reviewer_grants') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261216270000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_qc_control_versions') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261216260000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_charge_settlements') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215250000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_plate_provenance') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215240000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_destination_activations') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215230000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_approval_policy_changes') IS NOT NULL THEN
  LOCK TABLE public.mp_approval_policy_changes IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_approval_policy_changes)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_approval_policy_changes; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_authorization_approvals') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_authorization_approvals IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_authorization_approvals)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_authorization_approvals; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_evidence_reviews') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_evidence_reviews IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_evidence_reviews)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_evidence_reviews; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_owner_activation_challenges') IS NOT NULL THEN
  LOCK TABLE public.mp_owner_activation_challenges IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_owner_activation_challenges)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_owner_activation_challenges; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_platform_owner_designations') IS NOT NULL THEN
  LOCK TABLE public.mp_platform_owner_designations IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_platform_owner_designations)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_platform_owner_designations; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_platform_owner_handovers') IS NOT NULL THEN
  LOCK TABLE public.mp_platform_owner_handovers IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_platform_owner_handovers)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_platform_owner_handovers; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;

 DROP TRIGGER IF EXISTS mp_generation_budget_approval_record ON public.mp_generation_authorizations;
 DROP TRIGGER IF EXISTS mp_generation_budget_policy_gate ON public.mp_generation_authorizations;
 DROP TABLE IF EXISTS public.mp_approval_policy_changes,
   public.mp_generation_authorization_approvals,
   public.mp_generation_evidence_reviews,
   public.mp_owner_activation_challenges,
   public.mp_platform_owner_designations,
   public.mp_platform_owner_handovers;
 DROP FUNCTION IF EXISTS public.mp_admin_approval_policy();
 DROP FUNCTION IF EXISTS public.mp_admin_decide_policy_change(bigint,text);
 DROP FUNCTION IF EXISTS public.mp_admin_release_generation_budget(uuid);
 DROP FUNCTION IF EXISTS public.mp_approval_mode();
 DROP FUNCTION IF EXISTS public.mp_business_approval(uuid,uuid);
 DROP FUNCTION IF EXISTS public.mp_generation_budget_approval_record();
 DROP FUNCTION IF EXISTS public.mp_generation_budget_policy_gate();
 DROP FUNCTION IF EXISTS public.mp_generation_evidence_reviewed(jsonb);
 DROP FUNCTION IF EXISTS public.mp_owner_activation_challenge(text);
 DROP FUNCTION IF EXISTS public.mp_owner_consent_handover(uuid);
 DROP FUNCTION IF EXISTS public.mp_owner_set_approval_policy(text,text);
 DROP FUNCTION IF EXISTS public.mp_platform_designate_owner(uuid,text);
 DROP FUNCTION IF EXISTS public.mp_platform_owner();
 DROP FUNCTION IF EXISTS public.mp_policy_change_guard();
 DROP FUNCTION IF EXISTS public.mp_review_generation_evidence(text,text);
 DROP FUNCTION IF EXISTS public.mp_review_generation_evidence_queue();
 DROP FUNCTION IF EXISTS public.mp_single_owner_decision_guard();

CREATE OR REPLACE FUNCTION public.mp_admin_camera_evidence() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super();
BEGIN
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',k.id,'wheels',k.wheels,'revision',k.revision::text,'calibration',k.calibration,
   'geometryFingerprint',public.mp_composition_camera_geometry_fingerprint(k.id),
   'calibrationFingerprint',public.mp_composition_camera_fingerprint(k.id),
   'evidence',(SELECT jsonb_build_object('status',e.status,'evidenceRef',e.evidence_ref,'evidenceSha256',e.evidence_sha256,
      'editorId',e.editor_id,'submittedBy',e.submitted_by,'reviewedBy',e.reviewed_by,'reviewedAt',e.reviewed_at)
     FROM public.mp_composition_camera_evidence e WHERE e.camera_profile=k.id AND e.revision=k.revision),
   'missing',to_jsonb(array_remove(ARRAY[
     CASE WHEN k.calibration<>'calibrated' THEN 'measured-geometry' END,
     CASE WHEN NOT EXISTS(SELECT 1 FROM public.mp_composition_camera_evidence e WHERE e.camera_profile=k.id AND e.revision=k.revision) THEN 'evidence' END,
     CASE WHEN public.mp_composition_camera_fingerprint(k.id) IS NULL THEN 'independent-review' END],NULL))) ORDER BY k.id),'[]'::jsonb)
  FROM public.mp_composition_camera_profiles k);
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_review_camera_evidence(p_profile text,p_expected bigint,p_geometry_fingerprint text,p_decision text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
 k public.mp_composition_camera_profiles%ROWTYPE; e public.mp_composition_camera_evidence%ROWTYPE; n public.mp_composition_camera_evidence%ROWTYPE;
BEGIN
 IF p_profile IS NULL OR p_expected IS NULL OR p_decision IS NULL OR p_decision NOT IN ('approved','rejected') THEN
  RAISE EXCEPTION 'invalid camera evidence decision' USING ERRCODE='22023';
 END IF;
 SELECT * INTO k FROM public.mp_composition_camera_profiles WHERE id=p_profile FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown camera profile' USING ERRCODE='22023'; END IF;
 IF k.revision<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 SELECT * INTO e FROM public.mp_composition_camera_evidence WHERE camera_profile=p_profile AND revision=k.revision FOR UPDATE;
 IF NOT FOUND OR e.status<>'pending' THEN RAISE EXCEPTION 'no pending evidence for revision % of %',k.revision,p_profile USING ERRCODE='55000'; END IF;
 IF e.geometry_fingerprint IS DISTINCT FROM p_geometry_fingerprint
  OR e.geometry_fingerprint IS DISTINCT FROM public.mp_composition_camera_geometry_fingerprint(p_profile) THEN
  RAISE EXCEPTION 'stale camera fingerprint' USING ERRCODE='40001';
 END IF;
 IF v_actor=e.editor_id OR v_actor=e.submitted_by OR v_actor IS NOT DISTINCT FROM k.updated_by THEN
  RAISE EXCEPTION 'camera evidence must be reviewed by a Super Admin who neither edited the geometry nor submitted the evidence' USING ERRCODE='42501';
 END IF;
 UPDATE public.mp_composition_camera_evidence SET status=p_decision,reviewed_by=v_actor,reviewed_at=clock_timestamp()
  WHERE camera_profile=p_profile AND revision=k.revision RETURNING * INTO n;
 INSERT INTO public.mp_composition_admin_audit(subject_kind,subject,revision,actor_id,reason,before_state,after_state)
 VALUES('camera-profile',p_profile,k.revision,v_actor,v_reason,jsonb_build_object('evidence',to_jsonb(e)),jsonb_build_object('evidence',to_jsonb(n)));
 RETURN jsonb_build_object('status',p_decision,'revision',k.revision::text,
  'calibrationFingerprint',public.mp_composition_camera_fingerprint(p_profile));
END $$;
END
$rb$;
