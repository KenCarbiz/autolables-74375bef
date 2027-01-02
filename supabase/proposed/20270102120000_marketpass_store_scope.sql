-- PROPOSED, never applied to a hosted database. Store scope for the MarketPASS dealership functions: which rooftops a
-- dealership account may read and save, so that a sister store is no longer open to every manager of the tenant.
-- It adds one record (who is assigned where, by Super Admin), narrows three existing functions to it
-- (mp_dealer_admin_member_candidate, mp_dealer_studio_access, mp_dealer_current_season) and nothing else.
-- Applying this file assigns nobody to a store, so until Super Admin does, only a tenant owner keeps dealership access;
-- every other dealership account is refused.
-- Independent of the native delivery migrations: either may be applied or rolled back without the other.
-- The hosted read role is not named here, because Lovable's migration tool refuses a file that names it. Its rights on
-- these objects are removed by the owner-run file 20270102120000_marketpass_store_scope.sandbox.sql.
-- Replay-safe. Refused where a function it replaces is neither the version it was written against nor its own.

DO $$
DECLARE bad text;
BEGIN
 IF to_regclass('public.tenant_members') IS NULL OR to_regclass('public.dealer_groups') IS NULL OR to_regclass('public.dealer_stores') IS NULL
  OR to_regprocedure('public.has_role(uuid,public.app_role)') IS NULL OR to_regprocedure('public.mp_admin_require_super()') IS NULL
  OR to_regprocedure('public.mp_admin_check_reason(text)') IS NULL THEN
  RAISE EXCEPTION 'requires the MarketPASS chain through 20261211105600' USING ERRCODE='55000';
 END IF;
 -- A later change to one of the three would be silently undone by replacing it. Compared without white space.
 SELECT string_agg(e.f,', ') INTO bad FROM (VALUES
  ('mp_dealer_admin_member_candidate(uuid,uuid,uuid)',ARRAY['11aca230f26b2ea357e3a233db189b60','4abba2c589f91d092b57ba831d787f83']),
  ('mp_dealer_studio_access(uuid)',ARRAY['58ed7d0b81a7538c88860c7b11c09167','7dacb3ef25f6ef34ab059c60e643f42f']),
  ('mp_dealer_current_season(uuid,uuid)',ARRAY['c8435faad93b7d1372dfeec0433c3b2c','a4396f7a3f4f3528f136bd9bef758119'])) e(f,known)
 WHERE NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('public.'||e.f) AND md5(regexp_replace(p.prosrc,'\s+','','g'))=ANY(e.known));
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'requires the MarketPASS chain through 20261211105600; missing or changed since: %',bad USING ERRCODE='55000'; END IF;
END $$;

