-- Scratch-only synthetic admission data so the #197 queue suite (10) and the
-- worker integration run on top of the lifecycle gate. Every digest, catalog,
-- calibration, facade assignment and exclusion manifest here is a synthetic
-- placeholder, not manufacturer or historical data. Written directly by the
-- database owner: no audit rows. The real historical pin is replaced by a
-- two-digest synthetic manifest that is marked imported.
\set ON_ERROR_STOP 1
BEGIN;
UPDATE public.mp_generation_control SET exclusion_manifest_sha=repeat('e0',32),exclusion_record_count=2,
 exclusion_set_sha=encode(sha256(convert_to(repeat('d1',32)||E'\n'||repeat('d2',32),'UTF8')),'hex'),exclusions_imported=true WHERE singleton;
INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES(repeat('d1',32),'historical','synthetic manifest'),(repeat('d2',32),'historical','synthetic manifest');
INSERT INTO public.mp_generation_calibrations(camera_profile,wheels,vehicle_yaw_deg,camera_height_m,lens_mm,steering_deg,spec_ref,status,recorded_by,approved_by) VALUES
 ('mp-locked-straight','straight',35,1.2,50,0,'synthetic calibration','approved','7f000000-0000-4000-8000-000000000001','7f000000-0000-4000-8000-000000000002'),
 ('ri-signature-straight','straight',0,1.1,70,0,'synthetic calibration','approved','7f000000-0000-4000-8000-000000000001','7f000000-0000-4000-8000-000000000002'),
 ('ri-sport-turned','turned',30,1.1,70,15,'synthetic calibration','approved','7f000000-0000-4000-8000-000000000001','7f000000-0000-4000-8000-000000000002');
INSERT INTO public.mp_generation_oem_facades(oem,facade_family,evidence_ref,recorded_by) VALUES
 ('infiniti','inventory-oem-classic','synthetic','7f000000-0000-4000-8000-000000000001'),('nissan','inventory-oem-classic','synthetic','7f000000-0000-4000-8000-000000000001'),
 ('hyundai','inventory-oem-signature','synthetic','7f000000-0000-4000-8000-000000000001'),('volkswagen','inventory-oem-classic','synthetic','7f000000-0000-4000-8000-000000000001');
INSERT INTO public.mp_generation_oem_catalogs(oem,model_year,model,catalog_sha256,source_kind,evidence_ref,pinned_by)
 SELECT o,2027,'synthetic-model',repeat('f',64),'oem-order-guide','synthetic scratch fixture','7f000000-0000-4000-8000-000000000001'
 FROM unnest(ARRAY['infiniti','nissan','hyundai','volkswagen']) o;
INSERT INTO public.mp_generation_configuration_evidence(configuration_sha,oem,model_year,model,catalog_sha256,source_kind,source_document_sha,registered_by)
 SELECT repeat('c',64),o,2027,'synthetic-model',repeat('f',64),'oem-window-sticker',repeat('9',64),'7f000000-0000-4000-8000-000000000001'
 FROM unnest(ARRAY['infiniti','nissan','hyundai','volkswagen']) o;
INSERT INTO public.mp_generation_slots(manifest_revision,destination,background_version,composition_code,device_profile,width,height,composition_sha,background_sha,status,registered_by,approved_by,evidence_ref)
 SELECT n.manifest_revision,m.destination,m.background_version,m.composition_code,n.device_profile,n.width,n.height,m.composition_sha,
  encode(sha256(convert_to('synthetic-plate:'||m.composition_code||':'||n.device_profile,'UTF8')),'hex'),
  'approved','7f000000-0000-4000-8000-000000000001','7f000000-0000-4000-8000-000000000002','synthetic scratch fixture'
 FROM public.mp_generation_composition_matrix m JOIN public.mp_generation_native_profiles n USING (device_profile);
COMMIT;
