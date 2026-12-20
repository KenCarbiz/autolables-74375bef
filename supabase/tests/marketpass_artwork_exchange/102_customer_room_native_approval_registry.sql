-- Scratch only, no production approvals.
\set ON_ERROR_STOP 1
\ir 79_admin_helpers.sql
BEGIN;
DO $test$
DECLARE w record; w2 record; admin text:='66000000-0000-4000-8000-000000000001'; admin2 text:='66000000-0000-4000-8000-000000000002';
 mgr uuid:=gen_random_uuid(); sales uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
 g bigint; rv bigint; rid uuid; p text; dims integer[]; sc text; digest text; evidence text:=repeat('ab',32); hist text; outdoc jsonb;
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


 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_cr_native_composition_review),'registry starts empty');
 PERFORM pg_temp.ok(public.mp_customer_room_granted(w.tenant,w.store),'fixture has independent Customer Room grant');
 -- Synthetic dealer selection: do not alter existing approved composition catalog.
 INSERT INTO public.mp_customer_room_settings(tenant_id,store_id,revision,imagery,composition,updated_by)
 VALUES(w.tenant,w.store,1,'artwork','CR-01',mgr);
 PERFORM pg_temp.act(admin);
 SELECT sha256 INTO hist FROM public.mp_historical_artwork_digests LIMIT 1;
 PERFORM pg_temp.ok(hist IS NOT NULL AND pg_temp.raises_like(format('SELECT public.mp_cr_native_submit(''CR-01'',''cr-mobile'',''daylight'',780,576,%L,%L,''scratch review'')',hist,evidence),'22023','excluded'),'historical composition digest refused');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_cr_native_submit(''MP-01'',''cr-mobile'',''daylight'',780,576,repeat(''a'',64),repeat(''b'',64),''scratch review'')','23514'),'MarketPASS code refused');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_cr_native_submit(''CR-01'',''cr-mobile'',''daylight'',781,576,repeat(''a'',64),repeat(''b'',64),''scratch review'')','23514'),'incorrect native geometry refused');
 FOR p,dims IN SELECT * FROM (VALUES ('cr-desktop-wide',ARRAY[1920,382]),('cr-desktop',ARRAY[1536,382]),('cr-tablet',ARRAY[1536,486]),('cr-mobile',ARRAY[780,576]),('cr-showroom',ARRAY[3440,1440])) q LOOP
  FOREACH sc IN ARRAY ARRAY['daylight','dusk'] LOOP
   digest:=encode(sha256(convert_to(p||sc,'UTF8')),'hex');
   PERFORM pg_temp.act(admin);
   rid:=public.mp_cr_native_submit('CR-01',p,sc,dims[1],dims[2],digest,evidence,'scratch layout review');
   PERFORM pg_temp.ok(public.mp_cr_native_review_current(w.tenant,w.store,'CR-01',p,sc,digest) IS NULL,'pending not eligible');
   PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_cr_native_decide(%L,''approved'',''scratch self review'')',rid),'42501','independent'),'self-approval rejected');
   PERFORM pg_temp.act(admin2);
   PERFORM pg_temp.ok(public.mp_cr_native_decide(rid,'approved','scratch independent review'),'independent approval');
   outdoc:=public.mp_cr_native_review_current(w.tenant,w.store,'CR-01',p,sc,digest);
   PERFORM pg_temp.ok(outdoc->>'family'='customer-room-signature' AND outdoc->>'profile'=p AND outdoc->>'scene'=sc AND outdoc->>'bytesAuthorized'='false' AND outdoc->>'publicationAuthorized'='false','exact native review is not delivery authorization');
   PERFORM pg_temp.ok(public.mp_cr_native_review_current(w2.tenant,w2.store,'CR-01',p,sc,digest) IS NULL,'different rooftop denied');
   PERFORM pg_temp.ok(public.mp_cr_native_review_current(w.tenant,w.store,'CR-01',p,sc,repeat('0',64)) IS NULL,'wrong composition digest denied');
   PERFORM pg_temp.ok(pg_temp.raises_like(format('UPDATE public.mp_cr_native_composition_review SET review_evidence_sha=repeat(''0'',64) WHERE id=%L',rid),'42501','immutable'),'evidence immutable');
   PERFORM pg_temp.ok(public.mp_cr_native_decide(rid,'revoked','scratch revocation'),'approved review may be revoked');
   PERFORM pg_temp.ok(public.mp_cr_native_review_current(w.tenant,w.store,'CR-01',p,sc,digest) IS NULL,'revocation closes exact review');
   PERFORM pg_temp.ok(NOT public.mp_cr_native_decide(rid,'approved','scratch replay'),'revocation is terminal');
  END LOOP;
 END LOOP;
 PERFORM pg_temp.ok(NOT has_table_privilege('authenticated','public.mp_cr_native_composition_review','INSERT') AND NOT has_table_privilege('service_role','public.mp_cr_native_composition_review','UPDATE'),'no direct client or service review writes');
 PERFORM pg_temp.ok(NOT has_function_privilege('anon','public.mp_cr_native_review_current(uuid,uuid,text,text,text,text)','EXECUTE') AND NOT has_function_privilege('authenticated','public.mp_cr_native_review_current(uuid,uuid,text,text,text,text)','EXECUTE'),'reference read is service only');
 PERFORM pg_temp.ok(pg_temp.raises_like('DELETE FROM public.mp_cr_native_composition_review','42501','cannot be deleted'),'review history cannot be deleted');
END $test$;
ROLLBACK;