-- tenant_members says what a person may do; it does not say where. A 'group' assignment covers every rooftop of the
-- tenant's group, a 'store' assignment exactly one. A tenant owner is group-wide without a row.
CREATE TABLE IF NOT EXISTS public.mp_admin_scope_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
 user_id uuid NOT NULL,
 scope text NOT NULL CHECK (scope IN ('group','store')),
 store_id uuid REFERENCES public.dealer_stores(id) ON DELETE RESTRICT,
 granted_by uuid NOT NULL,
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 256),
 granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_by uuid, revoked_at timestamptz, revoked_reason text,
 CHECK ((scope='store')=(store_id IS NOT NULL)),
 CHECK ((revoked_by IS NULL)=(revoked_at IS NULL) AND (revoked_by IS NULL)=(revoked_reason IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_admin_scope_assignments_one_live ON public.mp_admin_scope_assignments
 (tenant_id,user_id,coalesce(store_id,'00000000-0000-0000-0000-000000000000'::uuid)) WHERE revoked_at IS NULL;

-- 'group' | 'store' | NULL, from membership and assignments only. p_store NULL asks about the group.
CREATE OR REPLACE FUNCTION public.mp_admin_member_scope(p_user uuid,p_tenant uuid,p_store uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE
   WHEN lower(btrim(m.role))='owner' OR EXISTS(SELECT 1 FROM public.mp_admin_scope_assignments a
     WHERE a.tenant_id=p_tenant AND a.user_id=p_user AND a.scope='group' AND a.revoked_at IS NULL) THEN 'group'
   WHEN EXISTS(SELECT 1 FROM public.mp_admin_scope_assignments a JOIN public.dealer_stores d ON d.id=a.store_id AND d.tenant_id=a.tenant_id
     WHERE a.tenant_id=p_tenant AND a.user_id=p_user AND a.store_id=p_store AND a.scope='store' AND a.revoked_at IS NULL) THEN 'store' END
 FROM public.tenant_members m
 WHERE m.tenant_id=p_tenant AND m.user_id=p_user AND m.accepted_at IS NOT NULL
  AND (p_store IS NULL OR EXISTS(SELECT 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=p_tenant))
  AND (SELECT count(*) FROM public.tenant_members x WHERE x.tenant_id=p_tenant AND x.user_id=p_user)=1 $$;

-- The one membership rule every dealership read and write already goes through, now narrowed to the account's stores.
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
 AND public.mp_admin_member_scope(p_user,p_tenant,p_store) IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION public.mp_dealer_studio_access(p_store uuid,OUT tenant_id uuid,OUT access text,OUT role text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid());
BEGIN
 SELECT d.tenant_id INTO tenant_id FROM public.dealer_stores d WHERE d.id=p_store;
 IF v_actor IS NULL OR tenant_id IS NULL THEN tenant_id:=NULL; RETURN; END IF;
 SELECT a.role INTO role FROM public.mp_dealer_admin_member_candidate(v_actor,tenant_id,p_store) a;
 IF role IS NOT NULL THEN access:='edit'; RETURN; END IF;
 IF public.mp_admin_member_scope(v_actor,tenant_id,p_store) IS NOT NULL THEN
  SELECT lower(btrim(m.role)) INTO role FROM public.tenant_members m WHERE m.tenant_id=mp_dealer_studio_access.tenant_id AND m.user_id=v_actor;
  access:='read'; RETURN;
 END IF;
 IF public.has_role(v_actor,'admin'::public.app_role) IS TRUE THEN access:='read'; role:='super_admin'; RETURN; END IF;
 tenant_id:=NULL; role:=NULL;
END $$;

CREATE OR REPLACE FUNCTION public.mp_dealer_current_season(p_tenant uuid,p_store uuid)
RETURNS TABLE(tenant_id uuid,store_id uuid,verified boolean,region text,timezone text,local_date date,season text,
 next_season text,next_season_starts date,climate_revision text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid()); c public.mp_rooftop_climate%ROWTYPE; v_have boolean; v_local date; v_next date; v_season text;
BEGIN
 IF v_actor IS NULL OR p_tenant IS NULL OR p_store IS NULL THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 IF public.has_role(v_actor,'admin'::public.app_role) IS DISTINCT FROM true AND public.mp_admin_member_scope(v_actor,p_tenant,p_store) IS NULL THEN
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

CREATE OR REPLACE FUNCTION public.mp_admin_assign_scope(p_tenant uuid,p_user uuid,p_scope text,p_store uuid,p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason); v uuid;
BEGIN
 IF p_tenant IS NULL OR p_user IS NULL OR p_scope IS NULL OR p_scope NOT IN ('group','store') OR (p_scope='store')<>(p_store IS NOT NULL) THEN
  RAISE EXCEPTION 'invalid request' USING ERRCODE='22023';
 END IF;
 IF (SELECT count(*) FROM public.tenant_members m WHERE m.tenant_id=p_tenant AND m.user_id=p_user AND m.accepted_at IS NOT NULL)<>1 THEN
  RAISE EXCEPTION 'the account is not an accepted member of this dealership' USING ERRCODE='22023';
 END IF;
 IF p_store IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=p_tenant) THEN
  RAISE EXCEPTION 'invalid rooftop scope' USING ERRCODE='22023';
 END IF;
 SELECT a.id INTO v FROM public.mp_admin_scope_assignments a WHERE a.tenant_id=p_tenant AND a.user_id=p_user AND a.store_id IS NOT DISTINCT FROM p_store AND a.revoked_at IS NULL;
 IF FOUND THEN RETURN v; END IF;
 INSERT INTO public.mp_admin_scope_assignments(tenant_id,user_id,scope,store_id,granted_by,reason) VALUES(p_tenant,p_user,p_scope,p_store,v_actor,v_reason) RETURNING id INTO v;
 RETURN v;
END $$;
CREATE OR REPLACE FUNCTION public.mp_admin_revoke_scope(p_assignment uuid,p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
BEGIN
 UPDATE public.mp_admin_scope_assignments SET revoked_by=v_actor,revoked_at=clock_timestamp(),revoked_reason=v_reason WHERE id=p_assignment AND revoked_at IS NULL;
 RETURN FOUND;
END $$;
-- Assignments and the accounts that can be assigned. Only what the database holds: no names or addresses are stored here.
CREATE OR REPLACE FUNCTION public.mp_admin_scope_assignments_read() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super();
BEGIN
 RETURN jsonb_build_object(
  'assignments',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'tenantId',a.tenant_id,'userId',a.user_id,'scope',a.scope,'storeId',a.store_id,
    'grantedBy',a.granted_by,'grantedAt',a.granted_at,'reason',a.reason,'revokedBy',a.revoked_by,'revokedAt',a.revoked_at,'revokedReason',a.revoked_reason) ORDER BY a.granted_at DESC,a.id)
    FROM public.mp_admin_scope_assignments a),'[]'::jsonb),
  'members',coalesce((SELECT jsonb_agg(jsonb_build_object('tenantId',m.tenant_id,'userId',m.user_id,'role',lower(btrim(m.role)),'groupWide',lower(btrim(m.role))='owner') ORDER BY m.tenant_id,m.user_id)
    FROM public.tenant_members m WHERE m.accepted_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.dealer_stores d WHERE d.tenant_id=m.tenant_id)),'[]'::jsonb));
