-- Disposable database only; applied after every migration and after the schema
-- fingerprint is taken. Synthetic tenants and catalog rows; no real bytes.
\ir ../marketpass_media_integration/01_fixture.sql
CREATE SCHEMA alx_test;
REVOKE ALL ON SCHEMA alx_test FROM public,anon,authenticated,service_role,sandbox_exec;
CREATE FUNCTION pg_temp.noop() RETURNS void LANGUAGE sql AS 'SELECT';

-- A servable marketpass head for a new car (mpi_test.make_head), a ready hero-null
-- snapshot (the existing publication gate, unchanged), plus what the
-- authority read needs: active autofilm and autolabels entitlements, an enabled
-- AutoFilm mapping, an active autofilm/marketpass grant, snapshot serving on,
-- and exterior appearance evidence for the factory master.
CREATE FUNCTION alx_test.world(p_width integer DEFAULT 1600,p_height integer DEFAULT 900)
RETURNS TABLE(tenant uuid,store uuid,stay uuid,instance uuid,version uuid,rendition uuid,grant_id uuid,mapping uuid)
LANGUAGE plpgsql AS $$
DECLARE s record; g uuid; m uuid:=gen_random_uuid(); rv bigint; h text;
BEGIN
 SELECT * INTO s FROM mpi_test.make_head(p_width,p_height);
 SELECT q.revision INTO rv FROM public.mp_snapshot_state q WHERE q.stay_id=s.stay;
 h:=public.mp_publish_snapshot(s.tenant,s.store,s.stay,rv,'s1','p1','m1',jsonb_build_object('contractVersion','marketpass-shared-1.0.1',
  'vehicle',jsonb_build_object('vin','1HGCM82633A004352'),
  'scope',jsonb_build_object('vin','1HGCM82633A004352','tenantId',s.tenant,'storeId',s.store,'instanceId',s.instance),
  'media',jsonb_build_object('hero',NULL)),clock_timestamp()+interval '10 minutes');
 IF h IS NULL THEN RAISE EXCEPTION 'fixture snapshot not published'; END IF;
 UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;
 INSERT INTO public.app_entitlements(tenant_id,app_slug,status) VALUES(s.tenant,'autofilm','active'),(s.tenant,'autolabels','active');
 INSERT INTO public.mp_autofilm_rooftop_stores(autofilm_rooftop_id,tenant_id,store_id,enabled) VALUES(m,s.tenant,s.store,true);
 g:=public.mp_issue_artwork_placement_grant(s.tenant,s.store,'autofilm','marketpass',clock_timestamp()+interval '1 hour','fixture');
 INSERT INTO public.mp_appearance_evidence(tenant_id,stay_id,store_id,vin,source_revision,full_configuration_sha,appearance_kind,appearance_sha,
  profile_revision,evidence_ref,reviewer_ref,upholstery_visibility)
 VALUES(s.tenant,s.stay,s.store,'1HGCM82633A004352','s1',repeat('e',64),'exterior',repeat('9',64),'profile','synthetic','synthetic','not-material');
 RETURN QUERY SELECT s.tenant,s.store,s.stay,s.instance,s.version,s.rendition,g,m;
END $$;

-- The six booleans, each derived independently, as one comparable string.
CREATE FUNCTION alx_test.vec(p_tenant uuid,p_store uuid,p_instance uuid,p_app text,p_channel text,p_grant uuid,p_vin text DEFAULT '1HGCM82633A004352')
RETURNS text LANGUAGE sql STABLE AS $$
 SELECT 'verified='||a.verified::int||' entitled='||a.entitled::int||' placement='||a.placement_authorized::int||
  ' custody='||a.custody_verified::int||' stock='||a.in_stock::int||' current='||a.current::int
 FROM public.mp_artwork_exchange_authority(p_tenant,p_store,p_instance,p_vin,p_app,p_channel,'wide-16x9',p_grant) a $$;

-- Test-only stand-in for the one missing primary source (climate revision).
-- The migration ships it returning NULL; tests that need a row replace it for
-- the surrounding transaction only.
CREATE FUNCTION alx_test.emulate_climate() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 CREATE OR REPLACE FUNCTION public.mp_artwork_exchange_climate_revision(p_tenant uuid,p_store uuid,p_stay uuid)
 RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS 'SELECT ''test-emulated-climate-1''::text';
END $$;

