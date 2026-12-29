-- Forward-only candidate: bind the successful receipt to the actual immutable row.
-- All authorization, locks, lineage, selection, and write/audit checks are unchanged.
-- No data backfill, artwork approval, or delivery activation.
BEGIN;

CREATE OR REPLACE FUNCTION public.mp_admin_bind_composition(p_tenant uuid,p_rendition uuid,p_code text,p_device text,p_reason text,p_selection jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
 r public.mp_media_renditions%ROWTYPE; c public.mp_approved_compositions%ROWTYPE; d public.mp_composition_device_profiles%ROWTYPE;
 k public.mp_composition_camera_profiles%ROWTYPE; o public.mp_media_objects%ROWTYPE;
 fam text; fp text; st record; n public.mp_composition_bindings%ROWTYPE; field text;
BEGIN
 IF p_tenant IS NULL OR p_rendition IS NULL OR p_code IS NULL OR p_device IS NULL
  OR jsonb_typeof(p_selection) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid binding request' USING ERRCODE='22023'; END IF;
 IF (SELECT array_agg(key ORDER BY key COLLATE "C") FROM jsonb_object_keys(p_selection) AS key)
  IS DISTINCT FROM ARRAY['approvalRevision','cameraFingerprint','cameraRevision','compositionRevision','policyRevision','sha256'] THEN
  RAISE EXCEPTION 'binding requires exact revision and digest selection' USING ERRCODE='22023';
 END IF;
 FOREACH field IN ARRAY ARRAY['approvalRevision','cameraFingerprint','cameraRevision','compositionRevision','policyRevision','sha256'] LOOP
  IF jsonb_typeof(p_selection->field) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'invalid selection field: %',field USING ERRCODE='22023'; END IF;
 END LOOP;
 IF (p_selection->>'sha256') !~ '^[a-f0-9]{64}$' OR (p_selection->>'cameraFingerprint') !~ '^[a-f0-9]{64}$'
  OR (p_selection->>'approvalRevision') !~ '^[1-9][0-9]*$' OR (p_selection->>'cameraRevision') !~ '^[1-9][0-9]*$'
  OR (p_selection->>'compositionRevision') !~ '^[1-9][0-9]*$' OR length(btrim(p_selection->>'policyRevision')) NOT BETWEEN 1 AND 128 THEN
  RAISE EXCEPTION 'invalid binding revision or digest' USING ERRCODE='22023';
 END IF;
 -- Short Super Admin transaction. Serialize against append-only review/digest
 -- writes, including sticky revocation of the same digest on another asset.
 LOCK TABLE public.mp_media_review_decisions,public.mp_historical_artwork_digests IN SHARE MODE NOWAIT;
 SELECT * INTO r FROM public.mp_media_renditions WHERE id=p_rendition AND tenant_id=p_tenant FOR SHARE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'rendition not found' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM public.mp_approved_compositions WHERE code=p_code FOR SHARE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown composition' USING ERRCODE='22023'; END IF;
 SELECT * INTO d FROM public.mp_composition_device_profiles WHERE id=p_device;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown device profile' USING ERRCODE='22023'; END IF;
 SELECT f.family INTO fam FROM public.mp_image_families f WHERE f.catalog_family=r.family;
 IF fam IS DISTINCT FROM c.family OR d.family IS DISTINCT FROM c.family THEN RAISE EXCEPTION 'cross-family binding refused' USING ERRCODE='22023'; END IF;
 SELECT * INTO o FROM public.mp_media_objects x WHERE x.id=r.object_id AND x.tenant_id=r.tenant_id AND x.sha256=r.object_sha;
 IF NOT FOUND OR o.width IS DISTINCT FROM d.width OR o.height IS DISTINCT FROM d.height THEN
  RAISE EXCEPTION 'not a native master: % needs exactly %x%',d.id,d.width,d.height USING ERRCODE='22023';
 END IF;
 IF public.mp_rendition_is_historical(r.id) IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'historical archive artwork cannot be a new production master' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.mp_composition_bindings b WHERE b.rendition_id=p_rendition) THEN RAISE EXCEPTION 'rendition is already bound' USING ERRCODE='23505'; END IF;
 SELECT * INTO k FROM public.mp_composition_camera_profiles WHERE id=c.camera_profile AND family=c.family FOR SHARE NOWAIT;
 fp:=public.mp_composition_camera_fingerprint(c.camera_profile);
 IF NOT FOUND OR k.calibration IS DISTINCT FROM 'calibrated' OR fp IS NULL OR c.enabled IS DISTINCT FROM TRUE THEN
  RAISE EXCEPTION 'camera or composition not ready' USING ERRCODE='42501';
 END IF;
 IF c.revision::text IS DISTINCT FROM p_selection->>'compositionRevision' OR k.revision::text IS DISTINCT FROM p_selection->>'cameraRevision'
  OR fp IS DISTINCT FROM p_selection->>'cameraFingerprint' OR r.object_sha IS DISTINCT FROM p_selection->>'sha256' THEN
  RAISE EXCEPTION 'stale composition, camera or digest selection' USING ERRCODE='40001';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mp_vehicle_masters m WHERE m.id=r.master_id AND m.tenant_id=r.tenant_id AND m.object_sha=r.master_sha AND m.camera_revision=fp) THEN
  RAISE EXCEPTION 'master lacks the exact camera calibration fingerprint' USING ERRCODE='42501';
 END IF;
 SELECT * INTO st FROM public.mp_artwork_approval_state(r.tenant_id,'rendition',r.id,r.object_sha);
 IF st.decision_revision::text IS DISTINCT FROM p_selection->>'approvalRevision' OR st.policy_revision IS DISTINCT FROM p_selection->>'policyRevision' THEN
  RAISE EXCEPTION 'stale artwork approval selection' USING ERRCODE='40001';
 END IF;
 IF st.state IS DISTINCT FROM 'approved' OR st.valid_until IS NULL OR st.valid_until<=clock_timestamp()
  OR public.mp_rendition_approvals_current(r.tenant_id,r.id,st.policy_revision) IS DISTINCT FROM TRUE THEN
  RAISE EXCEPTION 'current artwork and lineage approval required' USING ERRCODE='42501';
 END IF;
 INSERT INTO public.mp_composition_bindings(rendition_id,tenant_id,object_sha,composition_code,device_profile,camera_profile,program,contract_revision,bound_by,
  camera_revision,camera_fingerprint,composition_revision,approval_revision,approval_policy_revision)
 VALUES(r.id,r.tenant_id,r.object_sha,c.code,d.id,c.camera_profile,'mp-native-2026-12',c.contract_revision,v_actor,k.revision,fp,c.revision,st.decision_revision,st.policy_revision) RETURNING * INTO n;
 INSERT INTO public.mp_composition_admin_audit(subject_kind,subject,tenant_id,actor_id,reason,after_state)
 VALUES('binding',p_rendition::text,p_tenant,v_actor,v_reason,to_jsonb(n));
 RETURN jsonb_build_object('receiptVersion','1','bound',true,
  'tenantId',n.tenant_id,'renditionId',n.rendition_id,'sha256',n.object_sha,
  'composition',n.composition_code,'deviceProfile',n.device_profile,'cameraProfile',n.camera_profile,
  'cameraFingerprint',n.camera_fingerprint,'cameraRevision',n.camera_revision::text,
  'compositionRevision',n.composition_revision::text,'approvalRevision',n.approval_revision::text,
  'policyRevision',n.approval_policy_revision);
END $$;
REVOKE ALL ON FUNCTION public.mp_admin_bind_composition(uuid,uuid,text,text,text,jsonb) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mp_admin_bind_composition(uuid,uuid,text,text,text,jsonb) TO authenticated;
DO $sbx$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.mp_admin_bind_composition(uuid,uuid,text,text,text,jsonb) FROM sandbox_exec';
 END IF;
END $sbx$;
COMMIT;
NOTIFY pgrst, 'reload schema';
