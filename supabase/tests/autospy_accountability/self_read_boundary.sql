-- Disposable PostgreSQL proof only. Never run against a hosted database.
-- All role, policy, grant and fixture changes roll back.
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'autospy_identity_scratch' OR NOT EXISTS
 (SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper)
 THEN RAISE EXCEPTION 'disposable superuser scratch database required'; END IF;
END $$;
CREATE ROLE autospy_assignment_reader NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE, CREATE ON SCHEMA public TO autospy_assignment_reader;
GRANT SELECT ON public.autospy_accountability_grants,public.tenant_members,public.dealer_stores,
 public.autospy_entitlements,public.autospy_release_controls,
 public.autospy_pricing_assignment_candidate,public.autospy_pricing_event_candidate TO autospy_assignment_reader;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['autospy_accountability_grants','tenant_members','dealer_stores',
 'autospy_entitlements','autospy_release_controls','autospy_pricing_assignment_candidate','autospy_pricing_event_candidate']
 LOOP
 EXECUTE format('CREATE POLICY autospy_assignment_reader_select ON public.%I FOR SELECT TO autospy_assignment_reader USING (true)',t);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.autospy_management_auth_uid_candidate(),
 public.autospy_accountability_authorized_candidate(uuid,uuid,uuid,text,text),
 public.autospy_assignment_read_candidate(uuid,uuid,uuid,text,uuid) TO autospy_assignment_reader;
ALTER FUNCTION public.autospy_assignment_self_read_candidate(uuid,uuid,text,uuid) SECURITY DEFINER;
ALTER FUNCTION public.autospy_assignment_self_read_candidate(uuid,uuid,text,uuid) OWNER TO autospy_assignment_reader;
REVOKE CREATE ON SCHEMA public FROM autospy_assignment_reader;
REVOKE ALL ON FUNCTION public.autospy_assignment_self_read_candidate(uuid,uuid,text,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.autospy_assignment_self_read_candidate(uuid,uuid,text,uuid) TO authenticated;
-- Fixed synthetic identities in two tenants; no provider or production data.
INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','active'),
 ('20000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002','active');
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source)
 SELECT tenant_id,id::text,'CHEVROLET','autospy','active',now()+interval '1 day','operator_pilot' FROM public.dealer_stores;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES
 ('30000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','general_manager',now()-interval '1 day'),
 ('30000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000002','general_manager',now()-interval '1 day');
INSERT INTO public.autospy_accountability_grants(tenant_id,store_id,member_id,user_id,member_accepted_at,member_role,action,enabled,granted_by,expires_at)
 SELECT m.tenant_id,s.id,m.id,m.user_id,m.accepted_at,m.role,'read_management',true,m.user_id,now()+interval '1 day'
 FROM public.tenant_members m JOIN public.dealer_stores s ON s.tenant_id=m.tenant_id;
INSERT INTO public.autospy_pricing_assignment_candidate(id,tenant_id,store_id,listing_id,vin,oem,original_cents,submitted_cents,status,revision,submitted_by,submitted_at)
 VALUES('50000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',gen_random_uuid(),'1GCUYDED0PZ123456','CHEVROLET',4999500,4944900,'submitted',1,'40000000-0000-4000-8000-000000000001',now()-interval '1 hour');
DO $$ BEGIN
 IF has_schema_privilege('autospy_assignment_reader','public','CREATE')
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname='autospy_assignment_reader' AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole))
 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=(SELECT oid FROM pg_roles WHERE rolname='autospy_assignment_reader'))
 OR has_function_privilege('anon','public.autospy_assignment_self_read_candidate(uuid,uuid,text,uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.autospy_assignment_self_read_candidate(uuid,uuid,text,uuid)','EXECUTE')
 OR has_function_privilege('authenticated','public.autospy_assignment_read_candidate(uuid,uuid,uuid,text,uuid)','EXECUTE')
 OR has_function_privilege('authenticated','public.autospy_management_auth_uid_candidate()','EXECUTE')
 OR has_table_privilege('authenticated','public.autospy_pricing_assignment_candidate','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 OR has_table_privilege('autospy_assignment_reader','public.autospy_pricing_assignment_candidate','INSERT,UPDATE,DELETE,TRUNCATE')
 OR has_table_privilege('autospy_assignment_reader','public.autospy_pricing_event_candidate','INSERT,UPDATE,DELETE,TRUNCATE')
 THEN RAISE EXCEPTION 'assignment boundary privilege leak'; END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"40000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
DO $$ BEGIN
 IF public.autospy_assignment_self_read_candidate('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','CHEVROLET','50000000-0000-4000-8000-000000000001')->>'id'
 IS DISTINCT FROM '50000000-0000-4000-8000-000000000001' THEN RAISE EXCEPTION 'authorized subject cannot read'; END IF;
 IF public.autospy_assignment_self_read_candidate('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','INFINITI','50000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'wrong OEM disclosed'; END IF;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"40000000-0000-4000-8000-000000000002","role":"authenticated","user_id":"40000000-0000-4000-8000-000000000001"}',true);
DO $$ BEGIN
 IF public.autospy_assignment_self_read_candidate('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','CHEVROLET','50000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'foreign subject disclosed'; END IF;
END $$;
SELECT set_config('request.jwt.claims','{}',true);
DO $$ BEGIN
 IF public.autospy_assignment_self_read_candidate('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','CHEVROLET','50000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'missing subject disclosed'; END IF;
END $$;
RESET ROLE;
UPDATE public.autospy_accountability_grants SET enabled=false WHERE user_id='40000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"40000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
DO $$ BEGIN
 IF public.autospy_assignment_self_read_candidate('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','CHEVROLET','50000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'revoked subject disclosed'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='autospy_assignment_reader')
 OR has_function_privilege('authenticated','public.autospy_assignment_self_read_candidate(uuid,uuid,text,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'scratch boundary rollback incomplete'; END IF;
END $$;
