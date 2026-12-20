-- Scratch native private metadata binding; no real bytes or storage.
\set ON_ERROR_STOP 1
\ir 79_admin_helpers.sql
BEGIN;
DO $test$
DECLARE w record; w2 record; admin text:='66000000-0000-4000-8000-000000000001'; admin2 text:='66000000-0000-4000-8000-000000000002';
 mgr uuid:=gen_random_uuid(); sales uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
 g bigint; rv bigint; rid uuid; cr_grant uuid; oid uuid; bid uuid; legacy_id uuid; doc jsonb; q record;
 vin text:='1HGCM82633A004352'; digest text:=repeat('a9',32); object_digest text:=repeat('b9',32);
BEGIN
 SELECT * INTO w FROM alx_test.world();
 SELECT * INTO w2 FROM alx_test.world();
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES(w.tenant,mgr,'manager',now()),(w.tenant,sales,'sales',now()),(w2.tenant,outsider,'manager',now());
 INSERT INTO public.mp_test_global_admins(id) VALUES(admin2::uuid) ON CONFLICT DO NOTHING;
 PERFORM pg_temp.act(admin);
 PERFORM public.mp_admin_set_platform_policy(0,
  '{"channels":["marketpass","customer-room","website-vdp"],"conditions":{"new":true,"used":true,"cpo":true},"defaults":{"newMode":"original","usedMode":"original","cpoMode":"original","seasonMode":"year-round"}}','policy');
 PERFORM public.mp_set_rooftop_climate(w.tenant,w.store,0,27.95,-82.46,'FL','US','America/New_York','florida-subtropical','NOAA 1991-2020 normals',1,'verified');
 PERFORM public.mp_admin_set_rooftop_privilege(w.tenant,w.store,0,'grant','pilot');
 PERFORM public.mp_admin_set_rooftop_families(w.tenant,w.store,1,true,false,'cinematic only');
 SELECT revision INTO g FROM public.mp_media_platform_control WHERE singleton;
 SELECT revision INTO rv FROM public.mp_media_rooftop_control WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM public.mp_admin_set_rooftop_controls(w.tenant,w.store,g,rv,pg_temp.flags('{"enabled":true,"preparation":true,"geographic":true,"seasonal":true,"marketpass":true,"customer_room":true,"used_enhancement":true,"representative_used":true,"cpo":true}'),'pilot grants');
 PERFORM pg_temp.bg(w.tenant,'signature-v1','summer',repeat('c1',32));
 UPDATE public.mp_dealer_media_preferences p SET platform_revision=g2.revision,rooftop_revision=r2.revision
  FROM public.mp_media_platform_control g2, public.mp_media_rooftop_control r2 WHERE g2.singleton AND r2.tenant_id=w.tenant AND r2.store_id=w.store AND p.tenant_id=w.tenant AND p.store_id=w.store;



 -- Enable delivery in the disposable fixture only. Production switches unchanged.
 UPDATE public.mp_media_platform_control SET delivery=true WHERE singleton;
 UPDATE public.mp_media_rooftop_control SET customer_room=true WHERE tenant_id=w.tenant AND store_id=w.store;
 cr_grant:=public.mp_issue_artwork_placement_grant(w.tenant,w.store,'autofilm','customer-room',clock_timestamp()+interval '1 hour','scratch native grant');
 INSERT INTO public.mp_customer_room_settings(tenant_id,store_id,revision,imagery,composition,updated_by)
 VALUES(w.tenant,w.store,1,'artwork','CR-01',mgr);

 PERFORM pg_temp.act(admin);
 rid:=public.mp_cr_native_submit('CR-01','cr-mobile','daylight',780,576,digest,repeat('ab',32),'scratch native layout');
 PERFORM pg_temp.act(admin2);
 PERFORM public.mp_cr_native_decide(rid,'approved','scratch independent approval');
 SELECT * INTO q FROM public.mp_snapshot_state WHERE stay_id=w.stay;
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
 VALUES(w.tenant,object_digest,w.tenant::text||'/'||object_digest||'.webp','image/webp',3,780,576,statement_timestamp()-interval '1 second') RETURNING id INTO oid;
 INSERT INTO public.mp_cr_native_object_binding(tenant_id,store_id,stay_id,instance_id,vin,review_id,object_id,object_sha,
 configuration_sha,appearance_sha,evidence_sha,source_revision,snapshot_revision,custody_seq,settings_revision,rights_valid_until,submitted_by)
 VALUES(w.tenant,w.store,w.stay,w.instance,vin,rid,oid,object_digest,repeat('e',64),repeat('9',64),repeat('ac',32),
 q.source_revision,q.revision,public.mp_custody_seq(w.instance),1,clock_timestamp()+interval '1 hour',admin::uuid) RETURNING id INTO bid;
 PERFORM pg_temp.ok(public.mp_cr_native_object_current(w.tenant,w.store,w.instance,vin,'cr-mobile','daylight',cr_grant,bid) IS NULL,'pending object binding not eligible');
 UPDATE public.mp_cr_native_object_binding SET status='approved',reviewed_by=admin2::uuid,reviewed_at=clock_timestamp(),review_reason='scratch independent object review' WHERE id=bid;
 doc:=public.mp_cr_native_object_current(w.tenant,w.store,w.instance,vin,'cr-mobile','daylight',cr_grant,bid);
 PERFORM pg_temp.ok(doc->>'objectSha'=object_digest AND doc->>'reviewId'=rid::text AND doc->>'bindingId'=bid::text AND doc->>'bytesAuthorized'='false' AND doc->>'publicationAuthorized'='false' AND NOT doc ? 'storageKey','exact native object metadata without delivery authority');
 PERFORM pg_temp.ok(public.mp_cr_native_object_current(w2.tenant,w2.store,w.instance,vin,'cr-mobile','daylight',cr_grant,bid) IS NULL,'cross-rooftop denied');
 PERFORM pg_temp.ok(public.mp_cr_native_object_current(w.tenant,w.store,w2.instance,vin,'cr-mobile','daylight',cr_grant,bid) IS NULL,'wrong vehicle denied');
 PERFORM pg_temp.ok(public.mp_cr_native_object_current(w.tenant,w.store,w.instance,vin,'cr-tablet','daylight',cr_grant,bid) IS NULL,'wrong profile denied');
 PERFORM pg_temp.ok(public.mp_cr_native_object_current(w.tenant,w.store,w.instance,vin,'cr-mobile','dusk',cr_grant,bid) IS NULL,'wrong scene denied');
 PERFORM pg_temp.ok(public.mp_cr_native_object_current(w.tenant,w.store,w.instance,vin,'cr-mobile','daylight',w.grant_id,bid) IS NULL,'wrong grant denied');
 PERFORM pg_temp.ok(public.mp_cr_native_object_current(w.tenant,w.store,w.instance,vin,'cr-mobile','daylight',cr_grant,gen_random_uuid()) IS NULL,'unknown binding denied');
 UPDATE public.mp_customer_room_settings SET revision=2 WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM pg_temp.ok(public.mp_cr_native_object_current(w.tenant,w.store,w.instance,vin,'cr-mobile','daylight',cr_grant,bid) IS NULL,'settings revision invalidates binding');
 UPDATE public.mp_customer_room_settings SET revision=1 WHERE tenant_id=w.tenant AND store_id=w.store;
 UPDATE public.mp_snapshot_controls SET serving_paused=true WHERE id;
 PERFORM pg_temp.ok(public.mp_cr_native_object_current(w.tenant,w.store,w.instance,vin,'cr-mobile','daylight',cr_grant,bid) IS NULL,'serving pause denies binding');
 UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;
 PERFORM pg_temp.ok(pg_temp.raises_like(format('UPDATE public.mp_cr_native_object_binding SET evidence_sha=repeat(''0'',64) WHERE id=%L',bid),'42501','immutable'),'binding evidence immutable');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('DELETE FROM public.mp_cr_native_object_binding WHERE id=%L',bid),'42501','cannot be deleted'),'binding history cannot be deleted');
 PERFORM pg_temp.ok(NOT has_table_privilege('service_role','public.mp_cr_native_object_binding','INSERT') AND NOT has_function_privilege('authenticated','public.mp_cr_native_object_current(uuid,uuid,uuid,text,text,text,uuid,uuid)','EXECUTE'),'service-only read and no direct client writes');
 UPDATE public.mp_cr_native_object_binding SET status='revoked',revoked_by=admin2::uuid,revoked_at=clock_timestamp(),revoke_reason='scratch revoked' WHERE id=bid;
 PERFORM pg_temp.ok(public.mp_cr_native_object_current(w.tenant,w.store,w.instance,vin,'cr-mobile','daylight',cr_grant,bid) IS NULL,'revoked binding denied');
END $test$;
ROLLBACK;
