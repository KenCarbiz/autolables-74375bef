-- Synthetic commissioning setup for scratch databases only (sourced by 20_positive_path.sql inside its rolled-back
-- transaction, and committed by the commissioning rehearsal). Prerequisites that have no RPC are written as the database
-- owner and labelled synthetic; the platform owner, reviewer provisioning, calibration, evidence review and slot are
-- set up through the real RPCs as signed-in accounts. No provider, credential or hosted database is involved.
-- Synthetic prerequisites (database owner).
UPDATE public.mp_generation_control SET mode='mock',emergency_stop=false,exclusion_manifest_sha=repeat('e0',32),exclusion_record_count=1,
 exclusion_set_sha=encode(sha256(convert_to(repeat('d1',32),'UTF8')),'hex'),exclusions_imported=true WHERE singleton;
INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES(repeat('d1',32),'historical','synthetic manifest') ON CONFLICT DO NOTHING;
INSERT INTO public.mp_camera_design_targets(camera_profile,revision,contract_repository,contract_commit,contract_sha256,scene_contract_sha256,orientation,
 yaw_deg_from_head_on,camera_height_m,lens_equivalent_mm,roll_deg,wheel_steering_deg,reason,authored_by,status,certified_by,certified_at,certification_evidence_sha256)
VALUES ('ri-signature-straight',1,'KenCarbiz/marketpass-artwork',repeat('9',40),repeat('6',64),repeat('7',64),'driver-side-front-three-quarter-nose-left',
 30,1.1,70,0,0,'synthetic positive-path target','74000000-0000-4000-8000-00000000000c','certified','74000000-0000-4000-8000-00000000000d',clock_timestamp(),repeat('8',64));
UPDATE public.mp_composition_camera_profiles SET calibration='calibrated',vehicle_yaw_deg=30,camera_height_m=1.1,lens_mm=70,steering_deg=0,
 spec_ref='synthetic positive path',revision=revision+1,updated_by='74000000-0000-4000-8000-00000000000e' WHERE id='ri-signature-straight';
INSERT INTO public.mp_composition_camera_evidence(camera_profile,revision,geometry_fingerprint,evidence_ref,evidence_sha256,editor_id,submitted_by,status,reviewed_by,reviewed_at)
SELECT id,revision,public.mp_composition_camera_geometry_fingerprint(id),'synthetic positive path sheet',repeat('5',64),
 '74000000-0000-4000-8000-00000000000e','74000000-0000-4000-8000-00000000000e','approved','74000000-0000-4000-8000-00000000000f',clock_timestamp()
FROM public.mp_composition_camera_profiles WHERE id='ri-signature-straight';
INSERT INTO public.mp_generation_oem_facades(oem,facade_family,evidence_ref,recorded_by) VALUES('infiniti','inventory-oem-classic','synthetic positive path','74000000-0000-4000-8000-00000000000a');
INSERT INTO public.mp_plate_provenance(background_sha,source,oem,device_profile,background_version,master_spec_id,master_spec_sha256,licence_evidence_sha256,recorded_by)
VALUES(repeat('b3',32),'supplied','infiniti','inventory-oem-classic-3x2','angled','infiniti-inventory-angled-inventory-oem-classic-3x2',repeat('9f',32),repeat('9e',32),'74000000-0000-4000-8000-00000000000a');
INSERT INTO public.mp_generation_oem_backgrounds(oem,device_profile,facade_family,background_version,width,height,background_sha,evidence_ref,status,recorded_by,approved_by)
VALUES('infiniti','inventory-oem-classic-3x2','inventory-oem-classic','angled',1920,1280,repeat('b3',32),'synthetic plate','approved','74000000-0000-4000-8000-00000000000a','74000000-0000-4000-8000-00000000000b');
INSERT INTO public.mp_generation_price_book(provider,model,revision,unit_cents,unit_pixels,active) VALUES('mock','mock-1','p1',4,4194304,true) ON CONFLICT DO NOTHING;
INSERT INTO public.mp_generation_budget(period_start,cap_cents) VALUES(date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date,100000) ON CONFLICT DO NOTHING;
INSERT INTO public.mp_test_global_admins(id) VALUES('74000000-0000-4000-8000-000000000001') ON CONFLICT DO NOTHING;
INSERT INTO public.mp_generation_owners(user_id) VALUES('74000000-0000-4000-8000-000000000001') ON CONFLICT DO NOTHING;
SELECT public.mp_platform_designate_owner('74000000-0000-4000-8000-000000000001','synthetic platform owner for the positive path');
INSERT INTO public.mp_generation_destination_activations(destination,active,reason,requested_by) VALUES('inventory',true,'synthetic positive path','74000000-0000-4000-8000-000000000001');
UPDATE public.mp_generation_destination_activations SET status='approved',decided_by='74000000-0000-4000-8000-000000000001',decided_at=clock_timestamp(),approval_mode='single-owner'
 WHERE destination='inventory' AND status='pending';
