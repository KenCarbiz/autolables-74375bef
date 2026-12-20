-- Synthetic prerequisites for the library suite, written as the superuser on a
-- scratch database: one calibrated camera with independently approved evidence,
-- pinned catalogs and verified configurations for two OEMs, and approved OEM
-- plates. Digests are synthetic; no bytes exist and nothing is generated.
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO public.mp_camera_design_targets(camera_profile,revision,contract_repository,contract_commit,contract_sha256,scene_contract_sha256,orientation,
 yaw_deg_from_head_on,camera_height_m,lens_equivalent_mm,roll_deg,wheel_steering_deg,reason,authored_by,status,certified_by,certified_at,certification_evidence_sha256)
VALUES ('ri-signature-straight',1,'KenCarbiz/marketpass-artwork',repeat('9',40),repeat('6',64),repeat('7',64),'driver-side-front-three-quarter-nose-left',
 30,1.1,70,0,0,'synthetic fixture target','70000000-0000-4000-8000-00000000000c','certified','70000000-0000-4000-8000-00000000000d',clock_timestamp(),repeat('8',64));
UPDATE public.mp_composition_camera_profiles SET calibration='calibrated',vehicle_yaw_deg=30,camera_height_m=1.1,lens_mm=70,steering_deg=0,
 spec_ref='library fixture',revision=revision+1,updated_by='70000000-0000-4000-8000-00000000000e' WHERE id='ri-signature-straight';
INSERT INTO public.mp_composition_camera_evidence(camera_profile,revision,geometry_fingerprint,evidence_ref,evidence_sha256,editor_id,submitted_by,status,reviewed_by,reviewed_at)
SELECT id,revision,public.mp_composition_camera_geometry_fingerprint(id),'library fixture sheet',repeat('5',64),
 '70000000-0000-4000-8000-00000000000e','70000000-0000-4000-8000-00000000000e','approved','70000000-0000-4000-8000-00000000000f',clock_timestamp()
FROM public.mp_composition_camera_profiles WHERE id='ri-signature-straight';
INSERT INTO public.mp_generation_oem_catalogs(oem,model_year,model,catalog_sha256,source_kind,evidence_ref,pinned_by) VALUES
 ('infiniti',2027,'QX60',repeat('c0',32),'oem-order-guide','fixture order guide','70000000-0000-4000-8000-00000000000a'),
 ('nissan',2026,'Rogue',repeat('c1',32),'oem-order-guide','fixture order guide','70000000-0000-4000-8000-00000000000a');
INSERT INTO public.mp_generation_configuration_evidence(configuration_sha,oem,model_year,model,catalog_sha256,source_kind,source_document_sha,registered_by) VALUES
 (repeat('a1',32),'infiniti',2027,'QX60',repeat('c0',32),'oem-window-sticker',repeat('d1',32),'70000000-0000-4000-8000-00000000000a'),
 (repeat('a2',32),'nissan',2026,'Rogue',repeat('c1',32),'oem-window-sticker',repeat('d2',32),'70000000-0000-4000-8000-00000000000a');
