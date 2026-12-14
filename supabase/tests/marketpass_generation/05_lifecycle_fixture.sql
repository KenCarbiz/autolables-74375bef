-- Scratch-only synthetic admission data so the #197 queue suite (10) and the
-- worker integration run unchanged on top of the lifecycle gate. The catalog,
-- configuration and composition digests are synthetic placeholders, not
-- manufacturer data. Written directly by the database owner: no audit rows.
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO public.mp_generation_oem_catalogs(oem,model_year,model,catalog_sha256,source_kind,evidence_ref,pinned_by)
 SELECT o,2027,'synthetic-model',repeat('f',64),'oem-order-guide','synthetic scratch fixture','7f000000-0000-4000-8000-000000000001'
 FROM unnest(ARRAY['infiniti','nissan','hyundai','volkswagen']) o;
INSERT INTO public.mp_generation_configuration_evidence(configuration_sha,oem,model_year,model,catalog_sha256,source_kind,source_document_sha,registered_by)
 SELECT repeat('c',64),o,2027,'synthetic-model',repeat('f',64),'oem-window-sticker',repeat('9',64),'7f000000-0000-4000-8000-000000000001'
 FROM unnest(ARRAY['infiniti','nissan','hyundai','volkswagen']) o;
INSERT INTO public.mp_generation_slots(manifest_revision,destination,background_version,composition_code,device_profile,width,height,composition_sha,status,registered_by,approved_by,evidence_ref)
 SELECT n.manifest_revision,n.destination,CASE n.destination WHEN 'inventory' THEN 'angled' ELSE 'cinematic' END,c,n.device_profile,n.width,n.height,
  repeat('e',64),'approved','7f000000-0000-4000-8000-000000000001','7f000000-0000-4000-8000-000000000002','synthetic scratch fixture'
 FROM public.mp_generation_native_profiles n CROSS JOIN unnest(ARRAY['code-a','code-b','code-z']) c;
COMMIT;
