-- The four reads: positive rows for new, used and CPO, then one plant per refusal, each undone.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
BEGIN;
SELECT pg_temp.make('new','new'),pg_temp.make('used','used'),pg_temp.make('cpo','cpo'),pg_temp.make('other','new');
SELECT pg_temp.make('sister','new','new');
DO $$
DECLARE j jsonb; c text; w cw%ROWTYPE;
 stay text:='public.mp_native_delivery_stay(uuid,uuid,uuid)'; veh text:='public.mp_native_delivery_vehicle(uuid,uuid,uuid)'; cfg text:='public.mp_native_delivery_configuration(text)';
 reg text:='public.mp_native_delivery_registry(uuid,uuid,uuid)'; dig text:='public.mp_native_delivery_digest_evidence(uuid,text[])'; lay text:='public.mp_native_delivery_layout_policy(uuid,uuid,text)'; trs text:='public.mp_native_delivery_trust(text[])';
 std text:='public.mp_artwork_digest_standing(text)'; fac text:='public.mp_artwork_digest_facts(text)'; dec text:='public.mp_native_delivery_decode(uuid,text)'; pho text:='public.mp_vehicle_photograph_approved(uuid)';
 reviewer text:='SELECT pg_temp.act(''66000000-0000-4000-8000-000000000002'');'; d1 uuid; d2 uuid; l1 uuid:=gen_random_uuid();
 super text:='SELECT pg_temp.act(''66000000-0000-4000-8000-000000000001'');'; one text; photo text;