-- scratch-only provenance for the fixture plates (supplied, synthetic licence evidence)
INSERT INTO public.mp_plate_provenance(background_sha,source,oem,device_profile,background_version,master_spec_id,master_spec_sha256,licence_evidence_sha256,recorded_by)
SELECT s,'supplied',o,'inventory-oem-classic-3x2',v,o||'-inventory-'||v||'-inventory-oem-classic-3x2',repeat('9f',32),repeat('9e',32),'70000000-0000-4000-8000-00000000000a'
FROM (VALUES ('infiniti','straight-on',repeat('b1',32)),('nissan','straight-on',repeat('b2',32)),('infiniti','angled',repeat('b3',32))) x(o,v,s);
INSERT INTO public.mp_generation_oem_backgrounds(oem,device_profile,facade_family,background_version,width,height,background_sha,evidence_ref,status,recorded_by,approved_by)
SELECT o,'inventory-oem-classic-3x2','inventory-oem-classic',v,1920,1280,s,'fixture plate','approved','70000000-0000-4000-8000-00000000000a','70000000-0000-4000-8000-00000000000b'
FROM (VALUES ('infiniti','straight-on',repeat('b1',32)),('nissan','straight-on',repeat('b2',32)),('infiniti','angled',repeat('b3',32))) x(o,v,s);
INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES (repeat('ee',32),'rejected-result','fixture rejection') ON CONFLICT DO NOTHING;
COMMIT;
-- One dispatched synthetic job for the reconciliation suite: an approved RI-03
-- slot on the angled INFINITI plate and a job row in state dispatched. The
-- provider/model are a test price book entry; nothing is sent anywhere.
BEGIN;
INSERT INTO public.mp_generation_owners(user_id) VALUES ('70000000-0000-4000-8000-00000000000a') ON CONFLICT DO NOTHING;
INSERT INTO public.mp_generation_price_book(provider,model,revision,unit_cents,unit_pixels,active) VALUES ('test-provider','test-model','p1',10,1048576,false) ON CONFLICT DO NOTHING;
INSERT INTO public.mp_generation_budget(period_start,cap_cents) VALUES (date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date,100000) ON CONFLICT DO NOTHING;
INSERT INTO public.mp_generation_authorizations(id,owner_id,oems,max_jobs,max_job_cents,max_total_cents,expires_at,reason)
 VALUES ('72000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-00000000000a',ARRAY['infiniti'],10,100,1000,clock_timestamp()+interval '1 day','reconciliation fixture');
-- scratch-only: born frozen (no designated owner means two-admin); released as a second admin would
INSERT INTO public.mp_generation_authorization_approvals(authorization_id,approval_mode,approved_by) VALUES ('72000000-0000-4000-8000-000000000001','two-admin','70000000-0000-4000-8000-00000000000b');
UPDATE public.mp_generation_authorizations SET status='active' WHERE id='72000000-0000-4000-8000-000000000001';
INSERT INTO public.mp_generation_slots(manifest_revision,destination,background_version,composition_code,device_profile,width,height,composition_sha,background_sha,status,registered_by,approved_by,evidence_ref,oem)
SELECT '2026-12-11-r2','inventory','angled','RI-03','inventory-oem-classic-3x2',1920,1280,m.composition_sha,repeat('b3',32),'approved',
 '70000000-0000-4000-8000-00000000000a','70000000-0000-4000-8000-00000000000b','fixture slot','infiniti'
FROM public.mp_generation_composition_matrix m WHERE m.composition_code='RI-03' AND m.device_profile='inventory-oem-classic-3x2';
-- scratch-only: the Inventory destination is active for this fixture (two admins, decided directly)
INSERT INTO public.mp_generation_destination_activations(destination,active,reason,requested_by) VALUES ('inventory',true,'scratch fixture','70000000-0000-4000-8000-00000000000a');
UPDATE public.mp_generation_destination_activations SET status='approved',decided_by='70000000-0000-4000-8000-00000000000b',decided_at=clock_timestamp(),approval_mode='two-admin' WHERE destination='inventory' AND status='pending';
INSERT INTO public.mp_generation_jobs(id,authorization_id,idempotency_key,identity_sha,spec,oem,period_start,provider,model,price_revision,estimate_cents,reserved_cents,
 state,lease_token,lease_until,worker_id,dispatch_key)
VALUES ('72000000-0000-4000-8000-0000000000a1','72000000-0000-4000-8000-000000000001','fixture-job-0001',repeat('d0',32),
 jsonb_build_object('oem','infiniti','destination','inventory','backgroundVersion','angled','compositionCode','RI-03','deviceProfile','inventory-oem-classic-3x2',
  'width',1920,'height',1280,'configurationSha',repeat('a1',32),'manifestRevision','2026-12-11-r2'),
 'infiniti',date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date,'test-provider','test-model','p1',40,40,
 'dispatched',gen_random_uuid(),clock_timestamp()+interval '1 hour','fixture-worker','mpg:72000000-0000-4000-8000-0000000000a1');
COMMIT;
