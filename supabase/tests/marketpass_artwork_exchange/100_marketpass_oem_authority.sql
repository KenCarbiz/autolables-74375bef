-- Scratch only: exact OEM background authority on both destinations.
\set ON_ERROR_STOP 1
\ir 79_admin_helpers.sql
BEGIN;
CREATE FUNCTION pg_temp.mp_spec(p_oem text,p_code text,p_profile text,p_cfg text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('oem',p_oem,'destination',m.destination,'backgroundVersion',m.background_version,'compositionCode',p_code,
  'deviceProfile',p_profile,'width',n.width,'height',n.height,'configurationSha',p_cfg,'manifestRevision',n.manifest_revision)
 FROM public.mp_generation_composition_matrix m JOIN public.mp_generation_native_profiles n USING(device_profile)
 WHERE m.composition_code=p_code AND m.device_profile=p_profile $$;
CREATE FUNCTION pg_temp.mp_slot(p_oem text,p_code text,p_profile text,p_sha text) RETURNS text LANGUAGE sql AS $$
 SELECT format('SELECT public.mp_generation_register_slot(%L,%L,%L,%L,%L,%s,%s,%L,%L,%L,%L)',
 n.manifest_revision,m.destination,m.background_version,p_code,p_profile,n.width,n.height,m.composition_sha,p_sha,'scratch slot',p_oem)
 FROM public.mp_generation_composition_matrix m JOIN public.mp_generation_native_profiles n USING(device_profile)
 WHERE m.composition_code=p_code AND m.device_profile=p_profile $$;
DO $$
DECLARE a text:='66000000-0000-4000-8000-000000000001'; b text:='66000000-0000-4000-8000-000000000002';
 owner_id uuid:='73000000-0000-4000-8000-000000000001'; reviewer uuid:='73000000-0000-4000-8000-000000000002';
 o text; other text; v text; code text; d text; cross_d text; slot uuid; fp text; cfg text:=repeat('a7',32); hist text;
BEGIN
 INSERT INTO public.mp_test_global_admins(id) VALUES(a::uuid),(b::uuid) ON CONFLICT DO NOTHING;
 UPDATE public.mp_generation_control SET mode='mock' WHERE singleton;
 INSERT INTO public.mp_generation_owners(user_id) VALUES(owner_id);
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES(reviewer);
 PERFORM pg_temp.act(a);
 PERFORM public.mp_admin_set_camera_geometry('mp-locked-straight',1,'{"vehicleYawDeg":35,"cameraHeightM":1.2,"lensMm":50,"steeringDeg":0,"specRef":"scratch spec"}','scratch test');
 fp:=public.mp_composition_camera_geometry_fingerprint('mp-locked-straight');
 PERFORM public.mp_admin_submit_camera_evidence('mp-locked-straight',2,fp,'scratch measurements',repeat('5',64),'scratch test');
 PERFORM pg_temp.act(b);
 PERFORM public.mp_admin_review_camera_evidence('mp-locked-straight',2,fp,'approved','scratch review');
 PERFORM pg_temp.act(owner_id::text);
 PERFORM public.mp_generation_record_calibration('mp-locked-straight',fp);
 PERFORM pg_temp.act(reviewer::text);
 PERFORM public.mp_generation_approve_calibration('mp-locked-straight');
 INSERT INTO public.mp_generation_oem_catalogs(oem,model_year,model,catalog_sha256,source_kind,evidence_ref,pinned_by)
 SELECT x,2027,'synthetic-model',repeat('f',64),'oem-order-guide','scratch evidence',owner_id FROM unnest(ARRAY['nissan','hyundai','volkswagen','infiniti']) x;
 INSERT INTO public.mp_generation_configuration_evidence(configuration_sha,oem,model_year,model,catalog_sha256,source_kind,source_document_sha,registered_by)
 SELECT cfg,x,2027,'synthetic-model',repeat('f',64),'oem-window-sticker',repeat('9',64),owner_id FROM unnest(ARRAY['nissan','hyundai','volkswagen','infiniti']) x;
 PERFORM pg_temp.act(owner_id::text);
 SELECT sha256 INTO hist FROM public.mp_historical_artwork_digests LIMIT 1;
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.mp_slot(NULL,'MP-01','mp-ref02-desktop',repeat('a',64)),'22023','must name'),
  'generic MarketPASS slots are refused');
 PERFORM pg_temp.ok(pg_temp.raises_like('SELECT public.mp_generation_record_oem_background(''nissan'',''mp-ref02-desktop'',''cinematic'',1921,1080,repeat(''a'',64),''fixture'')','22023','not native'),
  'wrong native dimensions refused');
 PERFORM pg_temp.ok(pg_temp.raises_like('SELECT public.mp_generation_record_oem_background(''nissan'',''mp-ref02-desktop'',''straight-on'',1920,1080,repeat(''a'',64),''fixture'')','22023','not in the composition matrix'),
  'Inventory-only background version refused for MarketPASS');
 PERFORM pg_temp.ok(hist IS NOT NULL AND pg_temp.raises_like(format('SELECT public.mp_generation_record_oem_background(''nissan'',''mp-ref02-desktop'',''cinematic'',1920,1080,%L,''fixture'')',hist),'22023','excluded'),
  'historical bytes are refused');
 FOREACH o IN ARRAY ARRAY['nissan','hyundai','volkswagen','infiniti'] LOOP
  FOREACH v IN ARRAY ARRAY['cinematic','daylight'] LOOP
   code:=CASE v WHEN 'cinematic' THEN 'MP-01' ELSE 'MP-03' END;
   d:=encode(sha256(convert_to('scratch-'||o||'-'||v,'UTF8')),'hex');
   PERFORM pg_temp.act(owner_id::text);
   PERFORM public.mp_generation_record_oem_background(o,'mp-ref02-desktop',v,1920,1080,d,'scratch plate evidence');
   PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.mp_slot(o,code,'mp-ref02-desktop',d),'55000','no approved'),
     o||' '||v||' pending plate is refused');
   PERFORM pg_temp.act(reviewer::text);
   PERFORM pg_temp.ok(public.mp_generation_approve_oem_background(d),o||' '||v||' independent approval');
   PERFORM pg_temp.act(owner_id::text);
   FOREACH other IN ARRAY ARRAY['nissan','hyundai','volkswagen','infiniti'] LOOP
    IF other<>o THEN
     PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.mp_slot(other,code,'mp-ref02-desktop',d),'55000','no approved'),
      o||' '||v||' plate cannot be used by '||other);
    END IF;
   END LOOP;
   EXECUTE pg_temp.mp_slot(o,code,'mp-ref02-desktop',d) INTO slot;
   PERFORM pg_temp.act(reviewer::text);
   PERFORM pg_temp.ok(public.mp_generation_approve_slot(slot),o||' '||v||' slot independently approved');
   PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.mp_spec(o,code,'mp-ref02-desktop',cfg))='ok',o||' '||v||' exact OEM admitted');
  END LOOP;
 END LOOP;
 FOREACH o IN ARRAY ARRAY['nissan','hyundai','volkswagen','infiniti'] LOOP
  PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_missing_slots_core(o,cfg,'2026-12-11-r2') x WHERE x.spec->>'destination'='marketpass')=2,
   o||' missing planner sees only own two MarketPASS slots');
 END LOOP;
 d:=encode(sha256(convert_to('scratch-nissan-cinematic','UTF8')),'hex');
 PERFORM pg_temp.act(reviewer::text);
 PERFORM public.mp_generation_withdraw_oem_background(d,'scratch withdrawal');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.mp_spec('nissan','MP-01','mp-ref02-desktop',cfg))='oem-background-not-approved',
  'withdrawal blocks only affected OEM slot');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.mp_spec('hyundai','MP-01','mp-ref02-desktop',cfg))='ok',
  'other OEM remains admissible');
 PERFORM pg_temp.act(owner_id::text);
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_generation_record_oem_background(''nissan'',''mp-ref02-desktop'',''cinematic'',1920,1080,%L,''fixture'')',d),'23505','never reused'),
  'withdrawn digest cannot be reused');
END $$;
ROLLBACK;
