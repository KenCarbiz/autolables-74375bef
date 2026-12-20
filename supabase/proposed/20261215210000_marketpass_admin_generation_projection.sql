-- PROPOSED ONLY: scratch certification, never a hosted migration until Ken
-- authorizes it. Applies after 20261215180000 (artwork library) and
-- 20261215185000 (provider reconciliation).
--
-- Versioned, read-only Super Admin projection of the generation program for
-- the administration interfaces. One call returns one consistent snapshot.
-- It reads, never writes: no audit row, no state change, no activation.
-- Contract: mp-admin-generation-projection-v1. A new field may be added within
-- v1; a renamed, removed or re-typed field needs v2, served alongside v1.
BEGIN;

CREATE OR REPLACE FUNCTION public.mp_admin_generation_projection(p_version text DEFAULT 'v1')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); ctl record; out jsonb;
BEGIN
 IF p_version IS DISTINCT FROM 'v1' THEN RAISE EXCEPTION 'unsupported projection version %',p_version USING ERRCODE='22023'; END IF;
 SELECT * INTO ctl FROM public.mp_generation_control WHERE singleton;
 WITH
 cams AS (
  SELECT k.id,k.family,k.wheels,k.calibration,k.revision,public.mp_composition_camera_geometry_fingerprint(k.id) AS geometry_fp,
   public.mp_composition_camera_fingerprint(k.id) AS usable_fp,
   (SELECT jsonb_build_object('revision',e.revision::text,'status',e.status,'geometryFingerprint',e.geometry_fingerprint,'evidenceSha256',e.evidence_sha256,
     'submittedAt',e.submitted_at,'reviewedAt',e.reviewed_at,'independentReview',e.reviewed_by IS NOT NULL AND e.reviewed_by<>e.submitted_by AND e.reviewed_by<>e.editor_id)
    FROM public.mp_composition_camera_evidence e WHERE e.camera_profile=k.id ORDER BY e.revision DESC LIMIT 1) AS evidence
,
   (SELECT jsonb_build_object('revision',t.revision,'yawDegFromHeadOn',t.yaw_deg_from_head_on,'cameraHeightM',t.camera_height_m,'lensEquivalentMm',t.lens_equivalent_mm,
     'rollDeg',t.roll_deg,'wheelSteeringDeg',t.wheel_steering_deg,'standing',t.standing,'contractCommit',t.contract_commit,'certifiedAt',t.certified_at)
    FROM public.mp_camera_design_targets t WHERE t.camera_profile=k.id AND t.status='certified') AS design_target,
   (SELECT t.revision FROM public.mp_camera_design_targets t WHERE t.camera_profile=k.id AND t.status='proposed') AS proposed_revision
  FROM public.mp_composition_camera_profiles k),
 lib AS (
  SELECT a.*,public.mp_library_blocker(a.id) AS blocker,
   (SELECT jsonb_build_object('outcome',c.outcome,'checkedAt',c.checked_at,'observedSha256',c.observed_sha,'observedBytes',c.observed_bytes)
    FROM public.mp_library_storage_checks c WHERE c.asset_id=a.id ORDER BY c.id DESC LIMIT 1) AS latest
  FROM public.mp_library_assets a),
 cfg AS (
  SELECT e.oem,e.configuration_sha,e.model_year,e.model,
   (SELECT count(*) FROM public.mp_generation_missing_slots_core(e.oem,e.configuration_sha,'2026-12-11-r2')) AS missing
  FROM public.mp_generation_configuration_evidence e),
 blockers AS (
  SELECT * FROM (VALUES
   ('generation-mode', ctl.mode<>'disabled' AND ctl.mode IS NOT NULL, 'generation mode is '||coalesce(ctl.mode,'unknown')),
   ('generation-disabled', ctl.mode='disabled', 'generation is disabled'),
   ('emergency-stop', coalesce(ctl.emergency_stop,false), coalesce(ctl.stop_reason,'')),
   ('historical-exclusions-not-imported', NOT coalesce(ctl.exclusions_imported,false), 'the 716-record exclusion manifest is not imported'),
   ('real-provider-locked', true, 'real provider dispatch is locked in code (REAL_DISPATCH_ENABLED=false)'),
   ('customer-room-held', true, 'Customer Room design and contract are not approved'),
   ('proposed-migrations-not-hosted', true, 'library, reconciliation and this projection are proposed scratch migrations')) b(id,active,detail)
  WHERE active
  UNION ALL SELECT 'camera-not-calibrated:'||c.id,true,'no independently reviewed evidence for the current geometry' FROM cams c WHERE c.usable_fp IS NULL
  UNION ALL SELECT 'camera-design-not-certified:'||c.id,true,'no certified design targets' FROM cams c WHERE c.design_target IS NULL
  UNION ALL SELECT 'oem-catalog-missing:'||o,true,'no pinned order-guide catalog'
   FROM unnest(ARRAY['infiniti','nissan','hyundai','volkswagen']) o WHERE NOT EXISTS(SELECT 1 FROM public.mp_generation_oem_catalogs g WHERE g.oem=o AND g.status='pinned')
  UNION ALL SELECT 'oem-background-missing:'||o,true,'no approved Inventory plate'
   FROM unnest(ARRAY['infiniti','nissan','hyundai','volkswagen']) o WHERE NOT EXISTS(SELECT 1 FROM public.mp_generation_oem_backgrounds b WHERE b.oem=o AND b.status='approved')
  UNION ALL SELECT 'library-asset-blocked:'||l.id::text,true,l.kind||' '||l.blocker FROM lib l WHERE l.state='approved' AND l.blocker IS NOT NULL
  UNION ALL SELECT 'missing-artwork:'||c.oem||':'||c.configuration_sha,true,c.missing::text||' slots missing' FROM cfg c WHERE c.missing>0)
 SELECT jsonb_build_object(
  'schema','mp-admin-generation-projection-v1',
  'version','v1',
  'readOnly',true,
  'generatedAt',clock_timestamp(),
  'control',jsonb_build_object('mode',ctl.mode,'emergencyStop',coalesce(ctl.emergency_stop,false),'exclusionsImported',coalesce(ctl.exclusions_imported,false),
   'exclusionRecordCount',ctl.exclusion_record_count,'realProviderLocked',true),
  'cameras',(SELECT coalesce(jsonb_agg(jsonb_build_object('profile',c.id,'family',c.family,'wheels',c.wheels,'calibration',c.calibration,'revision',c.revision::text,
    'geometryFingerprint',c.geometry_fp,'ready',c.usable_fp IS NOT NULL,'latestEvidence',c.evidence,
    'designTarget',c.design_target,'proposedDesignRevision',c.proposed_revision) ORDER BY c.id),'[]') FROM cams c),
  'oemCoverage',(SELECT coalesce(jsonb_agg(jsonb_build_object('oem',o,
    'catalogs',(SELECT coalesce(jsonb_agg(jsonb_build_object('modelYear',g.model_year,'model',g.model,'status',g.status,'catalogSha256',g.catalog_sha256,'sourceKind',g.source_kind)
      ORDER BY g.model_year,g.model),'[]') FROM public.mp_generation_oem_catalogs g WHERE g.oem=o),
    'configurations',(SELECT coalesce(jsonb_agg(jsonb_build_object('configurationSha256',c.configuration_sha,'modelYear',c.model_year,'model',c.model,'missingSlots',c.missing)
      ORDER BY c.model,c.configuration_sha),'[]') FROM cfg c WHERE c.oem=o)) ORDER BY o),'[]')
   FROM unnest(ARRAY['infiniti','nissan','hyundai','volkswagen']) o),
  'backgroundMasters',(SELECT coalesce(jsonb_agg(jsonb_build_object('oem',b.oem,'deviceProfile',b.device_profile,'backgroundVersion',b.background_version,
    'status',b.status,'backgroundSha256',b.background_sha,'width',b.width,'height',b.height,
    'libraryAssetId',(SELECT l.id FROM lib l WHERE l.sha256=b.background_sha)) ORDER BY b.oem,b.device_profile,b.background_version,b.background_sha),'[]')
   FROM public.mp_generation_oem_backgrounds b),
  'library',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.id,'kind',l.kind,'sha256',l.sha256,'oem',l.oem,'destination',l.destination,'nativeProfile',l.native_profile,
    'width',l.width,'height',l.height,'configurationSha256',l.configuration_sha,'cameraProfile',l.camera_profile,'cameraRevision',l.camera_revision::text,
    'backgroundSha256',l.background_sha,'parentId',l.parent_id,'lineage',l.lineage,'version',l.version,'supersedes',l.supersedes,'state',l.state,
    'retiredReason',l.retired_reason,'usable',l.blocker IS NULL,'blocker',l.blocker,'latestStorage',l.latest) ORDER BY l.kind,l.oem,l.lineage,l.version),'[]') FROM lib l),
  'jobs',jsonb_build_object(
   'byState',(SELECT coalesce(jsonb_object_agg(s,n),'{}') FROM (SELECT state s,count(*) n FROM public.mp_generation_jobs GROUP BY state) x),
   'recent',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',j.id,'oem',j.oem,'state',j.state,'attempt',j.attempt,'provider',j.provider,'model',j.model,
     'reservedCents',j.reserved_cents,'actualCents',j.actual_cents,'dispatchKey',j.dispatch_key,'lastError',j.last_error,'createdAt',j.created_at) ORDER BY j.created_at DESC,j.id),'[]')
    FROM (SELECT * FROM public.mp_generation_jobs ORDER BY created_at DESC,id LIMIT 200) j)),
  'spend',jsonb_build_object(
   'budgets',(SELECT coalesce(jsonb_agg(jsonb_build_object('periodStart',b.period_start,'capCents',b.cap_cents,'reservedCents',b.reserved_cents,'settledCents',b.settled_cents,'frozen',b.frozen)
     ORDER BY b.period_start),'[]') FROM public.mp_generation_budget b),
   'authorizations',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'status',a.status,'oems',to_jsonb(a.oems),'maxJobs',a.max_jobs,'usedJobs',a.used_jobs,
     'maxJobCents',a.max_job_cents,'maxTotalCents',a.max_total_cents,'reservedCents',a.reserved_cents,'settledCents',a.settled_cents,'expiresAt',a.expires_at) ORDER BY a.created_at,a.id),'[]')
    FROM public.mp_generation_authorizations a),
   'reconciledCharges',(SELECT coalesce(jsonb_agg(jsonb_build_object('dispatchKey',r.dispatch_key,'jobId',r.job_id,'requestSha256',r.request_sha,'maxChargeCents',r.max_charge_cents,
     'chargeId',c.charge_id,'chargedCents',c.cents,'jobActualCents',j.actual_cents,
     'status',CASE WHEN c.dispatch_key IS NULL THEN 'unreconciled' WHEN j.actual_cents IS NULL THEN 'charged-not-settled'
       WHEN j.actual_cents=c.cents THEN 'reconciled' ELSE 'amount-mismatch' END) ORDER BY r.recorded_at,r.dispatch_key),'[]')
    FROM public.mp_generation_provider_requests r LEFT JOIN public.mp_generation_provider_charges c USING (dispatch_key) JOIN public.mp_generation_jobs j ON j.id=r.job_id)),
  'missingArtwork',(SELECT coalesce(jsonb_agg(jsonb_build_object('oem',c.oem,'configurationSha256',c.configuration_sha,'model',c.model,'modelYear',c.model_year,'missingSlots',c.missing)
    ORDER BY c.oem,c.model,c.configuration_sha),'[]') FROM cfg c WHERE c.missing>0),
  'releaseBlockers',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'detail',b.detail) ORDER BY b.id),'[]') FROM blockers b))
 INTO out;
 RETURN out;
END $$;

REVOKE ALL ON FUNCTION public.mp_admin_generation_projection(text) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON FUNCTION public.mp_admin_generation_projection(text) FROM anon'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_generation_projection(text) TO authenticated'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN EXECUTE 'REVOKE ALL ON FUNCTION public.mp_admin_generation_projection(text) FROM sandbox_exec'; END IF;
END $$;
COMMIT;