-- Adds a customer-room head to a world: schema capability check as well as
-- fixture. Returns the customer-room grant.
CREATE FUNCTION alx_test.add_customer_room(p_tenant uuid,p_store uuid,p_stay uuid,p_instance uuid)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE m record; rend uuid; ver uuid; rv bigint; h text; actor uuid:=gen_random_uuid(); g uuid;
BEGIN
 UPDATE public.mp_media_rooftop_control SET customer_room=true WHERE tenant_id=p_tenant AND store_id=p_store;
 UPDATE public.mp_dealer_media_preferences SET channels=ARRAY['marketpass','customer-room'] WHERE tenant_id=p_tenant AND store_id=p_store;
 SELECT r.master_id,r.master_sha,r.background_id,r.background_sha,r.object_id,r.object_sha INTO m FROM public.mp_media_renditions r
  WHERE r.tenant_id=p_tenant AND r.stay_id=p_stay AND r.channel='marketpass';
 INSERT INTO public.mp_media_renditions(tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,object_id,object_sha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,identity_sha)
  VALUES(p_tenant,p_store,p_stay,'1HGCM82633A004352',m.master_id,m.master_sha,m.background_id,m.background_sha,m.object_id,m.object_sha,'signature-v1','customer-room','wide-16x9','s1','p1','m1','sign','comp',repeat('2',64)) RETURNING id INTO rend;
 INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
  VALUES(p_tenant,rend,m.object_sha,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour');
 SELECT q.revision INTO rv FROM public.mp_snapshot_state q WHERE q.stay_id=p_stay;
 ver:=public.mp_stage_media_assignment(p_tenant,p_store,p_stay,'customer-room','wide-16x9',0,rv,'assign',rend,NULL,actor,'synthetic','policy','mpc1:11:7:3','s1','p1','m1');
 IF ver IS NULL THEN RAISE EXCEPTION 'customer-room assignment failed'; END IF;
 SELECT q.revision INTO rv FROM public.mp_snapshot_state q WHERE q.stay_id=p_stay;
 h:=public.mp_publish_snapshot(p_tenant,p_store,p_stay,rv,'s1','p1','m1',jsonb_build_object('contractVersion','marketpass-shared-1.0.1',
  'vehicle',jsonb_build_object('vin','1HGCM82633A004352'),
  'scope',jsonb_build_object('vin','1HGCM82633A004352','tenantId',p_tenant,'storeId',p_store,'instanceId',p_instance),
  'media',jsonb_build_object('hero',NULL)),clock_timestamp()+interval '10 minutes');
 IF h IS NULL THEN RAISE EXCEPTION 'customer-room snapshot not published'; END IF;
 g:=public.mp_issue_artwork_placement_grant(p_tenant,p_store,'autofilm','customer-room',clock_timestamp()+interval '1 hour','fixture customer room');
 RETURN g;
END $$;

-- An Inventory (website-vdp, landscape-3x2) head on the world's stay, with its own
-- retail-inventory background and rendition, approved and republished.
CREATE FUNCTION alx_test.add_inventory(p_tenant uuid,p_store uuid,p_stay uuid,p_instance uuid,p_channel text DEFAULT 'website-vdp')
RETURNS TABLE(version uuid,rendition uuid,object_sha text) LANGUAGE plpgsql AS $$
DECLARE m record; rend uuid; ver uuid; rv bigint; h text; actor uuid:=gen_random_uuid(); bo uuid; bg uuid; ro uuid; ctx text;
 bs text:=encode(sha256(convert_to('inv-bg:'||p_stay::text||p_channel,'UTF8')),'hex');
 os text:=encode(sha256(convert_to('inv-out:'||p_stay::text||p_channel,'UTF8')),'hex');
BEGIN
 UPDATE public.mp_media_rooftop_control SET website_inventory=true,inventory_feed=true,my_domain_inventory=true WHERE tenant_id=p_tenant AND store_id=p_store;
 UPDATE public.mp_dealer_media_preferences SET channels=(SELECT array_agg(DISTINCT c) FROM unnest(channels||ARRAY[p_channel]) c) WHERE tenant_id=p_tenant AND store_id=p_store;
 SELECT r.master_id,r.master_sha,r.vin INTO m FROM public.mp_media_renditions r WHERE r.tenant_id=p_tenant AND r.stay_id=p_stay AND r.channel='marketpass';
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
  VALUES(p_tenant,bs,p_tenant::text||'/'||bs||'.webp','image/webp',3,1920,1280,statement_timestamp()-interval '1 second') RETURNING id INTO bo;
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
  VALUES(p_tenant,os,p_tenant::text||'/'||os||'.webp','image/webp',3,1920,1280,statement_timestamp()-interval '1 second') RETURNING id INTO ro;
 INSERT INTO public.mp_background_masters(tenant_id,oem,family,geometry_id,collection_revision,season,lighting,profile,object_id,object_sha,facility_evidence_ref,rights_evidence_ref)
  VALUES(p_tenant,'INFINITI','retail-inventory-v1','geo-inventory','col','master','daylight','landscape-3x2',bo,bs,'synthetic','synthetic') RETURNING id INTO bg;
 INSERT INTO public.mp_media_review_decisions(tenant_id,background_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
  VALUES(p_tenant,bg,bs,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour');
 INSERT INTO public.mp_media_renditions(tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,object_id,object_sha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,identity_sha)
  VALUES(p_tenant,p_store,p_stay,m.vin,m.master_id,m.master_sha,bg,bs,ro,os,'retail-inventory-v1',p_channel,'landscape-3x2','s1','p1','m1','sign','comp',repeat('3',64)) RETURNING id INTO rend;
 INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
  VALUES(p_tenant,rend,os,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour');
 SELECT q.revision INTO rv FROM public.mp_snapshot_state q WHERE q.stay_id=p_stay;
 SELECT c.settings_revision INTO ctx FROM public.mp_media_control_context_candidate(p_tenant,p_store,p_stay,p_channel) c;
 ver:=public.mp_stage_media_assignment(p_tenant,p_store,p_stay,p_channel,'landscape-3x2',0,rv,'assign',rend,NULL,actor,'synthetic','policy',ctx,'s1','p1','m1');
 IF ver IS NULL THEN RAISE EXCEPTION 'inventory assignment failed'; END IF;
 SELECT q.revision INTO rv FROM public.mp_snapshot_state q WHERE q.stay_id=p_stay;
 h:=public.mp_publish_snapshot(p_tenant,p_store,p_stay,rv,'s1','p1','m1',jsonb_build_object('contractVersion','marketpass-shared-1.0.1',
  'vehicle',jsonb_build_object('vin',m.vin),'scope',jsonb_build_object('vin',m.vin,'tenantId',p_tenant,'storeId',p_store,'instanceId',p_instance),
  'media',jsonb_build_object('hero',NULL)),clock_timestamp()+interval '10 minutes');
 IF h IS NULL THEN RAISE EXCEPTION 'inventory snapshot not published'; END IF;
 RETURN QUERY SELECT ver,rend,os;
END $$;