END $$;
-- The rooftops the caller may see, and where the caller may save.
CREATE OR REPLACE FUNCTION public.mp_media_scope() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid()); v_super boolean;
BEGIN
 IF v_actor IS NULL THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 v_super:=public.has_role(v_actor,'admin'::public.app_role) IS TRUE;
 RETURN jsonb_build_object('superAdmin',v_super,'groups',coalesce((SELECT jsonb_agg(g ORDER BY g->>'name',g->>'tenantId') FROM (
  SELECT jsonb_build_object('tenantId',dg.tenant_id,'groupId',dg.id,'name',dg.name,
    'canRead',v_super OR public.mp_admin_member_scope(v_actor,dg.tenant_id,NULL) IS NOT DISTINCT FROM 'group',
    'canEdit',v_super OR coalesce(public.mp_admin_member_scope(v_actor,dg.tenant_id,NULL)='group' AND EXISTS(SELECT 1 FROM public.tenant_members m
      WHERE m.tenant_id=dg.tenant_id AND m.user_id=v_actor AND lower(btrim(m.role))=ANY(ARRAY['owner','admin','general_manager','gsm','manager'])),false),
    'stores',s.stores) AS g
  FROM public.dealer_groups dg
  CROSS JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('storeId',d.id,'name',d.display_name,'status',d.status,'subscriptionStatus',d.subscription_status,
      'canEdit',v_super OR EXISTS(SELECT 1 FROM public.mp_dealer_admin_member_candidate(v_actor,d.tenant_id,d.id))) ORDER BY d.display_name,d.id) AS stores
    FROM public.dealer_stores d WHERE d.group_id=dg.id AND d.tenant_id=dg.tenant_id AND (v_super OR public.mp_admin_member_scope(v_actor,d.tenant_id,d.id) IS NOT NULL)) s
  WHERE s.stores IS NOT NULL) q),'[]'::jsonb));
END $$;

-- The record is append-only; an assignment can be revoked once. Explicit grants.
CREATE OR REPLACE FUNCTION public.mp_admin_system_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='UPDATE' AND TG_TABLE_NAME='mp_admin_scope_assignments' THEN
  IF to_jsonb(OLD)->>'revoked_at' IS NULL AND to_jsonb(NEW)->>'revoked_at' IS NOT NULL
   AND to_jsonb(OLD)-'revoked_by'-'revoked_at'-'revoked_reason'=to_jsonb(NEW)-'revoked_by'-'revoked_at'-'revoked_reason' THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION '% is append-only',TG_TABLE_NAME USING ERRCODE='42501';
END $$;
DROP TRIGGER IF EXISTS mp_admin_system_guard ON public.mp_admin_scope_assignments;
CREATE TRIGGER mp_admin_system_guard BEFORE UPDATE OR DELETE ON public.mp_admin_scope_assignments FOR EACH ROW EXECUTE FUNCTION public.mp_admin_system_guard();
DROP TRIGGER IF EXISTS mp_admin_system_no_truncate ON public.mp_admin_scope_assignments;
CREATE TRIGGER mp_admin_system_no_truncate BEFORE TRUNCATE ON public.mp_admin_scope_assignments FOR EACH STATEMENT EXECUTE FUNCTION public.mp_admin_system_guard();

DO $$
DECLARE f text; r text;
 internal text[]:=ARRAY['mp_admin_member_scope(uuid,uuid,uuid)','mp_admin_system_guard()','mp_dealer_admin_member_candidate(uuid,uuid,uuid)','mp_dealer_studio_access(uuid)'];
 people text[]:=ARRAY['mp_admin_assign_scope(uuid,uuid,text,uuid,text)','mp_admin_revoke_scope(uuid,text)','mp_admin_scope_assignments_read()','mp_media_scope()'];
BEGIN
 ALTER TABLE public.mp_admin_scope_assignments ENABLE ROW LEVEL SECURITY;
 REVOKE ALL ON public.mp_admin_scope_assignments FROM PUBLIC;
 FOREACH f IN ARRAY internal||people LOOP EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC',f); END LOOP;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  CONTINUE WHEN NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r);
  EXECUTE format('REVOKE ALL ON public.mp_admin_scope_assignments FROM %I',r);
  FOREACH f IN ARRAY internal||people LOOP EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I',f,r); END LOOP;
 END LOOP;
 -- Each checks its caller itself.
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
  FOREACH f IN ARRAY people LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated',f); END LOOP;
 END IF;
END $$;

NOTIFY pgrst, 'reload schema';
