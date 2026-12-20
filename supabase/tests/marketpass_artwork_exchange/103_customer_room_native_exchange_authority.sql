-- Scratch only: independent native CR grant and custody eligibility.
\set ON_ERROR_STOP 1
\ir 79_admin_helpers.sql
BEGIN;
DO $test$
DECLARE w record; w2 record; admin text:='66000000-0000-4000-8000-000000000001'; admin2 text:='66000000-0000-4000-8000-000000000002';
 mgr uuid:=gen_random_uuid(); sales uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
 g bigint; rv bigint; rid uuid; cr_grant uuid; profile text; dims integer[]; digest text; a record;
 vin text:='1HGCM82633A004352';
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
 PERFORM pg_temp.ok((SELECT NOT current FROM public.mp_cr_native_exchange_authority(w.tenant,w.store,w.instance,vin,'autofilm','customer-room','cr-mobile',cr_grant)),'without approved native profile no authority');
 FOR profile,dims IN SELECT * FROM (VALUES ('cr-desktop-wide',ARRAY[1920,382]),('cr-desktop',ARRAY[1536,382]),('cr-tablet',ARRAY[1536,486]),('cr-mobile',ARRAY[780,576]),('cr-showroom',ARRAY[3440,1440])) q LOOP
  digest:=encode(sha256(convert_to('native-custody-'||profile,'UTF8')),'hex');
  PERFORM pg_temp.act(admin);
  rid:=public.mp_cr_native_submit('CR-01',profile,'daylight',dims[1],dims[2],digest,repeat('ab',32),'scratch composition');
  PERFORM pg_temp.ok((SELECT NOT current FROM public.mp_cr_native_exchange_authority(w.tenant,w.store,w.instance,vin,'autofilm','customer-room',profile,cr_grant)),'pending review does not authorize');
  PERFORM pg_temp.act(admin2);
  PERFORM public.mp_cr_native_decide(rid,'approved','scratch independent review');
  SELECT * INTO a FROM public.mp_cr_native_exchange_authority(w.tenant,w.store,w.instance,vin,'autofilm','customer-room',profile,cr_grant);
  PERFORM pg_temp.ok(a.current AND a.entitled AND a.placement_authorized AND a.custody_verified AND a.in_stock AND a.stay_id=w.stay,'exact approved native profile and live custody eligible');
  PERFORM pg_temp.ok((SELECT NOT current FROM public.mp_cr_native_exchange_authority(w.tenant,w.store,w.instance,vin,'autofilm','customer-room',profile,w.grant_id)),'MarketPASS grant cannot authorize native Customer Room');
  PERFORM pg_temp.ok((SELECT NOT current FROM public.mp_cr_native_exchange_authority(w2.tenant,w2.store,w.instance,vin,'autofilm','customer-room',profile,cr_grant)),'cross-tenant request refused');
  PERFORM pg_temp.ok((SELECT NOT current FROM public.mp_cr_native_exchange_authority(w.tenant,w.store,w2.instance,vin,'autofilm','customer-room',profile,cr_grant)),'wrong vehicle instance refused');
  PERFORM pg_temp.ok((SELECT NOT current FROM public.mp_cr_native_exchange_authority(w.tenant,w.store,w.instance,vin,'autofilm','marketpass',profile,cr_grant)),'wrong destination refused');
  PERFORM public.mp_cr_native_decide(rid,'revoked','scratch revoke');
  PERFORM pg_temp.ok((SELECT NOT current FROM public.mp_cr_native_exchange_authority(w.tenant,w.store,w.instance,vin,'autofilm','customer-room',profile,cr_grant)),'revoked review closes eligibility');
 END LOOP;
 PERFORM pg_temp.act(admin);
 rid:=public.mp_cr_native_submit('CR-01','cr-mobile','dusk',780,576,repeat('ad',32),repeat('ab',32),'scratch dusk');
 PERFORM pg_temp.act(admin2);
 PERFORM public.mp_cr_native_decide(rid,'approved','scratch independent review');
 PERFORM pg_temp.ok((SELECT NOT current FROM public.mp_cr_native_exchange_authority(w.tenant,w.store,w.instance,vin,'autofilm','customer-room','wide-16x9',cr_grant)),'generic ratio not a native profile');
 UPDATE public.mp_customer_room_settings SET imagery='original',composition=NULL WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM pg_temp.ok((SELECT NOT current FROM public.mp_cr_native_exchange_authority(w.tenant,w.store,w.instance,vin,'autofilm','customer-room','cr-mobile',cr_grant)),'original-only dealer choice refuses artwork');
 UPDATE public.mp_customer_room_settings SET imagery='artwork',composition='CR-01' WHERE tenant_id=w.tenant AND store_id=w.store;
 UPDATE public.app_entitlements SET status='past_due' WHERE tenant_id=w.tenant AND app_slug='autofilm';
 PERFORM pg_temp.ok((SELECT NOT current FROM public.mp_cr_native_exchange_authority(w.tenant,w.store,w.instance,vin,'autofilm','customer-room','cr-mobile',cr_grant)),'inactive entitlement refuses');
 UPDATE public.app_entitlements SET status='active' WHERE tenant_id=w.tenant AND app_slug='autofilm';
 UPDATE public.mp_autofilm_rooftop_stores SET enabled=false WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM pg_temp.ok((SELECT NOT current FROM public.mp_cr_native_exchange_authority(w.tenant,w.store,w.instance,vin,'autofilm','customer-room','cr-mobile',cr_grant)),'disabled mapping refuses');
 UPDATE public.mp_autofilm_rooftop_stores SET enabled=true WHERE tenant_id=w.tenant AND store_id=w.store;
 UPDATE public.mp_snapshot_controls SET serving_paused=true WHERE id;
 PERFORM pg_temp.ok((SELECT NOT current FROM public.mp_cr_native_exchange_authority(w.tenant,w.store,w.instance,vin,'autofilm','customer-room','cr-mobile',cr_grant)),'serving pause refuses');
 UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;
 PERFORM pg_temp.ok((SELECT current FROM public.mp_cr_native_exchange_authority(w.tenant,w.store,w.instance,vin,'autofilm','customer-room','cr-mobile',cr_grant)),'restored controls restore eligibility');
 PERFORM pg_temp.ok(NOT has_function_privilege('authenticated','public.mp_cr_native_exchange_authority(uuid,uuid,uuid,text,text,text,text,uuid)','EXECUTE') AND has_function_privilege('service_role','public.mp_cr_native_exchange_authority(uuid,uuid,uuid,text,text,text,text,uuid)','EXECUTE'),'service-only authority read');
END $test$;
ROLLBACK;
