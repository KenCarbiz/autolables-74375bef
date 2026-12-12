-- Candidate-only, no hosted apply. Immutable binding selection pins and shutdown fence.
-- The camera fingerprint is a domain-separated digest of the registered geometry
-- and revision, NOT proof of a physical calibration or a source-file digest.
-- A master must carry this exact fingerprint in its immutable camera_revision.
-- Existing unpinned bindings cannot resolve. No approval records are created.
BEGIN;

ALTER TABLE public.mp_composition_bindings
 ADD COLUMN IF NOT EXISTS camera_revision bigint,
 ADD COLUMN IF NOT EXISTS camera_fingerprint text,
 ADD COLUMN IF NOT EXISTS composition_revision bigint,
 ADD COLUMN IF NOT EXISTS approval_revision bigint,
 ADD COLUMN IF NOT EXISTS approval_policy_revision text;

CREATE OR REPLACE FUNCTION public.mp_composition_camera_fingerprint(p_profile text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array('mp-camera-calibration-v1',k.id,k.family,k.wheels,k.revision,
  k.vehicle_yaw_deg,k.camera_height_m,k.lens_mm,k.steering_deg,k.spec_ref)::text,'UTF8')),'hex')
 FROM public.mp_composition_camera_profiles k
 WHERE k.id=p_profile AND k.calibration='calibrated'
$$;
REVOKE ALL ON FUNCTION public.mp_composition_camera_fingerprint(text) FROM public,anon,authenticated,service_role;

-- The legacy unpinned RPC cannot be used to bypass selection verification.
CREATE OR REPLACE FUNCTION public.mp_admin_bind_composition(p_tenant uuid,p_rendition uuid,p_code text,p_device text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.mp_admin_require_super();
 RAISE EXCEPTION 'binding requires an exact revision and digest selection' USING ERRCODE='22023';
END $$;
REVOKE ALL ON FUNCTION public.mp_admin_bind_composition(uuid,uuid,text,text,text) FROM public,anon,authenticated,service_role;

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
 RETURN jsonb_build_object('bound',true,'composition',c.code,'deviceProfile',d.id,'cameraProfile',c.camera_profile,'cameraFingerprint',fp,'cameraRevision',k.revision::text,'approvalRevision',st.decision_revision::text);
END $$;
REVOKE ALL ON FUNCTION public.mp_admin_bind_composition(uuid,uuid,text,text,text,jsonb) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mp_admin_bind_composition(uuid,uuid,text,text,text,jsonb) TO authenticated;
DO $sbx$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.mp_composition_camera_fingerprint(text),public.mp_admin_bind_composition(uuid,uuid,text,text,text),public.mp_admin_bind_composition(uuid,uuid,text,text,text,jsonb) FROM sandbox_exec';
 END IF;
END $sbx$;

CREATE OR REPLACE FUNCTION public.mp_admin_compositions() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super();
BEGIN
 RETURN jsonb_build_object('contractRevision','2026-12-11-r1','program','mp-native-2026-12',
  'compositions',public.mp_composition_catalog(),
  'cameraProfiles',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',k.id,'family',k.family,'wheels',k.wheels,'label',k.label,'calibration',k.calibration,
     'geometry',CASE WHEN k.calibration='calibrated' THEN jsonb_build_object('vehicleYawDeg',k.vehicle_yaw_deg,'cameraHeightM',k.camera_height_m,'lensMm',k.lens_mm,'steeringDeg',k.steering_deg) END,
     'specRef',k.spec_ref,'revision',k.revision::text,'calibrationFingerprint',public.mp_composition_camera_fingerprint(k.id),'updatedAt',k.updated_at) ORDER BY k.id),'[]'::jsonb) FROM public.mp_composition_camera_profiles k),
  'deviceProfiles',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'family',d.family,'width',d.width,'height',d.height,'sourceRevision',d.source_revision) ORDER BY d.family,d.id),'[]'::jsonb) FROM public.mp_composition_device_profiles d),
  'bindings',(SELECT coalesce(jsonb_object_agg(x.code,x.n),'{}'::jsonb) FROM (SELECT b.composition_code code,count(*) n FROM public.mp_composition_bindings b GROUP BY 1) x),
  'historicalDigests',(SELECT count(*) FROM public.mp_historical_artwork_digests),
  'recentAudit',coalesce((SELECT jsonb_agg(a ORDER BY (a->>'seq')::bigint DESC) FROM (
    SELECT jsonb_build_object('seq',x.seq,'kind',x.subject_kind,'subject',x.subject,'revision',x.revision::text,'reason',x.reason,'at',x.created_at) a
    FROM public.mp_composition_admin_audit x ORDER BY x.seq DESC LIMIT 20) s),'[]'::jsonb));
END $$;


