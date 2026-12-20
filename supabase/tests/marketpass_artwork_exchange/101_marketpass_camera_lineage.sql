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
 pin jsonb; auth_id uuid; jid uuid; oid uuid; lease record; lineage jsonb; result_sha text; fp2 text;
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
 -- Exercise the actual queue, lease, dispatch, completion and review RPCs with synthetic data.
 UPDATE public.mp_generation_control SET emergency_stop=false,exclusions_imported=true WHERE singleton;
 INSERT INTO public.mp_generation_price_book(provider,model,revision,unit_cents,unit_pixels,active)
 VALUES('mock','fixture','v1',1,1048576,true);
 INSERT INTO public.mp_generation_budget(period_start,cap_cents)
 VALUES(date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date,10000);
 d:=encode(sha256(convert_to('scratch-camera-pin','UTF8')),'hex');
 PERFORM pg_temp.act(owner_id::text);
 PERFORM public.mp_generation_record_oem_background('nissan','mp-ref02-desktop','cinematic',1920,1080,d,'scratch plate');
 PERFORM pg_temp.act(reviewer::text);
 PERFORM public.mp_generation_approve_oem_background(d);
 PERFORM pg_temp.act(owner_id::text);
 EXECUTE pg_temp.mp_slot('nissan','MP-01','mp-ref02-desktop',d) INTO slot;
 SELECT camera_pin INTO pin FROM public.mp_generation_slots WHERE id=slot;
 PERFORM pg_temp.ok(pin->>'fingerprint'=fp AND pin->>'revision'='2' AND pin->>'evidenceSha'=repeat('5',64)
  AND pin->>'wheels'='straight' AND (pin->>'vehicleYawDeg')::numeric=35 AND (pin->>'cameraHeightM')::numeric=1.2
  AND (pin->>'lensMm')::numeric=50 AND (pin->>'steeringDeg')::numeric=0,'slot captures complete reviewed camera evidence');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('UPDATE public.mp_generation_slots SET camera_pin=NULL WHERE id=%L',slot),'42501','immutable'),'slot pin cannot be erased');
 PERFORM pg_temp.act(reviewer::text);
 PERFORM pg_temp.ok(public.mp_generation_approve_slot(slot),'independent approval accepts current pin');
 PERFORM pg_temp.act(owner_id::text);
 auth_id:=public.mp_generation_authorize(ARRAY['nissan'],5,500,5000,clock_timestamp()+interval '1 day','scratch authorization');
 SELECT job_id INTO jid FROM public.mp_generation_enqueue(auth_id,'scratch-pin-001',pg_temp.mp_spec('nissan','MP-01','mp-ref02-desktop',cfg));
 PERFORM pg_temp.ok((SELECT camera_pin=pin FROM public.mp_generation_jobs WHERE id=jid),'queued job copies slot pin');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('UPDATE public.mp_generation_jobs SET camera_pin=NULL WHERE id=%L',jid),'42501','immutable'),'job pin cannot be erased');
 SELECT * INTO lease FROM public.mp_generation_claim('scratch-worker',60);
 PERFORM pg_temp.ok(lease.job_id=jid AND public.mp_generation_job_camera_pin(jid,lease.lease_token)=pin,'leased worker reads original pin');
 PERFORM pg_temp.ok(public.mp_generation_job_camera_pin(jid,gen_random_uuid()) IS NULL,'incorrect lease cannot read pin');
 PERFORM pg_temp.ok(public.mp_generation_mark_dispatched(jid,lease.lease_token) IS NOT NULL,'current pinned job dispatches');
 lineage:=public.mp_generation_job_lineage(jid,lease.lease_token);
 result_sha:=encode(sha256(convert_to('scratch-camera-output','UTF8')),'hex');
 PERFORM pg_temp.ok(public.mp_generation_complete_private(jid,lease.lease_token,result_sha,0,'scratch receipt',
  'mp-private/generation/'||result_sha||'.webp',100,1920,1080,lineage) IS NOT NULL,'mock completion settles');
 SELECT id INTO oid FROM public.mp_generation_outputs WHERE job_id=jid;
 PERFORM pg_temp.ok((SELECT camera_pin=pin AND state='pending-review' FROM public.mp_generation_outputs WHERE id=oid),'output preserves original job pin');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('UPDATE public.mp_generation_outputs SET camera_pin=NULL WHERE id=%L',oid),'42501','immutable'),'output pin cannot be erased');
 PERFORM pg_temp.act(a);
 PERFORM public.mp_admin_set_camera_geometry('mp-locked-straight',2,'{"vehicleYawDeg":36,"cameraHeightM":1.2,"lensMm":50,"steeringDeg":0,"specRef":"scratch spec revised"}','scratch revision');
 PERFORM pg_temp.act(b);
 fp2:=public.mp_composition_camera_geometry_fingerprint('mp-locked-straight');
 PERFORM public.mp_admin_submit_camera_evidence('mp-locked-straight',3,fp2,'scratch measurements revised',repeat('6',64),'scratch evidence');
 -- An independent third admin must review the new revision.
 INSERT INTO public.mp_test_global_admins(id) VALUES('66000000-0000-4000-8000-000000000003') ON CONFLICT DO NOTHING;
 PERFORM pg_temp.act('66000000-0000-4000-8000-000000000003');
 PERFORM public.mp_admin_review_camera_evidence('mp-locked-straight',3,fp2,'approved','scratch revised review');
 PERFORM pg_temp.act(owner_id::text);
 PERFORM public.mp_generation_record_calibration('mp-locked-straight',fp2);
 PERFORM pg_temp.act(reviewer::text);
 PERFORM public.mp_generation_approve_calibration('mp-locked-straight');
 PERFORM pg_temp.ok(fp2<>fp AND public.mp_generation_calibration_current('mp-locked-straight','straight'),'new calibration is independently approved');
 PERFORM pg_temp.ok((public.mp_generation_slot_for(pg_temp.mp_spec('nissan','MP-01','mp-ref02-desktop',cfg))).id IS NULL,'old slot cannot silently adopt new camera');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_generation_review(%L,''approved'',''scratch review'')',oid),'55000','no longer admissible'),'old output cannot be approved under revised geometry');
 PERFORM pg_temp.ok((SELECT camera_pin=pin FROM public.mp_generation_outputs WHERE id=oid),'historical output pin survives camera revision');
 PERFORM pg_temp.ok(NOT has_function_privilege('authenticated','public.mp_generation_job_camera_pin(uuid,uuid)','EXECUTE')
  AND has_function_privilege('service_role','public.mp_generation_job_camera_pin(uuid,uuid)','EXECUTE'),'worker pin is service-only');
END $$;
ROLLBACK;
