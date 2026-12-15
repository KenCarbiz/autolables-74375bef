-- Synthetic prerequisites for the library suite, written as the superuser on a
-- scratch database: one calibrated camera with independently approved evidence,
-- pinned catalogs and verified configurations for two OEMs, and approved OEM
-- plates. Digests are synthetic; no bytes exist and nothing is generated.
\set ON_ERROR_STOP 1
BEGIN;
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
INSERT INTO public.mp_generation_oem_backgrounds(oem,device_profile,facade_family,background_version,width,height,background_sha,evidence_ref,status,recorded_by,approved_by)
SELECT o,'inventory-oem-classic-3x2','inventory-oem-classic',v,1920,1280,s,'fixture plate','approved','70000000-0000-4000-8000-00000000000a','70000000-0000-4000-8000-00000000000b'
FROM (VALUES ('infiniti','straight-on',repeat('b1',32)),('nissan','straight-on',repeat('b2',32)),('infiniti','angled',repeat('b3',32))) x(o,v,s);
INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES (repeat('ee',32),'rejected-result','fixture rejection') ON CONFLICT DO NOTHING;
COMMIT;
