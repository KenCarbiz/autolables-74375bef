-- PROPOSED rollback of 20270102120000_marketpass_store_scope.sql. The database owner runs it in the SQL editor: it
-- drops a table, which Lovable's migration tool refuses. It gives back the three earlier functions exactly, which also
-- gives back what they allowed: any manager of a tenant can again act on every store in it.
-- Refused once an assignment has been recorded, revoked or not: who was given which store must not be lost.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.mp_media_settings_history') IS NOT NULL THEN
  RAISE EXCEPTION 'rollback refused: the administration system is applied on top of store scope' USING ERRCODE='55000';
 END IF;
 IF to_regclass('public.mp_admin_scope_assignments') IS NOT NULL THEN
  IF EXISTS(SELECT 1 FROM public.mp_admin_scope_assignments) THEN
   RAISE EXCEPTION 'store scope records exist in mp_admin_scope_assignments; rollback refused' USING ERRCODE='55000';
  END IF;
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mp_dealer_admin_member_candidate(p_user uuid,p_tenant uuid,p_store uuid)
RETURNS TABLE(role text,member_revision text,store_active boolean,store_subscribed boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT lower(trim(tm.role)),
  encode(sha256(convert_to(concat_ws('|','mp-dealer-member-v1',tm.tenant_id::text,tm.user_id::text,lower(trim(tm.role)),tm.accepted_at::text,d.id::text),'UTF8')),'hex'),
  d.status='active',d.subscription_status='subscribed'
 FROM public.tenant_members tm
 JOIN public.dealer_stores d ON d.id=p_store AND d.tenant_id=tm.tenant_id
 WHERE p_user IS NOT NULL AND p_tenant IS NOT NULL AND p_store IS NOT NULL
 AND tm.user_id=p_user AND tm.tenant_id=p_tenant AND tm.accepted_at IS NOT NULL
 AND lower(trim(tm.role))=ANY(ARRAY['owner','admin','general_manager','gsm','manager'])
 AND (SELECT count(*) FROM public.tenant_members x WHERE x.user_id=p_user AND x.tenant_id=p_tenant)=1
$$;

CREATE OR REPLACE FUNCTION public.mp_dealer_studio_access(p_store uuid,OUT tenant_id uuid,OUT access text,OUT role text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid());
BEGIN
 SELECT d.tenant_id INTO tenant_id FROM public.dealer_stores d WHERE d.id=p_store;
 IF v_actor IS NULL OR tenant_id IS NULL THEN tenant_id:=NULL; RETURN; END IF;
 SELECT a.role INTO role FROM public.mp_dealer_admin_member_candidate(v_actor,tenant_id,p_store) a;
 IF role IS NOT NULL THEN access:='edit'; RETURN; END IF;
 SELECT lower(btrim(m.role)) INTO role FROM public.tenant_members m WHERE m.tenant_id=mp_dealer_studio_access.tenant_id AND m.user_id=v_actor AND m.accepted_at IS NOT NULL
  AND (SELECT count(*) FROM public.tenant_members x WHERE x.tenant_id=mp_dealer_studio_access.tenant_id AND x.user_id=v_actor)=1;
 IF FOUND THEN access:='read'; RETURN; END IF;
 IF public.has_role(v_actor,'admin'::public.app_role) IS TRUE THEN access:='read'; role:='super_admin'; RETURN; END IF;
 tenant_id:=NULL;
END $$;

CREATE OR REPLACE FUNCTION public.mp_dealer_current_season(p_tenant uuid,p_store uuid)
RETURNS TABLE(tenant_id uuid,store_id uuid,verified boolean,region text,timezone text,local_date date,season text,
 next_season text,next_season_starts date,climate_revision text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid()); c public.mp_rooftop_climate%ROWTYPE; v_have boolean; v_local date; v_next date; v_season text;
BEGIN
 IF v_actor IS NULL OR p_tenant IS NULL OR p_store IS NULL THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 IF public.has_role(v_actor,'admin'::public.app_role) IS DISTINCT FROM true
  AND NOT EXISTS(SELECT 1 FROM public.tenant_members m WHERE m.tenant_id=p_tenant AND m.user_id=v_actor) THEN
  RAISE EXCEPTION 'not authorized' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=p_tenant) THEN RETURN; END IF;
 SELECT * INTO c FROM public.mp_rooftop_climate x WHERE x.store_id=p_store AND x.tenant_id=p_tenant;
 v_have:=FOUND;
 v_season:=CASE WHEN v_have THEN public.mp_climate_season(c.region,c.timezone,statement_timestamp()) ELSE 'neutral' END;
 IF v_have THEN
  BEGIN v_local:=(statement_timestamp() AT TIME ZONE c.timezone)::date; EXCEPTION WHEN others THEN v_local:=NULL; END;
 END IF;
 IF v_local IS NOT NULL THEN
  v_next:=(date_trunc('month',v_local)+make_interval(months=>3-(extract(month FROM v_local)::integer%3)))::date;
 END IF;
 RETURN QUERY SELECT p_tenant,p_store,v_have,CASE WHEN v_have THEN c.region END,CASE WHEN v_have THEN c.timezone END,v_local,v_season,
  CASE WHEN v_have AND v_next IS NOT NULL THEN public.mp_climate_season(c.region,c.timezone,(v_next::timestamp+interval '12 hours') AT TIME ZONE c.timezone) END,
  v_next,public.mp_rooftop_climate_revision(p_tenant,p_store,statement_timestamp());
END $$;

DROP FUNCTION IF EXISTS public.mp_admin_assign_scope(uuid,uuid,text,uuid,text);
DROP FUNCTION IF EXISTS public.mp_admin_revoke_scope(uuid,text);
DROP FUNCTION IF EXISTS public.mp_admin_scope_assignments_read();
DROP FUNCTION IF EXISTS public.mp_media_scope();
DROP FUNCTION IF EXISTS public.mp_admin_member_scope(uuid,uuid,uuid);
DROP TABLE IF EXISTS public.mp_admin_scope_assignments;
DROP FUNCTION IF EXISTS public.mp_admin_system_guard();
COMMIT;
NOTIFY pgrst, 'reload schema';
