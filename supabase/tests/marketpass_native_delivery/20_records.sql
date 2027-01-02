-- The records: what can be written, by whom, and what can never be undone.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
BEGIN;
SELECT pg_temp.make('new','new');
SELECT pg_temp.make('used','used');
SELECT pg_temp.make('beside','used','used');
-- p_sql raises p_state; with p_edits applied to a command it stops raising that.
CREATE FUNCTION pg_temp.barred(p_name text,p_sql text,p_state text,p_edits text[] DEFAULT NULL,p_text text DEFAULT '') RETURNS void LANGUAGE sql AS
 $$ SELECT pg_temp.plant(p_name,'',format('pg_temp.raises_like(%L,%L,%L)',p_sql,p_state,p_text),p_edits) $$;
DO $$
DECLARE w cw%ROWTYPE; u cw%ROWTYPE; s cw%ROWTYPE; mgr uuid:=gen_random_uuid(); own text:='66000000-0000-4000-8000-000000000001'; rev text:='66000000-0000-4000-8000-000000000002';
 c text; who text; a text:=nd_test.sha('fresh-a'); hist text; r text; src uuid:=gen_random_uuid(); car uuid:=gen_random_uuid(); p uuid; doc jsonb:=nd_test.document('SPORT','KAD'); again text;
 cmds text[]; flag text:='public.mp_admin_flag_calibration_digest(text,text)'; appr text:='public.mp_admin_approve_artwork_delivery(uuid,uuid,text,text,text,text[],text)';
 dcd text:='public.mp_admin_record_vehicle_decode(uuid)'; dec text:='public.mp_reviewer_decide_vehicle_photograph(uuid,text,text,text)'; itk text:='public.mp_admin_intake_vehicle_photograph(uuid,text,text,bigint,integer,integer,text,text)';