BEGIN
 SELECT * INTO w FROM cw WHERE k='new';
 one:=format('tenant_id=%L AND store_id=%L',w.tenant,w.store);
 -- Positive rows, and the exact columns the authority reads.
 j:=pg_temp.veh('new');
 PERFORM pg_temp.ok(j->>'vin'='TESTCAR12V4567890' AND j->>'condition'='new' AND (j->>'decode_verified')::boolean AND j->>'make'='INFINITI' AND j->>'model'='QX60' AND (j->>'model_year')::int=2027
  AND j->>'trim'='AUTOGRAPH' AND j->>'paint_code'='KAD' AND j->>'roof_code'='G41' AND j->>'wheel_code'='W21' AND j->>'configuration_sha'=nd_test.cfg() AND j->>'appearance_sha'=nd_test.sha('appearance') AND NOT (j->>'photo_authorized')::boolean,'new vehicle: reviewed configuration, codes and appearance');
 PERFORM pg_temp.ok((SELECT string_agg(k,',' ORDER BY k) FROM jsonb_object_keys(j) k)='appearance_sha,as_of,condition,configuration_sha,decode_verified,instance_id,make,model,model_year,paint_code,photo_authorized,photo_sha,photo_vin,roof_code,stay_id,store_id,tenant_id,trim,vin,wheel_code','vehicle columns');
 j:=pg_temp.reg('new');
 PERFORM pg_temp.ok(j->>'version_id'=w.version::text AND j->>'artwork_id'=w.rendition::text AND j->>'object_sha'=w.object_sha AND j->>'source_sha'=w.source_sha AND j->>'background_sha'=w.background_sha AND j->>'composition_sha'=w.composition_sha
  AND j->>'head_revision'='1' AND j->>'artwork_revision'='1' AND j->'superseded_by'='null' AND j->'calibration'='false' AND j->>'composition_code'='MP-03' AND j->'approved_layouts'='["01-overview","07-dealership","03-verified"]'
  AND j->>'object_status'='approved' AND j->>'background_status'='approved' AND (j->>'storage_verified')::boolean AND j->'matched_configuration'->>'trim'='AUTOGRAPH' AND j->'photo_vin'='null','new vehicle: current approved factory artwork');
 PERFORM pg_temp.ok((SELECT string_agg(k,',' ORDER BY k) FROM jsonb_object_keys(j) k)='approved_layouts,artwork_id,artwork_revision,as_of,background_sha,background_status,calibration,composition_code,composition_sha,head_revision,matched_configuration,object_sha,object_status,photo_vin,source_sha,storage_verified,superseded_by,tenant_id,version_id','registry columns');
 FOREACH c IN ARRAY ARRAY['used','cpo'] LOOP
  j:=pg_temp.veh(c);
  PERFORM pg_temp.ok(j->>'condition'=c AND j->>'make'='INFINITI' AND NOT (j->>'decode_verified')::boolean AND j->'paint_code'='null' AND (j->>'photo_authorized')::boolean AND j->>'photo_vin'=j->>'vin'
   AND j->>'photo_sha'=(SELECT source_sha FROM cw WHERE k=c),c||' vehicle: its own approved photograph and no claimed OEM decode');
  j:=pg_temp.reg(c);
  PERFORM pg_temp.ok(j->>'photo_vin'='TESTCAR12V4567890' AND j->'matched_configuration'='null' AND j->'calibration'='false',c||' artwork: this VIN''s photograph, no factory configuration');
 END LOOP;
 j:=pg_temp.dig('new','source_sha');
 PERFORM pg_temp.ok(j->'revoked'='false' AND j->'calibration'='false' AND j->>'origin'='owner-supplied-reference' AND j->>'registry_id'='oem-document:oem-window-sticker' AND j->>'registry_sha256'=w.source_sha,'recorded root digest');
 PERFORM pg_temp.ok((SELECT string_agg(k,',' ORDER BY k) FROM jsonb_object_keys(j) k)='as_of,calibration,height,origin,provider_receipt_sha256,registry_id,registry_sha256,revoked,sha256,width','digest columns');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_native_delivery_digest_evidence(w.tenant,ARRAY[w.object_sha,w.object_sha,w.master_sha]))=2,'one row per distinct digest');
 j:=pg_temp.lay('new');
 PERFORM pg_temp.ok(j->'platform_layouts'='["01-overview","07-dealership"]' AND j->'rooftop_layout'='null' AND j->>'revision'='1' AND j->>'condition'='new','layout allow-list, and no rooftop choice is claimed');
 PERFORM pg_temp.ok((SELECT string_agg(k,',' ORDER BY k) FROM jsonb_object_keys(j) k)='as_of,condition,platform_layouts,revision,rooftop_layout,store_id,tenant_id','layout columns');
 PERFORM pg_temp.ok((SELECT bool_and(x->>'as_of' ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$' AND abs(extract(epoch FROM (x->>'as_of')::timestamptz-statement_timestamp()))<0.01) FROM unnest(ARRAY[pg_temp.veh('new'),pg_temp.reg('new'),pg_temp.dig('new','object_sha'),pg_temp.lay('new')]) x),'every read carries the database clock');

 -- Scope: the claimed tenant and store are checked against the rows.
 PERFORM pg_temp.plant('vehicle: another tenant','','pg_temp.veh(''new'',''other'') IS NULL',ARRAY[[stay,' AND d.tenant_id=s.tenant_id',''],[stay,' AND s.tenant_id=p_tenant','']]);
 PERFORM pg_temp.plant('vehicle: another store','','pg_temp.veh(''new'',NULL,''other'') IS NULL',ARRAY[[stay,' AND s.store_id=p_store','']]);
 PERFORM pg_temp.plant('registry: another tenant','','pg_temp.reg(''new'',''other'') IS NULL',ARRAY[[reg,' AND v.tenant_id=p_tenant',''],[stay,' AND s.tenant_id=p_tenant','']]);
 PERFORM pg_temp.plant('registry: another store','','pg_temp.reg(''new'',NULL,''other'') IS NULL',ARRAY[[reg,' AND v.store_id=p_store',''],[stay,' AND s.store_id=p_store','']]);
 PERFORM pg_temp.plant('layout: another tenant''s store','','pg_temp.lay(''new'',''new'',''other'') IS NULL',ARRAY[[lay,' AND d.tenant_id=p_tenant','']]);

 PERFORM pg_temp.plant('vehicle: a sister store of the same tenant','','pg_temp.veh(''new'',NULL,''sister'') IS NULL',ARRAY[[stay,' AND s.store_id=p_store','']]);
 PERFORM pg_temp.plant('registry: a sister store of the same tenant','','pg_temp.reg(''new'',NULL,''sister'') IS NULL',ARRAY[[reg,' AND v.store_id=p_store',''],[stay,' AND s.store_id=p_store','']]);
 PERFORM pg_temp.ok(pg_temp.veh('sister') IS NOT NULL AND pg_temp.reg('sister') IS NOT NULL AND (SELECT count(DISTINCT tenant) FROM cw WHERE k IN ('new','sister'))=1,'the sister store reads its own vehicle');

 -- Custody: no row at all for a vehicle that is not ours to show.
 FOR c,one IN SELECT * FROM (VALUES
  ('sold',format('UPDATE public.vehicle_instances SET custody_state=''sold'' WHERE id=%L',w.instance)),
  ('delivered',format('UPDATE public.vehicle_instances SET custody_state=''delivered'' WHERE id=%L',w.instance)),
  ('transferred out',format('UPDATE public.vehicle_instances SET custody_state=''transferred_out'' WHERE id=%L',w.instance))) x LOOP
  PERFORM pg_temp.plant('vehicle and registry: '||c,one,'pg_temp.veh(''new'') IS NULL AND pg_temp.reg(''new'') IS NULL',ARRAY[[stay,' AND vi.custody_state=''in_stock''','']]);
 END LOOP;
 PERFORM pg_temp.plant('vehicle and registry: disposed instance',format('UPDATE public.vehicle_instances SET status=''disposed'' WHERE id=%L',w.instance),'pg_temp.veh(''new'') IS NULL AND pg_temp.reg(''new'') IS NULL',ARRAY[[stay,E'\n  AND vi.status=''active''','']]);
 PERFORM pg_temp.plant('vehicle and registry: left the inventory',format('UPDATE public.store_inventory SET presence=''missing'' WHERE store_id=%L',w.store),'pg_temp.veh(''new'') IS NULL AND pg_temp.reg(''new'') IS NULL',ARRAY[[stay,' AND i.presence=''present''','']]);
 PERFORM pg_temp.plant('vehicle and registry: stay closed',format('UPDATE public.mp_inventory_stays SET closed_at=clock_timestamp() WHERE id=%L',w.stay),'pg_temp.veh(''new'') IS NULL AND pg_temp.reg(''new'') IS NULL',ARRAY[[stay,' AND s.closed_at IS NULL','']]);
 PERFORM pg_temp.plant('vehicle and registry: store inactive',format('UPDATE public.dealer_stores SET status=''inactive'' WHERE id=%L',w.store),'pg_temp.veh(''new'') IS NULL AND pg_temp.reg(''new'') IS NULL',ARRAY[[stay,' AND d.status=''active''','']]);

 -- Configuration.
 PERFORM pg_temp.plant('configuration: catalog no longer pinned','UPDATE public.mp_generation_oem_catalogs SET status=''revoked''','(pg_temp.veh(''new'')->>''decode_verified'')::boolean IS FALSE AND pg_temp.reg(''new'')->''matched_configuration''=''null''',ARRAY[[cfg,' AND c.status=''pinned''','']]);
 PERFORM pg_temp.plant('configuration: evidence not independently reviewed','ALTER TABLE public.mp_generation_evidence_reviews DISABLE TRIGGER USER;DELETE FROM public.mp_generation_evidence_reviews WHERE subject_kind=''configuration''','(pg_temp.veh(''new'')->>''decode_verified'')::boolean IS FALSE AND pg_temp.reg(''new'')->''matched_configuration''=''null''',
  ARRAY[[cfg,E'  JOIN public.mp_generation_evidence_reviews rc ON rc.subject_kind=''configuration'' AND rc.subject=e.configuration_sha\n','']]);
 PERFORM pg_temp.plant('configuration: document never recorded','ALTER TABLE public.mp_artwork_configuration_documents DISABLE TRIGGER USER;DELETE FROM public.mp_artwork_configuration_documents','(pg_temp.veh(''new'')->>''decode_verified'')::boolean IS FALSE AND pg_temp.veh(''new'')->''paint_code''=''null''');
 PERFORM pg_temp.plant('configuration: document no longer hashes to the digest','ALTER TABLE public.mp_artwork_configuration_documents DROP CONSTRAINT mp_artwork_configuration_document_digest,DISABLE TRIGGER USER;UPDATE public.mp_artwork_configuration_documents SET document=jsonb_set(document,''{identity,paint_code}'',''"XXX"'')',
  '(pg_temp.veh(''new'')->>''decode_verified'')::boolean IS FALSE AND pg_temp.reg(''new'')->''matched_configuration''=''null''',ARRAY[[cfg,' AND public.mp_artwork_configuration_digest(k.document)=e.configuration_sha','']]);
 PERFORM pg_temp.plant('configuration: inventory says another year',format('UPDATE public.store_inventory SET year=2026 WHERE store_id=%L',w.store),'(pg_temp.veh(''new'')->>''decode_verified'')::boolean IS FALSE',ARRAY[[veh,E'\n   AND (i.year IS NULL OR i.year=i.known_year)','']]);
 PERFORM pg_temp.plant('configuration: two exterior appearances for one vehicle',format('INSERT INTO public.mp_appearance_evidence(tenant_id,stay_id,store_id,vin,source_revision,full_configuration_sha,appearance_kind,appearance_sha,profile_revision,evidence_ref,reviewer_ref,upholstery_visibility) VALUES(%L,%L,%L,''TESTCAR12V4567890'',''s1'',nd_test.cfg(''other''),''exterior'',nd_test.sha(''appearance-2''),''profile'',''synthetic'',''synthetic'',''not-material'')',w.tenant,w.stay,w.store),
  'pg_temp.veh(''new'')->''configuration_sha''=''null'' AND (pg_temp.veh(''new'')->>''decode_verified'')::boolean IS FALSE',ARRAY[[veh,E'\n  HAVING count(DISTINCT e.appearance_sha)=1 AND count(DISTINCT e.full_configuration_sha)=1','']]);

 -- Used and CPO resolve to this VIN's photograph or to nothing.
 SELECT * INTO w FROM cw WHERE k='used';
 photo:='ALTER TABLE public.mp_vehicle_masters DISABLE TRIGGER USER;';
 PERFORM pg_temp.plant('used: representative artwork',photo||format('UPDATE public.mp_vehicle_masters SET source_kind=''representative'',exact_configuration_sha=nd_test.cfg(),stay_id=NULL,store_id=NULL,vin=NULL WHERE tenant_id=%L',w.tenant),
  'pg_temp.reg(''used'') IS NULL',ARRAY[[reg,'   ELSE m.source_kind=''actual-enhanced'' AND m.vin=s.vin AND m.stay_id=v.stay_id AND m.store_id=v.store_id AND q.vin IS NOT DISTINCT FROM s.vin END','   ELSE true END']]);
 PERFORM pg_temp.plant('used: factory artwork',photo||format('UPDATE public.mp_vehicle_masters SET source_kind=''factory'',exact_configuration_sha=nd_test.cfg(),stay_id=NULL,store_id=NULL,vin=NULL WHERE tenant_id=%L',w.tenant),
  'pg_temp.reg(''used'') IS NULL',ARRAY[[reg,'   ELSE m.source_kind=''actual-enhanced'' AND m.vin=s.vin AND m.stay_id=v.stay_id AND m.store_id=v.store_id AND q.vin IS NOT DISTINCT FROM s.vin END','   ELSE true END']]);
 one:=format($x$INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition) SELECT 'ab000000-0000-4000-8000-000000000001',d.id,d.group_id,'TESTCAR12V4567899','used' FROM public.dealer_stores d WHERE d.id=%2$L;
  INSERT INTO public.vehicle_instances(id,tenant_id,store_id,vin) VALUES('ab000000-0000-4000-8000-000000000002',%1$L,%2$L,'TESTCAR12V4567899');
  DO $y$ DECLARE s uuid; p uuid; BEGIN s:=public.mp_open_stay(%1$L,%2$L,'ab000000-0000-4000-8000-000000000001','ab000000-0000-4000-8000-000000000002','second');
   PERFORM pg_temp.act('66000000-0000-4000-8000-000000000001'); p:=public.mp_admin_intake_vehicle_photograph(s,nd_test.sha('their photo'),'image/jpeg',5000,4032,3024,'synthetic','synthetic');
   PERFORM pg_temp.act('66000000-0000-4000-8000-000000000002'); PERFORM public.mp_reviewer_decide_vehicle_photograph(p,'approved','TESTCAR12V4567899','synthetic');
   ALTER TABLE public.mp_vehicle_masters DISABLE TRIGGER USER; END $y$;$x$,w.tenant,w.store);
 PERFORM pg_temp.plant('used: made from an approved photograph of another VIN in the same store',one||format('UPDATE public.mp_vehicle_masters SET source_sha=nd_test.sha(''their photo'') WHERE tenant_id=%L',w.tenant),
  'pg_temp.reg(''used'') IS NULL AND pg_temp.veh(''used'')->>''photo_sha''='||quote_literal(w.source_sha),ARRAY[[reg,' AND q.vin IS NOT DISTINCT FROM s.vin','']]);
 PERFORM pg_temp.plant('used: master recorded for another VIN''s stay',one||format('UPDATE public.mp_vehicle_masters SET (stay_id,vin)=(SELECT id,vin FROM public.mp_inventory_stays WHERE vin=''TESTCAR12V4567899'' AND store_id=%2$L) WHERE tenant_id=%1$L',w.tenant,w.store),
  'pg_temp.reg(''used'') IS NULL',ARRAY[[reg,' AND m.vin=s.vin AND m.stay_id=v.stay_id AND m.store_id=v.store_id','']]);
 -- The dealer's own photograph.
 PERFORM pg_temp.plant('photograph: never reviewed','ALTER TABLE public.mp_vehicle_photograph_decisions DISABLE TRIGGER USER;DELETE FROM public.mp_vehicle_photograph_decisions','NOT (pg_temp.veh(''used'')->>''photo_authorized'')::boolean AND pg_temp.reg(''used'') IS NULL AND pg_temp.trust(''used'',''source_sha'') IS NULL',
  ARRAY[[veh,' AND public.mp_vehicle_photograph_approved(h.id)','']]);
 PERFORM pg_temp.plant('photograph: revoked, and a later approval does not bring it back',super||format('SELECT public.mp_admin_revoke_vehicle_photograph(%L,''synthetic'');',w.photograph)||reviewer||format('SELECT public.mp_reviewer_decide_vehicle_photograph(%L,''approved'',''TESTCAR12V4567890'',''synthetic'')',w.photograph),
  'NOT (pg_temp.veh(''used'')->>''photo_authorized'')::boolean AND pg_temp.reg(''used'') IS NULL AND pg_temp.dig(''used'',''source_sha'')->''revoked''=''true''',ARRAY[[pho,'d.decision=''revoked''','false']]);
 PERFORM pg_temp.plant('photograph: its reviewer became an administrator','INSERT INTO public.mp_test_global_admins(id) VALUES(''66000000-0000-4000-8000-000000000002'')','NOT (pg_temp.veh(''used'')->>''photo_authorized'')::boolean',ARRAY[[pho,' AND public.mp_reviewer_still_independent(d.decided_by)','']]);

 -- The VIN decode of a used vehicle, from the existing source records.
 one:=format($x$INSERT INTO public.vehicle_listings(id,tenant_id,vin,slug) VALUES(%1$L,%2$L,'TESTCAR12V4567890','synthetic-'||%1$L);
  INSERT INTO public.vehicle_source_records(id,tenant_id,vehicle_id,vin,source_kind,source_name,payload,payload_checksum) VALUES('ab000000-0000-4000-8000-0000000000d1',%2$L,%1$L,'TESTCAR12V4567890','vin_decode','synthetic decoder','{"year":2027}','c1');
  INSERT INTO public.vehicle_facts(tenant_id,vehicle_id,fact_key,fact_value,source_kind,source_record_id,confidence,authority) SELECT %2$L,%1$L,k,jsonb_build_object('v',v),'vin_decode','ab000000-0000-4000-8000-0000000000d1','HIGH','manufacturer'
   FROM (VALUES('model_year','2027'),('make','Infiniti'),('model','QX60'),('trim','LUXE')) f(k,v);SELECT pg_temp.act('66000000-0000-4000-8000-000000000001');SELECT public.mp_admin_record_vehicle_decode('ab000000-0000-4000-8000-0000000000d1');$x$,l1,w.tenant);
 PERFORM pg_temp.plant('used: with a recorded decode the identity is verified, and artwork is still its own photograph',one,'(pg_temp.veh(''used'')->>''decode_verified'')::boolean AND pg_temp.veh(''used'')->>''trim''=''LUXE'' AND pg_temp.veh(''used'')->''paint_code''=''null'' AND pg_temp.reg(''used'')->''matched_configuration''=''null'' AND pg_temp.reg(''used'')->>''photo_vin''=''TESTCAR12V4567890''');
 PERFORM pg_temp.plant('used: the source payload changed after the decode was recorded',one||'UPDATE public.vehicle_source_records SET payload=''{"year":1999}''','(pg_temp.veh(''used'')->>''decode_verified'')::boolean IS FALSE',
  ARRAY[[dec,E'\n   AND encode(sha256(convert_to(r.payload::text,''UTF8'')),''hex'')=d.payload_sha256','']]);
 PERFORM pg_temp.plant('used: the inventory contradicts the decode',one||format('UPDATE public.store_inventory SET model=''QX80'' WHERE store_id=%L',w.store),'pg_temp.veh(''used'')->''model''=''null'' AND (pg_temp.veh(''used'')->>''decode_verified'')::boolean IS FALSE',
  ARRAY[[veh,' AND (i.model IS NULL OR upper(i.model)=upper(i.known_model))','']]);
 PERFORM pg_temp.plant('used: two decodes that differ are none',one||format($x$INSERT INTO public.vehicle_source_records(id,tenant_id,vin,source_kind,source_name,payload,payload_checksum) VALUES('ab000000-0000-4000-8000-0000000000d2',%1$L,'TESTCAR12V4567890','neovin','synthetic','{}','c2');
  INSERT INTO public.mp_vehicle_decode_records(tenant_id,vin,source_record_id,decoder_kind,decoder_name,payload_sha256,model_year,make,model,decoded_at,recorded_by) VALUES(%1$L,'TESTCAR12V4567890','ab000000-0000-4000-8000-0000000000d2','neovin','synthetic',nd_test.sha('{}'),2027,'Infiniti','QX80',now(),gen_random_uuid())$x$,w.tenant),
  '(pg_temp.veh(''used'')->>''decode_verified'')::boolean IS FALSE',ARRAY[[dec,' AND count(DISTINCT (d.model_year,upper(d.make),upper(d.model)))=1','']]);
 PERFORM pg_temp.plant('new: a photograph is not factory artwork',format('UPDATE public.store_inventory SET condition=''new'' WHERE store_id=%L',w.store),'pg_temp.reg(''used'') IS NULL',ARRAY[[reg,'WHEN s.condition=''new'' THEN m.source_kind=''factory''','WHEN s.condition=''new'' THEN true']]);

 -- Registry state.
 SELECT * INTO w FROM cw WHERE k='new';
 PERFORM pg_temp.plant('registry: a newer head supersedes this version',format($x$SELECT public.mp_stage_media_assignment(%1$L,%2$L,%3$L,'marketpass','wide-16x9',1,(SELECT revision FROM public.mp_snapshot_state WHERE stay_id=%3$L),'assign',%4$L,NULL,gen_random_uuid(),'synthetic','policy',
   (SELECT settings_revision FROM public.mp_media_control_context_candidate(%1$L,%2$L,%3$L,'marketpass')),'s1','p1','m1')$x$,w.tenant,w.store,w.stay,w.rendition),
  'pg_temp.reg(''new'')->>''head_revision''=''2'' AND pg_temp.reg(''new'')->>''artwork_revision''=''1'' AND pg_temp.reg(''new'')->>''superseded_by'' IS NOT NULL',ARRAY[[reg,'CASE WHEN h.version_id<>v.id THEN h.version_id END','NULL::uuid']]);
 PERFORM pg_temp.plant('registry: object approval revoked',format('INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision) VALUES(%L,%L,%L,2,''revoked'',gen_random_uuid(),''synthetic'',''policy'')',w.tenant,w.rendition,w.object_sha),
  'pg_temp.reg(''new'')->>''object_status''=''not-approved''',ARRAY[[reg,'CASE WHEN public.mp_media_approval_current(v.tenant_id,''rendition'',r.id,r.object_sha,v.policy_revision) THEN','CASE WHEN true THEN']]);
 PERFORM pg_temp.plant('registry and digest: background revoked',format('INSERT INTO public.mp_media_review_decisions(tenant_id,background_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision) SELECT tenant_id,id,object_sha,2,''revoked'',gen_random_uuid(),''synthetic'',''policy'' FROM public.mp_background_masters WHERE tenant_id=%L',w.tenant),
  'pg_temp.reg(''new'')->>''background_status''=''not-approved'' AND pg_temp.dig(''new'',''background_sha'')->''revoked''=''true''',ARRAY[[dig,'EXISTS(SELECT 1 FROM public.mp_media_review_decisions d WHERE d.tenant_id=p_tenant AND d.object_sha=g.sha256 AND d.decision=''revoked'')','false']]);
 PERFORM pg_temp.plant('registry: not bound to a composition','ALTER TABLE public.mp_composition_bindings DISABLE TRIGGER USER;DELETE FROM public.mp_composition_bindings','pg_temp.reg(''new'')->''composition_code''=''null''');
 one:=format($x$SET LOCAL session_replication_role=replica;INSERT INTO public.mp_library_assets(id,kind,sha256,oem,destination,width,height,byte_count,storage_key,configuration_sha,camera_profile,camera_revision,camera_fingerprint,lineage,version,provenance,registered_by,state,retired_reason,retired_at)
  VALUES('ab000000-0000-4000-8000-000000000009','vehicle-master',%1$L,'infiniti','marketpass',1920,1080,54,'mp-private/library/vehicle-master/'||%1$L||'.webp',nd_test.cfg(),'mp-locked-straight',1,nd_test.sha('fp'),nd_test.sha('lineage'),1,'{}',gen_random_uuid(),%%L,%%L,%%s);SET LOCAL session_replication_role=origin;$x$,w.object_sha);
 PERFORM pg_temp.plant('registry: library readback missing',format(one,'registered',NULL,'NULL'),'pg_temp.reg(''new'')->''storage_verified''=''false''',ARRAY[[reg,' AND NOT EXISTS(SELECT 1 FROM public.mp_library_assets x WHERE x.sha256=r.object_sha AND NOT public.mp_library_storage_ok(x.id))','']]);
 PERFORM pg_temp.plant('digest: retired library asset',format(one,'retired','synthetic retirement','clock_timestamp()'),'pg_temp.dig(''new'',''object_sha'')->''revoked''=''true''',ARRAY[[dig,E'\n   OR EXISTS(SELECT 1 FROM public.mp_library_assets a WHERE a.sha256=g.sha256 AND a.state=''retired'')','']]);

 -- The exact composite, and the layouts it was approved for.
 PERFORM pg_temp.plant('approval: revoked',super||format('SELECT public.mp_admin_revoke_artwork_delivery(%L,''synthetic'')',w.approval),'pg_temp.reg(''new'')->''approved_layouts''=''null''',ARRAY[[reg,' AND y.revoked_at IS NULL','']]);
 FOR c,one IN SELECT * FROM (VALUES('object_sha',' AND y.object_sha=r.object_sha'),('vehicle_sha',' AND y.vehicle_sha=r.master_sha'),('background_sha',' AND y.background_sha=r.background_sha'),('composition_code',' AND y.composition_code=b.composition_code')) x LOOP
  PERFORM pg_temp.plant('approval: given to another '||c,'ALTER TABLE public.mp_artwork_delivery_approvals DISABLE TRIGGER ALL;UPDATE public.mp_artwork_delivery_approvals SET '||c||'='||CASE c WHEN 'composition_code' THEN '''MP-04''' ELSE 'repeat(''0'',64)' END,
   'pg_temp.reg(''new'')->''approved_layouts''=''null''',ARRAY[[reg,CASE c WHEN 'object_sha' THEN 'y.object_sha=r.object_sha AND ' ELSE one END,'']]);
 END LOOP;
 PERFORM pg_temp.plant('approval: Super Admin allows a layout this composite was not approved for',super||'SELECT public.mp_admin_set_marketpass_layouts(''new'',1,ARRAY[''01-overview'',''02-advisor''],''synthetic'')','pg_temp.lay(''new'')->''platform_layouts'' ? ''02-advisor'' AND NOT pg_temp.reg(''new'')->''approved_layouts'' ? ''02-advisor''');
 PERFORM pg_temp.plant('registry: a 2560x1440 composite is no destination',format('ALTER TABLE public.mp_media_objects DISABLE TRIGGER USER;UPDATE public.mp_media_objects SET width=2560,height=1440 WHERE tenant_id=%L AND sha256=%L',w.tenant,w.object_sha),'pg_temp.reg(''new'') IS NULL',ARRAY[[reg,' AND (o.width,o.height)=(1920,1080)','']]);
 PERFORM pg_temp.plant('registry: bound to the 2560x1440 device profile','ALTER TABLE public.mp_composition_bindings DISABLE TRIGGER USER;UPDATE public.mp_composition_bindings SET device_profile=''mp-ref02-desktop-hidpi''','pg_temp.reg(''new'')->''composition_code''=''null''',ARRAY[[reg,' AND b.device_profile=''mp-ref02-desktop''','']]);

 -- Digest evidence: revocation.
 PERFORM pg_temp.plant('digest: revoked vehicle master',format('INSERT INTO public.mp_media_review_decisions(tenant_id,master_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision) SELECT tenant_id,id,object_sha,2,''revoked'',gen_random_uuid(),''synthetic'',''policy'' FROM public.mp_vehicle_masters WHERE object_sha=%L',w.master_sha),
  'pg_temp.dig(''new'',''master_sha'')->''revoked''=''true'' AND pg_temp.dig(''other'',''master_sha'')->''revoked''=''false''',ARRAY[[dig,'EXISTS(SELECT 1 FROM public.mp_media_review_decisions d WHERE d.tenant_id=p_tenant AND d.object_sha=g.sha256 AND d.decision=''revoked'')','false']]);
 PERFORM pg_temp.plant('digest: another tenant''s revocation stays theirs','INSERT INTO public.mp_media_review_decisions(tenant_id,background_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision) SELECT b.tenant_id,b.id,b.object_sha,2,''revoked'',gen_random_uuid(),''synthetic'',''policy'' FROM public.mp_background_masters b JOIN cw ON cw.k=''other'' AND cw.tenant=b.tenant_id',
  'pg_temp.dig(''other'',''background_sha'')->''revoked''=''true'' AND pg_temp.dig(''new'',''background_sha'')->''revoked''=''false''',ARRAY[[dig,'d.tenant_id=p_tenant AND ','']]);
 PERFORM pg_temp.plant('digest: excluded after it was recorded',format('INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES(%L,''derivative'',''synthetic'')',w.source_sha),'pg_temp.dig(''new'',''source_sha'')->''revoked''=''true''',ARRAY[[dig,E'\n   OR public.mp_generation_digest_excluded_direct(g.sha256)','']]);
 PERFORM pg_temp.plant('trust: background slot withdrawn','UPDATE public.mp_generation_slots SET status=''withdrawn''','pg_temp.trust(''new'',''background_sha'') IS NULL',ARRAY[[fac,' AND l.status=''approved''','']]);
 PERFORM pg_temp.plant('trust: OEM evidence no longer reviewed','ALTER TABLE public.mp_generation_evidence_reviews DISABLE TRIGGER USER;DELETE FROM public.mp_generation_evidence_reviews','pg_temp.trust(''new'',''source_sha'') IS NULL',ARRAY[[trs,' AND x.trusted','']]);

 -- Digest evidence: calibration.
 PERFORM pg_temp.plant('calibration: object flagged by a person',super||format('SELECT public.mp_admin_flag_calibration_digest(%L,''synthetic'')',w.object_sha),'pg_temp.dig(''new'',''object_sha'')->''calibration''=''true'' AND pg_temp.reg(''new'')->''calibration''=''true''',ARRAY[[dig,'g.calibration OR g.standing=''disagrees''','g.standing=''disagrees''']]);
 PERFORM pg_temp.plant('calibration: ancestor flagged by a person',super||format('SELECT public.mp_admin_flag_calibration_digest(%L,''synthetic'')',w.master_sha),'pg_temp.dig(''new'',''master_sha'')->''calibration''=''true''',ARRAY[[dig,'g.calibration OR g.standing=''disagrees''','g.standing=''disagrees''']]);
 PERFORM pg_temp.plant('calibration: a later record at 2560x1440 sets the flag by itself',format('INSERT INTO public.mp_plate_provenance(background_sha,source,oem,device_profile,background_version,master_spec_id,master_spec_sha256,licence_evidence_sha256,recorded_by) VALUES(%L,''supplied'',''infiniti'',''mp-ref02-desktop-hidpi'',''daylight'',''synthetic'',repeat(''9'',64),repeat(''9'',64),gen_random_uuid())',w.background_sha),
  'pg_temp.dig(''new'',''background_sha'')->''calibration''=''true'' AND (SELECT calibration FROM public.mp_artwork_digest_provenance WHERE sha256=nd_test.sha(''background''))');
 PERFORM pg_temp.plant('calibration: recorded ordinary while another source says 2560x1440',format('ALTER TABLE public.mp_plate_provenance DISABLE TRIGGER mp_artwork_record_digests;INSERT INTO public.mp_plate_provenance(background_sha,source,oem,device_profile,background_version,master_spec_id,master_spec_sha256,licence_evidence_sha256,recorded_by) VALUES(%L,''supplied'',''infiniti'',''mp-ref02-desktop-hidpi'',''daylight'',''synthetic'',repeat(''9'',64),repeat(''9'',64),gen_random_uuid())',w.background_sha),
  'pg_temp.dig(''new'',''background_sha'')->''calibration''=''true''',ARRAY[[std,E'\n   OR (NOT g.calibration AND EXISTS(SELECT 1 FROM public.mp_artwork_digest_facts(p_sha) x WHERE x.canvas))','']]);
 PERFORM pg_temp.plant('calibration: the record no longer derives from the stored facts',format('ALTER TABLE public.mp_media_objects DISABLE TRIGGER USER;UPDATE public.mp_media_objects SET byte_count=99 WHERE sha256=%L',w.master_sha),'pg_temp.dig(''new'',''master_sha'')->''calibration''=''true''',ARRAY[[std,' AND x.facts=g.facts','']]);
 PERFORM pg_temp.plant('calibration: the verifier saw something else',reviewer||format('SELECT public.mp_reviewer_verify_digest(%L,true,1920,1080,''synthetic second look'')',w.master_sha),'pg_temp.dig(''new'',''master_sha'')->''calibration''=''true''',ARRAY[[std,E'\n  WHEN EXISTS(SELECT 1 FROM public.mp_artwork_digest_verifications v WHERE v.sha256=p_sha AND v.verdict=''disagrees'') THEN ''disagrees''','']]);
 PERFORM pg_temp.plant('calibration: recorded but verified by nobody','ALTER TABLE public.mp_artwork_digest_verifications DISABLE TRIGGER USER;DELETE FROM public.mp_artwork_digest_verifications','pg_temp.dig(''new'',''object_sha'') IS NULL AND pg_temp.reg(''new'')->''calibration''=''null''',ARRAY[[dig,' OR g.standing IN (''verified'',''disagrees'')',' OR true']]);
 PERFORM pg_temp.plant('calibration: its verifier became an administrator','INSERT INTO public.mp_test_global_admins(id) VALUES(''66000000-0000-4000-8000-000000000002'')','pg_temp.dig(''new'',''object_sha'') IS NULL',ARRAY[[std,' AND public.mp_reviewer_still_independent(v.verified_by)','']]);
 one:='ALTER TABLE public.mp_artwork_digest_verifications DISABLE TRIGGER USER;ALTER TABLE public.mp_artwork_digest_provenance DISABLE TRIGGER USER;DELETE FROM public.mp_artwork_digest_verifications;DELETE FROM public.mp_artwork_digest_provenance WHERE sha256='||quote_literal(w.object_sha);
 PERFORM pg_temp.plant('calibration: unrecorded returns no row, and the registry does not call it ordinary',one,'pg_temp.dig(''new'',''object_sha'') IS NULL AND pg_temp.reg(''new'')->''calibration''=''null''',
  ARRAY[[reg,'WHEN g.standing=''verified'' THEN g.calibration END','ELSE false END']]);
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_native_delivery_digest_evidence(gen_random_uuid(),ARRAY[w.object_sha]))=0,'digest: unknown tenant returns no row');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_native_delivery_digest_evidence(%L,ARRAY[]::text[])',w.tenant),'22023') AND pg_temp.raises(format('SELECT public.mp_native_delivery_digest_evidence(%L,(SELECT array_agg(nd_test.sha(i::text)) FROM generate_series(1,513) i))',w.tenant),'22023'),'digest: an empty or oversized request is refused');

 -- Layouts.
 PERFORM pg_temp.plant('layout: not in Super Admin''s list','','NOT pg_temp.lay(''new'')->''platform_layouts'' ? ''02-advisor'' AND NOT pg_temp.reg(''new'')->''approved_layouts'' ? ''02-advisor''');
 PERFORM pg_temp.plant('layout: Super Admin emptied the list',super||'SELECT public.mp_admin_set_marketpass_layouts(''new'',1,ARRAY[]::text[],''synthetic'')','pg_temp.lay(''new'') IS NULL',ARRAY[[lay,' AND cardinality(l.layouts)>0','']]);
 PERFORM pg_temp.plant('layout: no record for the condition','DELETE FROM public.mp_marketpass_layout_policy WHERE condition=''new''','pg_temp.lay(''new'') IS NULL');
 PERFORM pg_temp.plant('layout: condition not open','UPDATE public.mp_media_platform_policy SET condition_new=false','pg_temp.lay(''new'') IS NULL',ARRAY[[lay,'WHEN ''new'' THEN y.condition_new','WHEN ''new'' THEN true']]);
 PERFORM pg_temp.plant('layout: MarketPASS not open on the platform','UPDATE public.mp_media_platform_policy SET authorized_channels=ARRAY[''customer-room'',''website-vdp'']','pg_temp.lay(''new'') IS NULL',ARRAY[[lay,' AND ''marketpass''=ANY(y.authorized_channels)','']]);
 PERFORM pg_temp.plant('layout: emergency shutdown','UPDATE public.mp_media_platform_policy SET emergency_shutdown=true','pg_temp.lay(''new'') IS NULL',ARRAY[[lay,' AND NOT y.emergency_shutdown','']]);
 PERFORM pg_temp.plant('layout: store not subscribed',format('UPDATE public.dealer_stores SET subscription_status=''suspended'' WHERE id=%L',w.store),'pg_temp.lay(''new'') IS NULL',ARRAY[[lay,' AND d.subscription_status=''subscribed''','']]);
 PERFORM pg_temp.ok(pg_temp.lay('new','demo') IS NULL,'layout: unknown condition returns no row');
END $$;
ROLLBACK;
