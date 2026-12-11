-- Disposable database only. All membership, editor grants and preferences are synthetic.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.studio_ok(b boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF b IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'ok %',label; END $$;
CREATE FUNCTION pg_temp.save_denied(a uuid,s uuid,gr bigint,g bigint,r bigint,p bigint,n text,u text,c text,se text,ch text[],expected text) RETURNS boolean
LANGUAGE plpgsql AS $$
BEGIN
 PERFORM public.mp_save_image_studio_preferences_candidate(a,s,gr,g,r,p,n,u,c,se,ch,'synthetic denied');
 RETURN false;
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE=expected;
END $$;
DO $$
DECLARE t uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid(); g uuid:=gen_random_uuid(); g2 uuid:=gen_random_uuid();
 st uuid:=gen_random_uuid(); sister uuid:=gen_random_uuid(); foreign_store uuid:=gen_random_uuid();
 editor uuid:=gen_random_uuid(); issuer uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); pending uuid:=gen_random_uuid();
 salesperson uuid:=gen_random_uuid(); inv uuid:=gen_random_uuid(); vi uuid:=gen_random_uuid(); stay uuid; member text;
 result jsonb; v text:='JN1TESTSAVE000001'; before_rev bigint; before_seq bigint;
BEGIN
 INSERT INTO public.tenants(id) VALUES(t),(t2);
 INSERT INTO public.dealer_groups(id,tenant_id,name) VALUES(g,t,'Studio group'),(g2,t2,'Other group');
 INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name,status,subscription_status) VALUES
 (st,g,t,'Studio store','active','subscribed'),(sister,g,t,'Sister store','active','subscribed'),
 (foreign_store,g2,t2,'Other store','active','subscribed');
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES
 (t,editor,'manager',now()),(t2,outsider,'owner',now()),(t,pending,'owner',NULL),(t,salesperson,'salesperson',now());
 INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition) VALUES(inv,st,g,v,'new');
 INSERT INTO public.vehicle_instances(id,tenant_id,store_id,vin) VALUES(vi,t,st,v);
 stay:=public.mp_open_stay(t,st,inv,vi,'studio-save-test');
 PERFORM pg_temp.studio_ok(stay IS NOT NULL,'open synthetic stay');
 PERFORM pg_temp.studio_ok(public.mp_advance_snapshot(t,st,stay,1,'s1','p1','m1'),'prepare initial revision');
 UPDATE public.mp_media_platform_control SET revision=11,enabled=true,preparation=true,delivery=true WHERE singleton;
 INSERT INTO public.mp_media_rooftop_control(tenant_id,store_id,revision,enabled,preparation,marketpass,used_enhancement,cpo)
 VALUES(t,st,7,true,true,true,true,true),(t,sister,7,true,true,true,true,true),(t2,foreign_store,7,true,true,true,true,true);
 SELECT member_revision INTO member FROM public.mp_dealer_admin_member_candidate(editor,t,st);
 PERFORM pg_temp.studio_ok(member IS NOT NULL,'current member fingerprint');
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,st,1,11,7,0,'factory','original','original','year-round',ARRAY['marketpass'],'42501'),'membership alone cannot write');
 -- Owner-only fixture inserts, not a production grant issuance path.
 INSERT INTO public.mp_image_studio_editor_grants(tenant_id,store_id,user_id,revision,member_revision,expires_at,issued_by,reason)
 VALUES(t,st,editor,1,member,clock_timestamp()+interval '1 hour',issuer,'synthetic');
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,sister,1,11,7,0,'factory','original','original','year-round',ARRAY['marketpass'],'42501'),'sister store denied without its own grant');
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,foreign_store,1,11,7,0,'factory','original','original','year-round',ARRAY['marketpass'],'42501'),'cross-tenant store denied');
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(outsider,st,1,11,7,0,'factory','original','original','year-round',ARRAY['marketpass'],'42501'),'foreign actor denied');
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(pending,st,1,11,7,0,'factory','original','original','year-round',ARRAY['marketpass'],'42501'),'pending invitation denied');
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(salesperson,st,1,11,7,0,'factory','original','original','year-round',ARRAY['marketpass'],'42501'),'salesperson denied');
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,st,2,11,7,0,'factory','original','original','year-round',ARRAY['marketpass'],'42501'),'stale grant revision denied');
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,st,1,10,7,0,'factory','original','original','year-round',ARRAY['marketpass'],'40001'),'stale platform CAS denied');
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,st,1,11,6,0,'factory','original','original','year-round',ARRAY['marketpass'],'40001'),'stale rooftop CAS denied');
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,st,1,11,7,0,'factory','representative','original','year-round',ARRAY['marketpass'],'22023'),'used representative photography denied');
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,st,1,11,7,0,'factory','original','intelligent','year-round',ARRAY['marketpass'],'22023'),'CPO intelligent representative route denied');
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,st,1,11,7,0,'factory','original','original','year-round',ARRAY['website-vdp'],'42501'),'ungranted distribution denied');
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,st,1,11,7,0,'factory','original','original','automatic',ARRAY['marketpass'],'42501'),'ungranted season policy denied');
 PERFORM pg_temp.studio_ok(NOT EXISTS(SELECT 1 FROM public.mp_dealer_media_preferences WHERE store_id=st)
 AND NOT EXISTS(SELECT 1 FROM public.mp_dealer_media_preference_audit WHERE store_id=st),'denials wrote no preferences or audit');
 SELECT revision INTO before_rev FROM public.mp_snapshot_state WHERE stay_id=stay;
 SELECT coalesce(max(seq),0) INTO before_seq FROM public.mp_snapshot_outbox WHERE stay_id=stay;
 result:=public.mp_save_image_studio_preferences_candidate(editor,st,1,11,7,0,'factory','actual-enhanced','original','year-round',ARRAY['marketpass'],'synthetic save');
 PERFORM pg_temp.studio_ok(result=jsonb_build_object('changed',true,'revision','1'),'authorized CAS save committed in scratch transaction');
 PERFORM pg_temp.studio_ok((SELECT revision=1 AND new_mode='factory' AND used_mode='actual-enhanced' AND cpo_mode='original' AND channels=ARRAY['marketpass'] FROM public.mp_dealer_media_preferences WHERE store_id=st AND tenant_id=t),'persisted exact preferences');
 PERFORM pg_temp.studio_ok((SELECT actor_id=editor AND revision=1 AND reason='synthetic save' AND after_state->>'new_mode'='factory' FROM public.mp_dealer_media_preference_audit WHERE store_id=st AND tenant_id=t),'append-only audit records actual editor');
 PERFORM pg_temp.studio_ok((SELECT revision=before_rev+1 AND ready_sha IS NULL FROM public.mp_snapshot_state WHERE stay_id=stay)
 AND (SELECT reason='media_preferences' AND seq=before_seq+1 FROM public.mp_snapshot_outbox WHERE stay_id=stay),'save invalidates current snapshot and queues refresh');
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,st,1,11,7,0,'original','original','original','year-round',ARRAY[]::text[],'40001'),'stale preference CAS denied');
 result:=public.mp_save_image_studio_preferences_candidate(editor,st,1,11,7,1,'factory','actual-enhanced','original','year-round',ARRAY['marketpass'],'synthetic no-op');
 PERFORM pg_temp.studio_ok(result=jsonb_build_object('changed',false,'revision','1')
 AND (SELECT count(*)=1 FROM public.mp_dealer_media_preference_audit WHERE store_id=st)
 AND (SELECT revision=before_rev+1 FROM public.mp_snapshot_state WHERE stay_id=stay),'no-op preserves audit and snapshot revision');
 UPDATE public.tenant_members SET role='gsm' WHERE tenant_id=t AND user_id=editor;
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,st,1,11,7,1,'original','original','original','year-round',ARRAY[]::text[],'42501'),'changed membership invalidates old grant binding');
 UPDATE public.tenant_members SET role='manager' WHERE tenant_id=t AND user_id=editor;
 UPDATE public.mp_image_studio_editor_grants SET revoked_at=clock_timestamp(),revision=2 WHERE store_id=st AND user_id=editor;
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,st,2,11,7,1,'original','original','original','year-round',ARRAY[]::text[],'42501'),'revoked grant denied even with current grant revision');
 UPDATE public.mp_image_studio_editor_grants SET revoked_at=NULL,revision=3,expires_at=clock_timestamp()-interval '1 second' WHERE store_id=st AND user_id=editor;
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,st,3,11,7,1,'original','original','original','year-round',ARRAY[]::text[],'42501'),'expired grant denied');
 UPDATE public.mp_image_studio_editor_grants SET revision=4,expires_at=clock_timestamp()+interval '1 hour' WHERE store_id=st AND user_id=editor;
 UPDATE public.dealer_stores SET subscription_status='suspended' WHERE id=st;
 PERFORM pg_temp.studio_ok(pg_temp.save_denied(editor,st,4,11,7,1,'original','original','original','year-round',ARRAY[]::text[],'42501'),'suspended store denied');
 UPDATE public.dealer_stores SET subscription_status='subscribed' WHERE id=st;
 result:=public.mp_save_image_studio_preferences_candidate(editor,st,4,11,7,1,'original','original','original','year-round',ARRAY[]::text[],'restore original');
 PERFORM pg_temp.studio_ok(result=jsonb_build_object('changed',true,'revision','2')
 AND (SELECT count(*)=2 FROM public.mp_dealer_media_preference_audit WHERE store_id=st)
 AND (SELECT new_mode='original' AND used_mode='original' AND cardinality(channels)=0 FROM public.mp_dealer_media_preferences WHERE store_id=st),'restore original settings persisted and audited');
 PERFORM pg_temp.studio_ok(NOT EXISTS(SELECT 1 FROM public.mp_dealer_media_preferences WHERE store_id IN (sister,foreign_store)),'other rooftops never modified');
END $$;
SELECT pg_temp.studio_ok(NOT has_function_privilege(r,f,'EXECUTE'),r||' cannot execute '||f)
 FROM unnest(ARRAY['anon','authenticated','service_role','sandbox_exec']) r,
 unnest(ARRAY['public.mp_write_dealer_media_preferences_internal(uuid,uuid,uuid,bigint,bigint,bigint,text,text,text,text,text[],text)',
 'public.mp_save_image_studio_preferences_candidate(uuid,uuid,bigint,bigint,bigint,bigint,text,text,text,text,text[],text)']) f;
SELECT pg_temp.studio_ok(NOT has_table_privilege(r,'public.mp_image_studio_editor_grants','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),r||' cannot manipulate editor grants')
 FROM unnest(ARRAY['anon','authenticated','service_role','sandbox_exec']) r;
ROLLBACK;