BEGIN
 SELECT * INTO w FROM cw WHERE k='new'; SELECT * INTO u FROM cw WHERE k='used'; SELECT * INTO s FROM cw WHERE k='beside';
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES(w.tenant,mgr,'owner',now()),(u.tenant,mgr,'owner',now());
 INSERT INTO public.vehicle_listings(id,tenant_id,vin,slug) VALUES(car,u.tenant,'TESTCAR12V4567890','synthetic-'||car);
 INSERT INTO public.vehicle_source_records(id,tenant_id,vehicle_id,vin,source_kind,source_name,payload,payload_checksum) VALUES(src,u.tenant,car,'TESTCAR12V4567890','vin_decode','synthetic decoder','{"a":1}','c1');
 INSERT INTO public.vehicle_facts(tenant_id,vehicle_id,fact_key,fact_value,source_kind,source_record_id,confidence,authority)
  SELECT u.tenant,car,k,jsonb_build_object('v',v),'vin_decode',src,'HIGH','manufacturer' FROM (VALUES('model_year','2027'),('make','Infiniti'),('model','QX60')) f(k,v);
 cmds:=ARRAY[
  'SELECT public.mp_admin_set_marketpass_layouts(''new'',1,ARRAY[''02-advisor''],''widen'')',
  format('SELECT public.mp_admin_flag_calibration_digest(%L,''synthetic'')',a),
  format('SELECT public.mp_admin_record_configuration_document(%L)',doc),
  format('SELECT public.mp_admin_record_vehicle_decode(%L)',src),
  format('SELECT public.mp_admin_intake_vehicle_photograph(%L,%L,''image/jpeg'',1,1,1,''synthetic'',''synthetic'')',u.stay,a),
  format('SELECT public.mp_admin_revoke_vehicle_photograph(%L,''synthetic'')',u.photograph),
  format('SELECT public.mp_admin_revoke_artwork_delivery(%L,''synthetic'')',w.approval),
  format('SELECT public.mp_admin_approve_artwork_delivery(%L,%L,%L,%L,%L,ARRAY[''02-advisor''],''synthetic'')',w.tenant,w.rendition,w.object_sha,w.master_sha,w.background_sha),
  format('SELECT public.mp_reviewer_decide_vehicle_photograph(%L,''approved'',''TESTCAR12V4567890'',''synthetic'')',u.photograph),
  format('SELECT public.mp_reviewer_verify_digest(%L,false,1920,1080,''synthetic'')',w.object_sha)];
 -- Only Super Admin writes, and only the independent reviewer reviews.
 FOREACH who IN ARRAY ARRAY[mgr::text,NULL] LOOP
  PERFORM pg_temp.act(who);
  FOREACH c IN ARRAY cmds LOOP PERFORM pg_temp.ok(pg_temp.raises(c,'42501'),CASE WHEN who IS NULL THEN 'signed out' ELSE 'a dealership owner' END||' is refused: '||substring(c FROM 'public\.(\w+)')); END LOOP;
 END LOOP;
 PERFORM pg_temp.act(rev);
 FOREACH c IN ARRAY cmds[1:8] LOOP PERFORM pg_temp.ok(pg_temp.raises(c,'42501'),'the reviewer is refused: '||substring(c FROM 'public\.(\w+)')); END LOOP;
 PERFORM pg_temp.act(own);
 FOREACH c IN ARRAY cmds[9:10] LOOP PERFORM pg_temp.ok(pg_temp.raises(c,'42501'),'Super Admin is refused: '||substring(c FROM 'public\.(\w+)')); END LOOP;
 PERFORM pg_temp.act(mgr::text);
 PERFORM pg_temp.barred('only Super Admin approves delivery',cmds[8],'42501',ARRAY[[appr,'v_actor uuid:=public.mp_admin_require_super()','v_actor uuid:=gen_random_uuid()']]);
 PERFORM pg_temp.act(own);

 -- Calibration.
 PERFORM pg_temp.ok((SELECT is_nullable='NO' AND column_default IS NULL FROM information_schema.columns WHERE table_schema='public' AND table_name='mp_artwork_digest_provenance' AND column_name='calibration'),'calibration is NOT NULL with no default');
 PERFORM pg_temp.ok(pg_temp.raises(format('INSERT INTO public.mp_artwork_digest_provenance(sha256,basis,calibration,width,height,facts,facts_sha256,recorded_via) VALUES(%L,''x'',false,2560,1440,''{}'',%L,''x'')',a,a),'23514'),'2560x1440 cannot be stored as anything but calibration');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM pg_proc q WHERE q.pronamespace='public'::regnamespace AND q.proname ~ '^mp_(admin|reviewer)_' AND q.prosrc ~* 'calibration\s*=\s*false'),'no command sets calibration to false');
 r:=public.mp_admin_flag_calibration_digest(a,'made outside the queue');
 PERFORM pg_temp.ok((SELECT calibration AND basis='flagged' FROM public.mp_artwork_digest_provenance WHERE sha256=a),'an unknown render can be flagged as calibration');
 r:=public.mp_admin_flag_calibration_digest(w.object_sha,'synthetic');
 PERFORM pg_temp.ok((SELECT calibration AND flagged_by=own::uuid FROM public.mp_artwork_digest_provenance WHERE sha256=w.object_sha),'a recorded digest can be flagged as calibration');
 FOREACH c IN ARRAY ARRAY[a,w.object_sha] LOOP PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_artwork_digest_provenance SET calibration=false WHERE sha256=%L',c),'42501'),'a calibration flag is never cleared, even by the table owner'); END LOOP;
 FOREACH c IN ARRAY ARRAY['mp_artwork_configuration_documents','mp_vehicle_photograph_subjects','mp_vehicle_photographs','mp_vehicle_photograph_decisions','mp_artwork_delivery_approvals','mp_artwork_digest_provenance','mp_artwork_digest_verifications'] LOOP
  PERFORM pg_temp.ok(pg_temp.raises('DELETE FROM public.'||c,'42501') AND pg_temp.raises('TRUNCATE public.'||c||' CASCADE','42501'),c||' is never deleted');
 END LOOP;
 SELECT sha256 INTO hist FROM public.mp_historical_artwork_digests ORDER BY 1 LIMIT 1;
 PERFORM pg_temp.barred('a historical image is never taken in as a photograph',format('SELECT public.mp_admin_intake_vehicle_photograph(%L,%L,''image/jpeg'',1,1,1,''synthetic'',''synthetic'')',u.stay,hist),'42501',
  ARRAY[[itk,'public.mp_generation_digest_excluded_direct(p_sha)','false']]);

 -- Layout allow-list.
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_set_marketpass_layouts(''new'',1,ARRAY[''09-new''],''synthetic'')','23514') AND pg_temp.raises('SELECT public.mp_admin_set_marketpass_layouts(''new'',1,ARRAY[NULL]::text[],''synthetic'')','23514')
  AND pg_temp.raises('SELECT public.mp_admin_set_marketpass_layouts(''demo'',0,ARRAY[''01-overview''],''synthetic'')','23514'),'only the eight registered layouts and three conditions');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_set_marketpass_layouts(''new'',0,ARRAY[''01-overview''],''synthetic'')','40001') AND pg_temp.raises('SELECT public.mp_admin_set_marketpass_layouts(''new'',1,ARRAY[''01-overview''],'' '')','22023'),'a stale revision or a missing reason is refused');
 r:=public.mp_admin_set_marketpass_layouts('new',1,ARRAY['01-overview'],'narrow it')::text;
 PERFORM pg_temp.ok(r='2' AND (SELECT count(*) FROM public.mp_media_admin_audit WHERE subject='marketpass-layouts:new' AND revision=2 AND reason='narrow it' AND before_state->'layouts'='["01-overview","07-dealership"]')=1,'a change is revisioned and audited');

 -- Configuration documents.
 INSERT INTO public.mp_generation_configuration_evidence(configuration_sha,oem,model_year,model,catalog_sha256,source_kind,source_document_sha,registered_by)
  VALUES(public.mp_artwork_configuration_digest(doc),'infiniti',2027,'QX60',nd_test.sha('catalog'),'oem-window-sticker',nd_test.sha('sticker-3'),own::uuid);
 PERFORM pg_temp.ok(pg_temp.raises_like(format('INSERT INTO public.mp_artwork_configuration_documents(configuration_sha,oem,document,recorded_by) VALUES(%L,''infiniti'',%L,%L)',public.mp_artwork_configuration_digest(doc),jsonb_set(doc,'{identity,paint_code}','"XXX"'),own),'23514','digest'),'a digest cannot be given other paint');
 PERFORM pg_temp.plant('the same, with the digest constraint removed','ALTER TABLE public.mp_artwork_configuration_documents DROP CONSTRAINT mp_artwork_configuration_document_digest',
  format('NOT pg_temp.raises(%L,''23514'')',format('INSERT INTO public.mp_artwork_configuration_documents(configuration_sha,oem,document,recorded_by) VALUES(%L,''infiniti'',%L,%L)',public.mp_artwork_configuration_digest(doc),jsonb_set(doc,'{identity,paint_code}','"XXX"'),own)));
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_configuration_document(%L)',jsonb_set(doc,'{identity,paint_code}','"XXX"')),'23503'),'a document nobody registered as evidence is refused');
 again:=public.mp_admin_record_configuration_document(doc);
 PERFORM pg_temp.ok(again=public.mp_artwork_configuration_digest(doc) AND pg_temp.raises(format('SELECT public.mp_admin_record_configuration_document(%L)',doc),'23505') AND pg_temp.raises('UPDATE public.mp_artwork_configuration_documents SET document=document','42501'),'the registered document is recorded once');

 -- Decodes.
 PERFORM pg_temp.barred('a decode whose year contradicts the VIN',format('UPDATE public.vehicle_facts SET fact_value=''{"v":"2026"}'' WHERE fact_key=''model_year'' AND source_record_id=%L;SELECT public.mp_admin_record_vehicle_decode(%L)',src,src),'23514',NULL,'mp_vehicle_decode_year');
 PERFORM pg_temp.plant('the same, with the year constraint removed','ALTER TABLE public.mp_vehicle_decode_records DROP CONSTRAINT mp_vehicle_decode_year',
  format('NOT pg_temp.raises(%L,''23514'')',format('UPDATE public.vehicle_facts SET fact_value=''{"v":"2026"}'' WHERE fact_key=''model_year'' AND source_record_id=%L;SELECT public.mp_admin_record_vehicle_decode(%L)',src,src)));
 PERFORM pg_temp.barred('a marketplace feed is not a decode',format('UPDATE public.vehicle_source_records SET source_kind=''marketcheck'' WHERE id=%L;UPDATE public.vehicle_facts SET source_kind=''marketcheck'' WHERE source_record_id=%L;SELECT public.mp_admin_record_vehicle_decode(%L)',src,src,src),'55000',
  ARRAY[[dcd,' OR r.source_kind NOT IN (''oem_authorized'',''neovin'',''vin_decode'')','']]);
 PERFORM pg_temp.barred('a low-confidence decode',format('UPDATE public.vehicle_facts SET confidence=''LOW'' WHERE source_record_id=%L;SELECT public.mp_admin_record_vehicle_decode(%L)',src,src),'55000',ARRAY[[dcd,' AND f.confidence IN (''VERIFIED'',''HIGH'')','']]);
 PERFORM pg_temp.ok(public.mp_admin_record_vehicle_decode(src) IS NOT NULL AND pg_temp.raises(format('SELECT public.mp_admin_record_vehicle_decode(%L)',src),'23505') AND pg_temp.raises('UPDATE public.mp_vehicle_decode_records SET model=''QX80''','42501'),'a decode is recorded once and never edited');

 -- Photographs.
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_intake_vehicle_photograph(%L,%L,''image/jpeg'',1,1,1,''synthetic'',''synthetic'')',s.stay,u.source_sha),'23503','mp_vehicle_photograph_one_vin'),'a photograph of one VIN is not accepted for another');
 PERFORM pg_temp.plant('the same, with the one-VIN constraint removed','ALTER TABLE public.mp_vehicle_photographs DROP CONSTRAINT mp_vehicle_photograph_one_vin',
  format('NOT pg_temp.raises(%L,''23503'')',format('SELECT public.mp_admin_intake_vehicle_photograph(%L,%L,''image/jpeg'',1,1,1,''synthetic'',''synthetic'')',s.stay,u.source_sha)));
 p:=public.mp_admin_intake_vehicle_photograph(u.stay,nd_test.sha('second photo'),'image/jpeg',5000,4032,3024,'synthetic','synthetic');
 PERFORM pg_temp.act(rev);
 PERFORM pg_temp.barred('the reviewer saw another VIN',format('SELECT public.mp_reviewer_decide_vehicle_photograph(%L,''approved'',''TESTCAR12V4567891'',''synthetic'')',p),'22023',ARRAY[[dec,'p_decision=''approved'' AND p_vin_seen IS DISTINCT FROM p.vin','false']]);
 PERFORM pg_temp.act(own);

 -- Delivery approvals.
 PERFORM pg_temp.ok(pg_temp.raises(cmds[8],'23505'),'one live approval per composite');
 PERFORM pg_temp.ok(public.mp_admin_revoke_artwork_delivery(w.approval,'synthetic') AND NOT public.mp_admin_revoke_artwork_delivery(w.approval,'synthetic'),'an approval is revoked once');
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_artwork_delivery_approvals SET revoked_by=NULL,revoked_at=NULL,revoked_reason=NULL WHERE id=%L',w.approval),'42501') AND pg_temp.raises('UPDATE public.mp_artwork_delivery_approvals SET layouts=ARRAY[''02-advisor'']','42501'),'and neither restored nor widened');
 FOR c,r IN SELECT * FROM (VALUES('vehicle',' AND r.master_sha=p_vehicle_sha'),('background',' AND r.background_sha=p_background_sha')) x LOOP
  PERFORM pg_temp.barred('an approver who names another '||c,format('SELECT public.mp_admin_approve_artwork_delivery(%L,%L,%L,%L,%L,ARRAY[''01-overview''],''synthetic'')',w.tenant,w.rendition,w.object_sha,CASE c WHEN 'vehicle' THEN a ELSE w.master_sha END,CASE c WHEN 'background' THEN a ELSE w.background_sha END),'22023',ARRAY[[appr,r,'']]);
 END LOOP;
 PERFORM pg_temp.barred('approval of a 2560x1440 composite',format('ALTER TABLE public.mp_media_objects DISABLE TRIGGER USER;UPDATE public.mp_media_objects SET width=2560,height=1440 WHERE sha256=%L;SELECT public.mp_admin_approve_artwork_delivery(%L,%L,%L,%L,%L,ARRAY[''01-overview''],''synthetic'')',w.object_sha,w.tenant,w.rendition,w.object_sha,w.master_sha,w.background_sha),'22023',ARRAY[[appr,' AND (o.width,o.height)=(1920,1080)','']]);
 PERFORM pg_temp.barred('approval of a composite bound to the 2560x1440 profile',format('ALTER TABLE public.mp_composition_bindings DISABLE TRIGGER USER;UPDATE public.mp_composition_bindings SET device_profile=''mp-ref02-desktop-hidpi'' WHERE rendition_id=%L;SELECT public.mp_admin_approve_artwork_delivery(%L,%L,%L,%L,%L,ARRAY[''01-overview''],''synthetic'')',w.rendition,w.tenant,w.rendition,w.object_sha,w.master_sha,w.background_sha),'22023',ARRAY[[appr,' AND b.device_profile=''mp-ref02-desktop''','']]);
 PERFORM pg_temp.act(NULL);
END $$;
ROLLBACK;