DO $$
DECLARE own uuid:='74000000-0000-4000-8000-000000000001'; rev uuid:='74000000-0000-4000-8000-000000000002'; gen text:='w-positive-generator';
 cfg text:=repeat('a1',32); src text:=repeat('d7',32); cat text:=repeat('c0',32); plate text:=repeat('b3',32);
 slot uuid; comp text;
BEGIN
 INSERT INTO public.mp_generation_oem_catalogs(oem,model_year,model,catalog_sha256,source_kind,evidence_ref,pinned_by) VALUES('infiniti',2027,'QX60',cat,'oem-order-guide','synthetic order guide',own);
 INSERT INTO public.mp_generation_configuration_evidence(configuration_sha,oem,model_year,model,catalog_sha256,source_kind,source_document_sha,registered_by)
  VALUES(cfg,'infiniti',2027,'QX60',cat,'oem-window-sticker',src,own),(repeat('a2',32),'infiniti',2027,'QX60',cat,'oem-window-sticker',repeat('d8',32),own);
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(public.mp_approval_mode()='single-owner' AND public.mp_platform_owner()=own,'the synthetic owner is the designated platform owner under the single-owner policy');
 PERFORM public.mp_provision_reviewer(rev,'synthetic independent reviewer for the completion positive path',
  ARRAY['artwork-engineering-certification','camera-calibration-certification','oem-evidence-review','qc-control-certification'],clock_timestamp()+interval '30 days');
 PERFORM pg_temp.ok(public.mp_reviewer_still_independent(rev),'the owner provisions an independent reviewer with an active grant');
 PERFORM pg_temp.ok(public.mp_generation_record_calibration('ri-signature-straight',public.mp_composition_camera_geometry_fingerprint('ri-signature-straight')),
  'the owner records the calibration from the current reviewed geometry');
 PERFORM pg_temp.act(rev::text);
 PERFORM pg_temp.ok(public.mp_generation_approve_calibration('ri-signature-straight'),'the reviewer approves the calibration');
 PERFORM pg_temp.ok(public.mp_generation_calibration_current('ri-signature-straight','straight'),'and it is current');
 PERFORM pg_temp.ok(public.mp_review_generation_evidence('catalog',cat)='reviewed' AND public.mp_review_generation_evidence('configuration',cfg)='reviewed'
  AND public.mp_review_generation_evidence('configuration',repeat('a2',32))='reviewed',
  'the reviewer reviews the catalog and the configuration evidence');
 PERFORM pg_temp.act(own::text);
 SELECT m.composition_sha INTO comp FROM public.mp_generation_composition_matrix m WHERE m.composition_code='RI-03' AND m.device_profile='inventory-oem-classic-3x2';
 slot:=public.mp_generation_register_slot('2026-12-11-r2','inventory','angled','RI-03','inventory-oem-classic-3x2',1920,1280,comp,plate,'synthetic positive path slot','infiniti');
 PERFORM pg_temp.act(rev::text);
 PERFORM pg_temp.ok(public.mp_generation_approve_slot(slot),'the owner registers the slot on the approved plate and the reviewer approves it');
END $$;
