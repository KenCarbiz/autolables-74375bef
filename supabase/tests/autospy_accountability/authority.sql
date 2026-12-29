-- Disposable PostgreSQL only. Run after foundation and proposed authority.
BEGIN;
INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','active'),
 ('10000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','active'),
 ('20000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002','active');
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES
 ('30000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','general_manager',now()-interval '1 day'),
 ('30000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000002','inventory_manager',now()-interval '1 day');
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source)
 SELECT tenant_id,id::text,'CHEVROLET','autospy','active',now()+interval '1 day','operator_pilot' FROM public.dealer_stores;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
INSERT INTO public.autospy_accountability_grants(tenant_id,store_id,member_id,user_id,member_accepted_at,member_role,action,enabled,granted_by,expires_at)
 SELECT tenant_id,'10000000-0000-4000-8000-000000000001',id,user_id,accepted_at,role,
 CASE WHEN role='general_manager' THEN 'approve' ELSE 'report_implementation' END,
 true,'40000000-0000-4000-8000-000000000001',now()+interval '1 day' FROM public.tenant_members;
CREATE FUNCTION pg_temp.assert_authority(p_expected boolean,p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_action text,p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF public.autospy_accountability_authorized_candidate(p_user,p_tenant,p_store,p_oem,p_action) IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'failed: %',p_label; END IF;
 RAISE NOTICE 'passed: %',p_label;
END $$;
DO $$
DECLARE t uuid:='a0000000-0000-4000-8000-000000000001'; other uuid:='b0000000-0000-4000-8000-000000000002';
 s uuid:='10000000-0000-4000-8000-000000000001'; sibling uuid:='10000000-0000-4000-8000-000000000002'; foreign_store uuid:='20000000-0000-4000-8000-000000000001';
 gm uuid:='40000000-0000-4000-8000-000000000001'; emp uuid:='40000000-0000-4000-8000-000000000002';
BEGIN
 PERFORM pg_temp.assert_authority(true,gm,t,s,'CHEVROLET','approve','explicit manager grant');
 PERFORM pg_temp.assert_authority(true,emp,t,s,'CHEVROLET','report_implementation','explicit implementer grant');
 PERFORM pg_temp.assert_authority(false,emp,t,s,'CHEVROLET','approve','implementation does not confer approval');
 PERFORM pg_temp.assert_authority(false,gm,t,sibling,'CHEVROLET','approve','sibling rooftop denied');
 PERFORM pg_temp.assert_authority(false,gm,other,foreign_store,'CHEVROLET','approve','other tenant denied');
 PERFORM pg_temp.assert_authority(false,gm,t,foreign_store,'CHEVROLET','approve','foreign store under own tenant denied');
 PERFORM pg_temp.assert_authority(false,gm,t,s,'FORD','approve','wrong OEM denied');
 PERFORM pg_temp.assert_authority(false,gm,t,s,'CHEVROLET','assign','action-specific grant');
 PERFORM pg_temp.assert_authority(false,gm,t,s,'CHEVROLET','verify','employee verification impossible');
 PERFORM pg_temp.assert_authority(false,NULL,t,s,'CHEVROLET','approve','null identity denied');
 PERFORM pg_temp.assert_authority(false,gm,t,s,'CHEVROLET',NULL,'null action denied');
 UPDATE public.autospy_accountability_grants SET action='approve' WHERE user_id=emp;
 PERFORM pg_temp.assert_authority(false,emp,t,s,'CHEVROLET','approve','grant cannot override role ceiling');
 UPDATE public.autospy_accountability_grants SET action='report_implementation' WHERE user_id=emp;
 UPDATE public.tenant_members SET accepted_at=NULL WHERE user_id=gm;
 PERFORM pg_temp.assert_authority(false,gm,t,s,'CHEVROLET','approve','unaccepted member denied');
 UPDATE public.tenant_members SET accepted_at=now()-interval '1 day' WHERE user_id=gm;
 UPDATE public.tenant_members SET role='salesperson' WHERE user_id=gm;
 PERFORM pg_temp.assert_authority(false,gm,t,s,'CHEVROLET','approve','changed role invalidates old grant');
 UPDATE public.tenant_members SET role='general_manager' WHERE user_id=gm;
 INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES(gen_random_uuid(),t,gm,'general_manager',now());
 PERFORM pg_temp.assert_authority(false,gm,t,s,'CHEVROLET','approve','ambiguous duplicate membership denied');
 DELETE FROM public.tenant_members WHERE user_id=gm AND id<>'30000000-0000-4000-8000-000000000001';
 UPDATE public.autospy_accountability_grants SET enabled=false WHERE user_id=gm;
 PERFORM pg_temp.assert_authority(false,gm,t,s,'CHEVROLET','approve','disabled grant denied');
 UPDATE public.autospy_accountability_grants SET enabled=true WHERE user_id=gm;
 UPDATE public.autospy_accountability_grants SET granted_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE user_id=gm;
 PERFORM pg_temp.assert_authority(false,gm,t,s,'CHEVROLET','approve','expired grant denied');
 UPDATE public.autospy_accountability_grants SET granted_at=now(),expires_at=now()+interval '1 day' WHERE user_id=gm;
 UPDATE public.dealer_stores SET status='inactive' WHERE id=s;
 PERFORM pg_temp.assert_authority(false,gm,t,s,'CHEVROLET','approve','inactive rooftop denied');
 UPDATE public.dealer_stores SET status='active' WHERE id=s;
 UPDATE public.autospy_entitlements SET status='past_due' WHERE tenant_id=t AND rooftop_id=s::text;
 PERFORM pg_temp.assert_authority(false,gm,t,s,'CHEVROLET','approve','past due entitlement denied');
 UPDATE public.autospy_entitlements SET status='active' WHERE tenant_id=t AND rooftop_id=s::text;
 INSERT INTO public.autospy_release_controls(scope,enabled) VALUES('tenant:'||t::text,false);
 PERFORM pg_temp.assert_authority(false,gm,t,s,'CHEVROLET','approve','tenant release disabled');
 DELETE FROM public.autospy_release_controls WHERE scope='tenant:'||t::text;
 UPDATE public.autospy_release_controls SET enabled=false WHERE scope='global';
 PERFORM pg_temp.assert_authority(false,gm,t,s,'CHEVROLET','approve','global release disabled');
 UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
 PERFORM pg_temp.assert_authority(true,gm,t,s,'CHEVROLET','approve','restored legitimate grant');
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,'public.autospy_accountability_authorized_candidate(uuid,uuid,uuid,text,text)','EXECUTE') OR has_table_privilege(r,'public.autospy_accountability_grants','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) THEN RAISE EXCEPTION 'candidate privilege leak'; END IF;
 RAISE NOTICE 'passed: no application role can invoke or mutate proposed authority';
END $$;
ROLLBACK;
