-- Destination runtime authority (20261211104000): Inventory channels get the same
-- server-only fences as MarketPASS; Customer Room stays held with no reads or grants.
\set ON_ERROR_STOP 1
\ir ../marketpass_media_integration/02_helpers.sql
BEGIN;
DO $$
DECLARE w record; inv record; e record; g uuid; n integer; ver uuid; vin text;
BEGIN
 SELECT * INTO w FROM alx_test.world();
 SELECT s.vin INTO vin FROM public.mp_inventory_stays s WHERE s.id=w.stay;
 PERFORM pg_temp.ok(public.mp_runtime_destination('marketpass')='marketpass'
  AND public.mp_runtime_destination('website-vdp')='inventory' AND public.mp_runtime_destination('website-srp')='inventory'
  AND public.mp_runtime_destination('inventory-feed')='inventory' AND public.mp_runtime_destination('my-domain-inventory')='inventory','runtime destinations are MarketPASS and the four Inventory channels');
 PERFORM pg_temp.ok(public.mp_runtime_destination('customer-room') IS NULL AND public.mp_runtime_destination('social') IS NULL
  AND public.mp_runtime_destination('website-marketing') IS NULL AND public.mp_runtime_destination(NULL) IS NULL,'Customer Room, marketing and social have no runtime destination');
 BEGIN
  INSERT INTO public.mp_media_renditions(tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,object_id,object_sha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,identity_sha)
   SELECT r.tenant_id,r.store_id,r.stay_id,r.vin,r.master_id,r.master_sha,r.background_id,r.background_sha,r.object_id,r.object_sha,'signature-v1','website-vdp',r.profile,'s1','p1','m1','sign','comp',repeat('4',64)
   FROM public.mp_media_renditions r WHERE r.stay_id=w.stay AND r.channel='marketpass';
  PERFORM pg_temp.ok(false,'a cinematic-family rendition on an Inventory channel is refused');
 EXCEPTION WHEN check_violation THEN PERFORM pg_temp.ok(true,'a cinematic-family rendition on an Inventory channel is refused');
 END;

 SELECT * INTO inv FROM alx_test.add_inventory(w.tenant,w.store,w.stay,w.instance);
 PERFORM pg_temp.ok(inv.version IS NOT NULL,'an Inventory head is staged through the normal assignment fence and republished');
 SELECT * INTO e FROM public.mp_media_delivery_evidence(w.tenant,w.store,w.stay,'website-vdp','landscape-3x2',inv.version);
 PERFORM pg_temp.ok(e.verified IS TRUE AND e.placement_approved AND e.source_kind='factory' AND e.expires_ms>0,'Inventory delivery evidence is read from primary records');
 SELECT count(*) INTO n FROM public.mp_private_rendition_lookup_service(w.tenant,w.store,w.stay,'website-vdp','landscape-3x2',e.policy_revision,
  e.settings_revision,inv.version,e.source_kind,e.configuration_sha,e.master_source_sha,e.background_sha);
 PERFORM pg_temp.ok(n=1,'the fenced primary lookup returns exactly the Inventory rendition');
 PERFORM pg_temp.ok((SELECT l.object_sha FROM public.mp_private_rendition_lookup_service(w.tenant,w.store,w.stay,'website-vdp','landscape-3x2',e.policy_revision,
  e.settings_revision,inv.version,e.source_kind,e.configuration_sha,e.master_source_sha,e.background_sha) l)=inv.object_sha,'the lookup serves the Inventory object, not the MarketPASS one');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_delivery_evidence(w.tenant,w.store,w.stay,'website-vdp','landscape-3x2',w.version))
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_delivery_evidence(w.tenant,w.store,w.stay,'marketpass','wide-16x9',inv.version)),'a version is evidence only for its own channel head');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_delivery_evidence(w.tenant,w.store,w.stay,'website-vdp','wide-16x9',inv.version))
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_delivery_evidence(w.tenant,w.store,w.stay,'website-srp','landscape-3x2',inv.version)),'no other profile or Inventory channel reads the head');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_media_billing_mapping(w.tenant,w.store,w.stay,'website-vdp','landscape-3x2',inv.version))=1,'the Inventory head has one rooftop billing mapping');

 g:=public.mp_issue_destination_request_grant('ci-a','website-vdp',w.tenant,w.store,w.stay,'landscape-3x2',inv.version,clock_timestamp()+interval '5 minutes');
 PERFORM pg_temp.ok(g IS NOT NULL AND (SELECT audience FROM public.mp_media_request_grants WHERE id=g)='autolabels-private-inventory-media','an Inventory grant carries the Inventory audience');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_media_request_grant_current(g,'autolabels-server','autolabels-private-inventory-media','ci-a',w.tenant,w.store,w.stay,'website-vdp','landscape-3x2',inv.version,'1'))=1,'the Inventory grant reads current for its own claims');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_request_grant_current(g,'autolabels-server','autolabels-private-marketpass-media','ci-a',w.tenant,w.store,w.stay,'website-vdp','landscape-3x2',inv.version,'1'))
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_request_grant_current(g,'autolabels-server','autolabels-private-inventory-media','ci-a',w.tenant,w.store,w.stay,'website-srp','landscape-3x2',inv.version,'1')),'an Inventory grant does not verify under the MarketPASS audience or another Inventory channel');
 PERFORM pg_temp.ok(public.mp_issue_destination_request_grant('ci-a','website-vdp',w.tenant,w.store,w.stay,'landscape-3x2',w.version,clock_timestamp()+interval '5 minutes') IS NULL
  AND public.mp_issue_destination_request_grant('ci-a','website-vdp',w.tenant,w.store,w.stay,'landscape-3x2',inv.version,clock_timestamp()+interval '2 days') IS NULL,'Inventory grants need the current head and at most a day');

 PERFORM alx_test.add_customer_room(w.tenant,w.store,w.stay,w.instance);
 SELECT h.version_id INTO ver FROM public.mp_media_delivery_heads h WHERE h.stay_id=w.stay AND h.channel='customer-room';
 PERFORM pg_temp.ok(ver IS NOT NULL,'fixture: a Customer Room head exists');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_delivery_evidence(w.tenant,w.store,w.stay,'customer-room','wide-16x9',ver))
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_billing_mapping(w.tenant,w.store,w.stay,'customer-room','wide-16x9',ver))
  AND public.mp_issue_destination_request_grant('ci-a','customer-room',w.tenant,w.store,w.stay,'wide-16x9',ver,clock_timestamp()+interval '5 minutes') IS NULL,
  'Customer Room is held: no evidence, mapping or grant');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_private_rendition_lookup_service(w.tenant,w.store,w.stay,'customer-room','wide-16x9','policy','x',ver,'factory',repeat('0',64),repeat('0',64),repeat('0',64))),'Customer Room has no fenced lookup');
 BEGIN
  INSERT INTO public.mp_media_request_grants(issuer,audience,environment,tenant_id,store_id,stay_id,vin,channel,profile,version_id,expires_at)
   VALUES('autolabels-server','autolabels-private-marketpass-media','ci-a',w.tenant,w.store,w.stay,vin,'customer-room','wide-16x9',ver,clock_timestamp()+interval '1 minute');
  PERFORM pg_temp.ok(false,'a Customer Room grant row is refused by the table');
 EXCEPTION WHEN check_violation THEN PERFORM pg_temp.ok(true,'a Customer Room grant row is refused by the table');
 END;
 BEGIN
  INSERT INTO public.mp_media_request_grants(issuer,audience,environment,tenant_id,store_id,stay_id,vin,channel,profile,version_id,expires_at)
   VALUES('autolabels-server','autolabels-private-marketpass-media','ci-a',w.tenant,w.store,w.stay,vin,'website-vdp','landscape-3x2',inv.version,clock_timestamp()+interval '1 minute');
  PERFORM pg_temp.ok(false,'an Inventory grant row under the MarketPASS audience is refused');
 EXCEPTION WHEN check_violation THEN PERFORM pg_temp.ok(true,'an Inventory grant row under the MarketPASS audience is refused');
 END;
 PERFORM pg_temp.ok(NOT has_function_privilege('service_role','public.mp_issue_destination_request_grant(text,text,uuid,uuid,uuid,text,uuid,timestamptz)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_media_delivery_evidence(uuid,uuid,uuid,text,text,uuid)','EXECUTE')
  AND NOT has_function_privilege('anon','public.mp_private_rendition_lookup_service(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text)','EXECUTE')
  AND has_function_privilege('service_role','public.mp_media_delivery_evidence(uuid,uuid,uuid,text,text,uuid)','EXECUTE'),'issuance is owner-only; reads are service_role-only');
END $$;
ROLLBACK;
