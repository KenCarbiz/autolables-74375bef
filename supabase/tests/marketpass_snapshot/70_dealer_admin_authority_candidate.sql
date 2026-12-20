-- Disposable database only. Dealer-admin authority candidate: membership,
-- role revocation, cross-dealer isolation, subscription, Super Admin state,
-- stale head revisions and VIN overrides across a re-acquisition.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.ok(b boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF b IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'ok  %',label; END $$;
CREATE FUNCTION pg_temp.grants(u uuid,ver uuid) RETURNS bigint LANGUAGE sql AS $$
 SELECT count(*) FROM public.mp_admin_artwork_preview_grant_candidate(u,ver) $$;
DO $$
DECLARE t uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid(); st uuid:=gen_random_uuid(); st2 uuid:=gen_random_uuid();
 other_store uuid:=gen_random_uuid(); grp uuid:=gen_random_uuid(); grp2 uuid:=gen_random_uuid();
 inv uuid:=gen_random_uuid(); vi uuid:=gen_random_uuid(); vnew uuid; stay uuid; stay2 uuid; actor uuid:=gen_random_uuid();
 admin uuid:=gen_random_uuid(); sales uuid:=gen_random_uuid(); pending uuid:=gen_random_uuid(); foreign_admin uuid:=gen_random_uuid(); dup uuid:=gen_random_uuid();
 mo uuid; bo uuid; ro uuid; master uuid; bg uuid; rend uuid; ver uuid; ver2 uuid; rev1 text; rev2 text; p jsonb;
 v text:='JN1TESTADMN000001'; ms text:=repeat('a',64); bs text:=repeat('b',64); os text:=repeat('c',64);
 src text:=repeat('d',64); cfg text:=repeat('e',64);
BEGIN
 INSERT INTO public.tenants(id) VALUES(t),(t2);
 INSERT INTO public.dealer_groups(id,tenant_id,name) VALUES(grp,t,'Synthetic group'),(grp2,t2,'Other group');
 INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name,status,subscription_status) VALUES
  (st,grp,t,'Synthetic store','active','subscribed'),(other_store,grp,t,'Sister store','active','subscribed'),
  (st2,grp2,t2,'Other dealer','active','subscribed');
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES
  (t,admin,'manager',now()),(t,sales,'salesperson',now()),(t,pending,'owner',NULL),
  (t2,foreign_admin,'owner',now()),(t,dup,'owner',now()),(t,dup,'gsm',now());
 INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition) VALUES(inv,st,grp,v,'used');
 INSERT INTO public.vehicle_instances(id,tenant_id,store_id,vin) VALUES(vi,t,st,v);
 stay:=public.mp_open_stay(t,st,inv,vi,'synthetic-admin');
 PERFORM pg_temp.ok(public.mp_advance_snapshot(t,st,stay,1,'s1','p1','m1'),'advance');
 UPDATE public.mp_media_platform_control SET revision=11,enabled=true,preparation=true,delivery=true WHERE singleton;
 INSERT INTO public.mp_media_rooftop_control(tenant_id,store_id,revision,enabled,preparation,marketpass,used_enhancement)
 VALUES(t,st,7,true,true,true,true);
 INSERT INTO public.mp_dealer_media_preferences(tenant_id,store_id,revision,platform_revision,rooftop_revision,used_mode,channels)
 VALUES(t,st,3,11,7,'actual-enhanced',ARRAY['marketpass']);
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
 VALUES(t,ms,t::text||'/'||ms||'.webp','image/webp',3,1600,900,statement_timestamp()-interval '1 second') RETURNING id INTO mo;
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
 VALUES(t,bs,t::text||'/'||bs||'.webp','image/webp',3,1600,900,statement_timestamp()-interval '1 second') RETURNING id INTO bo;
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
 VALUES(t,os,t::text||'/'||os||'.webp','image/webp',3,1600,900,statement_timestamp()-interval '1 second') RETURNING id INTO ro;
 -- Use actual photography for the used-vehicle fixture; factory art is now correctly rejected.
 INSERT INTO public.mp_vehicle_masters(tenant_id,stay_id,store_id,vin,source_kind,source_sha,camera_revision,lighting,design_revision,processor_revision,identity_sha,object_id,object_sha,rights_evidence_ref)
 VALUES(t,stay,st,v,'actual-enhanced',src,'cam','daylight','design','proc',repeat('f',64),mo,ms,'synthetic') RETURNING id INTO master;
 INSERT INTO public.mp_background_masters(tenant_id,oem,family,geometry_id,collection_revision,season,lighting,profile,object_id,object_sha,facility_evidence_ref,rights_evidence_ref)
 VALUES(t,'INFINITI','signature-v1','geo','col','master','daylight','wide-16x9',bo,bs,'synthetic','synthetic') RETURNING id INTO bg;
 INSERT INTO public.mp_media_renditions(tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,object_id,object_sha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,identity_sha)
 VALUES(t,st,stay,v,master,ms,bg,bs,ro,os,'signature-v1','marketpass','wide-16x9','s1','p1','m1','sign','comp',repeat('1',64)) RETURNING id INTO rend;
 INSERT INTO public.mp_media_review_decisions(tenant_id,master_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
 VALUES(t,master,ms,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour');
 INSERT INTO public.mp_media_review_decisions(tenant_id,background_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
 VALUES(t,bg,bs,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour');
 INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
 VALUES(t,rend,os,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour');
 ver:=public.mp_stage_media_assignment(t,st,stay,'marketpass','wide-16x9',0,1,'assign',rend,NULL,actor,'synthetic','policy','mpc1:11:7:3','s1','p1','m1');
 PERFORM pg_temp.ok(ver IS NOT NULL,'synthetic assigned head');

 -- Membership and role.
 PERFORM pg_temp.ok(pg_temp.grants(admin,ver)=1,'settings manager of the owning tenant gets one grant');
 PERFORM pg_temp.ok((SELECT tenant_id=t AND store_id=st AND stay_id=stay AND vin=v AND channel='marketpass' AND profile='wide-16x9' AND version_id=ver AND role='manager'
  FROM public.mp_admin_artwork_preview_grant_candidate(admin,ver)),'grant scope comes from the server rows, not the caller');
 PERFORM pg_temp.ok(pg_temp.grants(sales,ver)=0,'salesperson (no can_manage_settings) denied');
 PERFORM pg_temp.ok(pg_temp.grants(pending,ver)=0,'unaccepted invitation denied');
 PERFORM pg_temp.ok(pg_temp.grants(foreign_admin,ver)=0,'owner of another dealership denied (cross-dealership)');
 PERFORM pg_temp.ok(pg_temp.grants(dup,ver)=0,'ambiguous duplicate membership denied');
 PERFORM pg_temp.ok(pg_temp.grants(NULL,ver)=0,'missing session user denied');
 PERFORM pg_temp.ok(pg_temp.grants(admin,gen_random_uuid())=0,'unknown version denied');
 PERFORM pg_temp.ok(public.mp_image_studio_projection_candidate(foreign_admin,st) IS NULL,'cross-dealership projection returns nothing');
 PERFORM pg_temp.ok(public.mp_image_studio_projection_candidate(admin,st2) IS NULL,'another dealership''s store returns nothing to this member');
 PERFORM pg_temp.ok(public.mp_image_studio_projection_candidate(sales,st) IS NULL,'projection requires settings role');

 SELECT grant_revision INTO rev1 FROM public.mp_admin_artwork_preview_grant_candidate(admin,ver);
 UPDATE public.tenant_members SET role='salesperson' WHERE user_id=admin;
 PERFORM pg_temp.ok(pg_temp.grants(admin,ver)=0,'revoked settings role denies immediately');
 UPDATE public.tenant_members SET role='gsm' WHERE user_id=admin;
 SELECT grant_revision INTO rev2 FROM public.mp_admin_artwork_preview_grant_candidate(admin,ver);
 PERFORM pg_temp.ok(rev2 IS NOT NULL AND rev2<>rev1,'role change rotates the grant revision (old revision is stale)');
 UPDATE public.tenant_members SET role='manager' WHERE user_id=admin;

 -- Subscription and rooftop state; Super Admin state is reported, never widened.
 UPDATE public.dealer_stores SET subscription_status='unsubscribed' WHERE id=st;
 PERFORM pg_temp.ok(pg_temp.grants(admin,ver)=0,'cancelled subscription denies preview');
 p:=public.mp_image_studio_projection_candidate(admin,st);
 PERFORM pg_temp.ok(p IS NOT NULL AND (p#>>'{store,subscribed}')='false','projection still explains the unsubscribed rooftop');
 UPDATE public.dealer_stores SET subscription_status='suspended' WHERE id=st;
 PERFORM pg_temp.ok(pg_temp.grants(admin,ver)=0,'suspended subscription denies preview');
 UPDATE public.dealer_stores SET subscription_status='subscribed',status='inactive' WHERE id=st;
 PERFORM pg_temp.ok(pg_temp.grants(admin,ver)=0,'disabled rooftop denies preview');
 UPDATE public.dealer_stores SET status='active' WHERE id=st;
 PERFORM pg_temp.ok(pg_temp.grants(admin,ver)=1,'restored rooftop grants again');
 UPDATE public.mp_media_platform_control SET enabled=false,preparation=false,delivery=false WHERE singleton;
 p:=public.mp_image_studio_projection_candidate(admin,st);
 PERFORM pg_temp.ok((p#>>'{platform,enabled}')='false' AND (p#>>'{platform,delivery}')='false' AND (p#>>'{preferences,usedMode}')='actual-enhanced',
  'platform suspension is reported over a saved dealer preference');
 UPDATE public.mp_media_platform_control SET enabled=true,preparation=true,delivery=true WHERE singleton;
 p:=public.mp_image_studio_projection_candidate(admin,other_store);
 PERFORM pg_temp.ok(p IS NOT NULL AND p->'rooftop'='null'::jsonb AND p->'preferences'='null'::jsonb AND jsonb_array_length(p->'vinOverrides')=0,
  'sister store with no Super Admin row shows no grants and no preferences');
 UPDATE public.mp_media_platform_control SET revision=12 WHERE singleton;
 p:=public.mp_image_studio_projection_candidate(admin,st);
 PERFORM pg_temp.ok((p#>>'{preferences,current}')='false','preference saved against an old platform revision is reported stale');
 UPDATE public.mp_media_platform_control SET revision=11 WHERE singleton;

 -- Stale head revision: a newer version supersedes the old one.
 p:=public.mp_image_studio_projection_candidate(admin,st);
 PERFORM pg_temp.ok(jsonb_array_length(p->'vinOverrides')=1 AND (p#>>'{vinOverrides,0,heads,0,versionId}')=ver::text,'VIN override lists the current head');
 ver2:=public.mp_stage_media_assignment(t,st,stay,'marketpass','wide-16x9',1,(SELECT revision FROM public.mp_snapshot_state WHERE stay_id=stay),'suppress',NULL,NULL,actor,'dealer chose original photos','policy','mpc1:11:7:3','s1','p1','m1');
 PERFORM pg_temp.ok(ver2 IS NOT NULL,'suppress staged');
 PERFORM pg_temp.ok(pg_temp.grants(admin,ver)=0,'superseded version (stale head revision) denied');
 PERFORM pg_temp.ok(pg_temp.grants(admin,ver2)=0,'suppress version has no artwork to preview');

 -- Vehicle leaves inventory and is re-acquired: the override must not carry forward.
 UPDATE public.vehicle_instances SET status='disposed',custody_state='delivered',disposed_at=clock_timestamp() WHERE id=vi;
 INSERT INTO public.vehicle_instances(tenant_id,store_id,vin,opened_reason,previous_instance_id) VALUES(t,st,v,'reacquired',vi) RETURNING id INTO vnew;
 stay2:=public.mp_open_stay(t,st,inv,vnew,'synthetic-return');
 PERFORM pg_temp.ok(stay2 IS NOT NULL AND stay2<>stay,'re-acquisition opens a new stay');
 p:=public.mp_image_studio_projection_candidate(admin,st);
 PERFORM pg_temp.ok(jsonb_array_length(p->'vinOverrides')=1 AND (p#>>'{vinOverrides,0,stay}')=stay2::text
  AND jsonb_array_length(p#>'{vinOverrides,0,heads}')=0,'re-acquired VIN starts with no override');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_delivery_heads WHERE stay_id=stay2),'no head copied to the new stay');
 PERFORM pg_temp.ok(pg_temp.grants(admin,ver)=0,'old stay version stays denied after re-acquisition');
END $$;

-- Privileges: owner-only.
SELECT pg_temp.ok(NOT has_function_privilege(r,f,'EXECUTE'),r||' cannot execute '||f)
FROM unnest(ARRAY['anon','authenticated','service_role','sandbox_exec']) r,
 unnest(ARRAY['public.mp_dealer_admin_member_candidate(uuid,uuid,uuid)','public.mp_admin_artwork_preview_grant_candidate(uuid,uuid)',
  'public.mp_image_studio_projection_candidate(uuid,uuid)']) f;
ROLLBACK;