CREATE OR REPLACE FUNCTION public.mp_composition_resolve(p_tenant uuid,p_store uuid,p_stay uuid,p_channel text,p_device text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE fam text; v_code text; d public.mp_composition_device_profiles%ROWTYPE; c public.mp_approved_compositions%ROWTYPE;
 k public.mp_composition_camera_profiles%ROWTYPE; lim jsonb; rid uuid; camera_fp text;
 fallback CONSTANT jsonb:=jsonb_build_object('status','fallback','fallback','original-photo-or-neutral','renditionId',NULL);
BEGIN
 IF p_tenant IS NULL OR p_store IS NULL OR p_stay IS NULL OR p_channel IS NULL OR p_device IS NULL THEN
  RETURN fallback||jsonb_build_object('reason','invalid-request','composition',NULL);
 END IF;
 SELECT f.family INTO fam FROM public.mp_image_family_channels f WHERE f.channel=p_channel;
 IF fam IS NULL THEN RETURN fallback||jsonb_build_object('reason','unknown-channel','composition',NULL); END IF;
 SELECT * INTO d FROM public.mp_composition_device_profiles WHERE id=p_device AND family=fam;
 IF NOT FOUND THEN RETURN fallback||jsonb_build_object('reason','device-profile-unsupported','composition',NULL); END IF;
 SELECT CASE fam WHEN 'cinematic' THEN x.marketpass_composition ELSE x.retail_composition END INTO v_code
 FROM public.mp_dealer_studio_settings x WHERE x.tenant_id=p_tenant AND x.store_id=p_store;
 IF v_code IS NULL THEN RETURN fallback||jsonb_build_object('reason','no-composition-selected','composition',NULL); END IF;
 SELECT * INTO c FROM public.mp_approved_compositions a WHERE a.code=v_code;
 IF NOT FOUND OR NOT c.enabled OR c.family<>fam THEN RETURN fallback||jsonb_build_object('reason','composition-disabled','composition',v_code); END IF;
 IF NOT EXISTS (SELECT 1 FROM public.mp_media_platform_control g CROSS JOIN public.mp_media_platform_policy y
   WHERE g.singleton AND y.singleton AND g.enabled IS TRUE AND g.delivery IS TRUE AND y.emergency_shutdown IS FALSE) THEN
  RETURN fallback||jsonb_build_object('reason','delivery-closed','composition',v_code);
 END IF;
 lim:=public.mp_dealer_studio_limits(p_tenant,p_store);
 IF lim IS NULL OR (lim->>'base')::boolean IS DISTINCT FROM TRUE OR ((lim->'channels') ? p_channel) IS DISTINCT FROM TRUE
  OR (CASE fam WHEN 'cinematic' THEN (lim#>>'{families,cinematic}')::boolean ELSE (lim#>>'{families,retailInventory}')::boolean END) IS DISTINCT FROM TRUE
  OR NOT EXISTS(SELECT 1 FROM public.mp_dealer_studio_settings x
    JOIN public.mp_dealer_media_preferences p ON p.tenant_id=x.tenant_id AND p.store_id=x.store_id AND p.revision=x.preference_revision
    JOIN public.mp_media_platform_control g ON g.singleton AND g.revision=p.platform_revision
    JOIN public.mp_media_rooftop_control rc ON rc.tenant_id=x.tenant_id AND rc.store_id=x.store_id AND rc.revision=p.rooftop_revision
    WHERE x.tenant_id=p_tenant AND x.store_id=p_store AND p_channel=ANY(x.channels)
    AND CASE fam WHEN 'cinematic' THEN x.cinematic ELSE x.retail_inventory END) THEN
  RETURN fallback||jsonb_build_object('reason','not-authorized','composition',v_code);
 END IF;
 SELECT * INTO k FROM public.mp_composition_camera_profiles WHERE id=c.camera_profile;
 camera_fp:=public.mp_composition_camera_fingerprint(c.camera_profile);
 IF k.calibration IS DISTINCT FROM 'calibrated' OR camera_fp IS NULL THEN RETURN fallback||jsonb_build_object('reason','camera-uncalibrated','composition',v_code); END IF;
 -- Approval is read from the rendition's own current decision (sticky revocation
 -- included), never from a caller-supplied policy.
 SELECT CASE WHEN count(*)=1 THEN (array_agg(r.id))[1] ELSE NULL END INTO rid FROM public.mp_composition_bindings b
  JOIN public.mp_media_renditions r ON r.id=b.rendition_id AND r.tenant_id=b.tenant_id AND r.object_sha=b.object_sha
  JOIN public.mp_vehicle_masters m ON m.id=r.master_id AND m.tenant_id=r.tenant_id AND m.object_sha=r.master_sha AND m.camera_revision=camera_fp
  JOIN public.mp_media_objects o ON o.id=r.object_id AND o.tenant_id=r.tenant_id AND o.sha256=r.object_sha AND o.width=d.width AND o.height=d.height
  JOIN public.mp_inventory_stays s ON s.id=r.stay_id AND s.tenant_id=r.tenant_id AND s.store_id=r.store_id AND s.closed_at IS NULL
  CROSS JOIN LATERAL public.mp_artwork_approval_state(r.tenant_id,'rendition',r.id,r.object_sha) st
  WHERE b.tenant_id=p_tenant AND b.composition_code=c.code AND b.device_profile=d.id AND b.camera_profile=c.camera_profile
   AND b.camera_revision=k.revision AND b.camera_fingerprint=camera_fp AND b.composition_revision=c.revision
   AND b.contract_revision=c.contract_revision AND b.approval_revision=st.decision_revision AND b.approval_policy_revision=st.policy_revision
   AND r.store_id=p_store AND r.stay_id=p_stay AND r.channel=p_channel
   AND NOT public.mp_rendition_is_historical(r.id)
   AND st.state='approved' AND public.mp_rendition_approvals_current(r.tenant_id,r.id,st.policy_revision) IS TRUE;
 IF rid IS NULL THEN RETURN fallback||jsonb_build_object('reason','master-unavailable','composition',v_code); END IF;
 RETURN jsonb_build_object('status','available','composition',v_code,'deviceProfile',d.id,'cameraProfile',c.camera_profile,'renditionId',rid,'reason',NULL,'fallback',NULL);
END $$;


COMMIT;
NOTIFY pgrst, 'reload schema';
