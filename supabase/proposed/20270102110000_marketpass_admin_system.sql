-- PROPOSED, never applied to a hosted database. The administrative system over the MarketPASS records:
--   1. store scope: which rooftops a dealership account may read and save (sister stores are isolated);
--   2. settings inheritance: rooftop override, else dealer-group setting, else platform default, always clamped by
--      the platform's restrictions and the rooftop's grants, in every read that resolves a setting;
--   3. used and CPO stay on actual VIN photography: a representative choice never resolves;
--   4. a revoked photograph or digest stops resolving everywhere and is never approved again;
--   5. a calibration verifier is never the person who recorded the thing verified;
--   6. the Super Admin, dealership and reviewer reads behind the administration screens. A figure nothing records is
--      NULL, never zero.
-- Resolving a setting grants nothing: nothing here approves artwork, opens delivery or starts generation. Channels are
-- never inherited. Applying this file assigns nobody to a store, so until Super Admin does, only a tenant owner keeps
-- dealership access; every other dealership account is refused.
-- Requires 20270101120000; applying without it is refused. Replay-safe.
BEGIN;

DO $$ BEGIN
 IF to_regprocedure('public.mp_native_delivery_layout_policy(uuid,uuid,text)') IS NULL OR to_regclass('public.mp_dealer_studio_settings') IS NULL
  OR to_regprocedure('public.mp_dealer_current_season(uuid,uuid)') IS NULL OR to_regprocedure('public.mp_effective_dealer_media_preferences(uuid,uuid)') IS NULL THEN
  RAISE EXCEPTION 'requires 20270101120000 and the MarketPASS chain beneath it' USING ERRCODE='55000';
 END IF;
END $$;

-- 1. Store scope ----------------------------------------------------------------------------------------------------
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

-- 2. Inheritance ----------------------------------------------------------------------------------------------------
-- NULL means "inherit". Channels are not here: a channel is the rooftop's own explicit choice inside its grants.
CREATE TABLE IF NOT EXISTS public.mp_group_media_settings (
 tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE RESTRICT,
 revision bigint NOT NULL CHECK (revision>=1),
 new_mode text CHECK (new_mode IN ('original','factory')),
 used_mode text CHECK (used_mode IN ('original','actual-enhanced')),
 cpo_mode text CHECK (cpo_mode IN ('original','actual-enhanced')),
 season_mode text CHECK (season_mode IN ('year-round','automatic')),
 new_eligible boolean, used_eligible boolean, cpo_eligible boolean,
 updated_by uuid, updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS public.mp_store_media_overrides (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
 store_id uuid NOT NULL REFERENCES public.dealer_stores(id) ON DELETE RESTRICT,
 revision bigint NOT NULL CHECK (revision>=1),
 new_mode text CHECK (new_mode IN ('original','factory')),
 used_mode text CHECK (used_mode IN ('original','actual-enhanced')),
 cpo_mode text CHECK (cpo_mode IN ('original','actual-enhanced')),
 season_mode text CHECK (season_mode IN ('year-round','automatic')),
 new_eligible boolean, used_eligible boolean, cpo_eligible boolean,
 updated_by uuid, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,store_id)
);
CREATE TABLE IF NOT EXISTS public.mp_media_settings_history (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 level text NOT NULL CHECK (level IN ('group','rooftop','rooftop-studio')),
 tenant_id uuid NOT NULL, store_id uuid,
 revision bigint NOT NULL,
 actor_id uuid, reason text NOT NULL,
 before_state jsonb, after_state jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK ((level='group')=(store_id IS NULL))
);

-- A save in the Dealer Image Studio is the rooftop's explicit choice of all four modes. A representative choice is
-- recorded as original photography; an "intelligent" one as the rooftop's own enhanced photographs.
CREATE OR REPLACE FUNCTION public.mp_store_override_mirror() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE o public.mp_store_media_overrides%ROWTYPE; n public.mp_store_media_overrides%ROWTYPE; have boolean; u text; c text;
BEGIN
 IF TG_OP='UPDATE' AND (NEW.new_mode,NEW.used_mode,NEW.cpo_mode,NEW.season_mode) IS NOT DISTINCT FROM (OLD.new_mode,OLD.used_mode,OLD.cpo_mode,OLD.season_mode)
  AND NEW.revision=OLD.revision THEN RETURN NULL; END IF;
 u:=CASE NEW.used_mode WHEN 'actual-enhanced' THEN 'actual-enhanced' WHEN 'intelligent' THEN 'actual-enhanced' ELSE 'original' END;
 c:=CASE NEW.cpo_mode WHEN 'actual-enhanced' THEN 'actual-enhanced' WHEN 'intelligent' THEN 'actual-enhanced' ELSE 'original' END;
 SELECT * INTO o FROM public.mp_store_media_overrides x WHERE x.tenant_id=NEW.tenant_id AND x.store_id=NEW.store_id FOR UPDATE;
 have:=FOUND;
 IF have AND (o.new_mode,o.used_mode,o.cpo_mode,o.season_mode) IS NOT DISTINCT FROM (NEW.new_mode,u,c,NEW.season_mode) THEN RETURN NULL; END IF;
 IF have THEN
  UPDATE public.mp_store_media_overrides SET revision=o.revision+1,new_mode=NEW.new_mode,used_mode=u,cpo_mode=c,season_mode=NEW.season_mode,
   updated_by=(SELECT auth.uid()),updated_at=clock_timestamp() WHERE tenant_id=NEW.tenant_id AND store_id=NEW.store_id RETURNING * INTO n;
 ELSE
  INSERT INTO public.mp_store_media_overrides(tenant_id,store_id,revision,new_mode,used_mode,cpo_mode,season_mode,updated_by)
   VALUES(NEW.tenant_id,NEW.store_id,1,NEW.new_mode,u,c,NEW.season_mode,(SELECT auth.uid())) RETURNING * INTO n;
 END IF;
 INSERT INTO public.mp_media_settings_history(level,tenant_id,store_id,revision,actor_id,reason,before_state,after_state)
  VALUES('rooftop-studio',n.tenant_id,n.store_id,n.revision,(SELECT auth.uid()),'saved in Dealer Image Studio',CASE WHEN have THEN to_jsonb(o) END,to_jsonb(n));
 RETURN NULL;
END $$;
-- Choices saved before this file keep their meaning as the rooftop's own, without a history row of their own.
INSERT INTO public.mp_store_media_overrides(tenant_id,store_id,revision,new_mode,used_mode,cpo_mode,season_mode)
 SELECT p.tenant_id,p.store_id,1,p.new_mode,CASE WHEN p.used_mode IN ('actual-enhanced','intelligent') THEN 'actual-enhanced' ELSE 'original' END,
  CASE WHEN p.cpo_mode IN ('actual-enhanced','intelligent') THEN 'actual-enhanced' ELSE 'original' END,p.season_mode
 FROM public.mp_dealer_media_preferences p WHERE p.revision>0 ON CONFLICT (tenant_id,store_id) DO NOTHING;
DROP TRIGGER IF EXISTS mp_store_override_mirror ON public.mp_dealer_media_preferences;
CREATE TRIGGER mp_store_override_mirror AFTER INSERT OR UPDATE ON public.mp_dealer_media_preferences
 FOR EACH ROW EXECUTE FUNCTION public.mp_store_override_mirror();

-- The chosen layer per setting, and the condition switches. Platform restrictions are applied here for eligibility.
CREATE OR REPLACE FUNCTION public.mp_media_resolved_settings(p_tenant uuid,p_store uuid)
RETURNS TABLE(new_mode text,new_source text,used_mode text,used_source text,cpo_mode text,cpo_source text,season_mode text,season_source text,
 new_eligible boolean,new_eligible_source text,used_eligible boolean,used_eligible_source text,cpo_eligible boolean,cpo_eligible_source text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(o.new_mode,g.new_mode,y.default_new_mode),CASE WHEN o.new_mode IS NOT NULL THEN 'rooftop' WHEN g.new_mode IS NOT NULL THEN 'group' ELSE 'platform' END,
  coalesce(o.used_mode,g.used_mode,y.default_used_mode),CASE WHEN o.used_mode IS NOT NULL THEN 'rooftop' WHEN g.used_mode IS NOT NULL THEN 'group' ELSE 'platform' END,
  coalesce(o.cpo_mode,g.cpo_mode,y.default_cpo_mode),CASE WHEN o.cpo_mode IS NOT NULL THEN 'rooftop' WHEN g.cpo_mode IS NOT NULL THEN 'group' ELSE 'platform' END,
  coalesce(o.season_mode,g.season_mode,y.default_season_mode),CASE WHEN o.season_mode IS NOT NULL THEN 'rooftop' WHEN g.season_mode IS NOT NULL THEN 'group' ELSE 'platform' END,
  y.condition_new AND coalesce(o.new_eligible,g.new_eligible,true),CASE WHEN NOT y.condition_new THEN 'platform' WHEN o.new_eligible IS NOT NULL THEN 'rooftop' WHEN g.new_eligible IS NOT NULL THEN 'group' ELSE 'platform' END,
  y.condition_used AND coalesce(o.used_eligible,g.used_eligible,true),CASE WHEN NOT y.condition_used THEN 'platform' WHEN o.used_eligible IS NOT NULL THEN 'rooftop' WHEN g.used_eligible IS NOT NULL THEN 'group' ELSE 'platform' END,
  y.condition_cpo AND coalesce(o.cpo_eligible,g.cpo_eligible,true),CASE WHEN NOT y.condition_cpo THEN 'platform' WHEN o.cpo_eligible IS NOT NULL THEN 'rooftop' WHEN g.cpo_eligible IS NOT NULL THEN 'group' ELSE 'platform' END
 FROM public.dealer_stores d
 JOIN public.mp_media_platform_policy y ON y.singleton
 LEFT JOIN public.mp_group_media_settings g ON g.tenant_id=d.tenant_id
 LEFT JOIN public.mp_store_media_overrides o ON o.tenant_id=d.tenant_id AND o.store_id=d.id
 WHERE d.id=p_store AND d.tenant_id=p_tenant $$;

-- What the resolved settings come to once the platform controls and the rooftop's grants are applied. Never
-- 'representative': a used or CPO vehicle is its own photograph or nothing.
CREATE OR REPLACE FUNCTION public.mp_media_clamped_settings(p_tenant uuid,p_store uuid)
RETURNS TABLE(new_mode text,used_mode text,cpo_mode text,season_mode text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN on_ AND s.new_mode='factory' AND s.new_eligible AND g.delivery THEN 'factory' ELSE 'original' END,
  CASE WHEN on_ AND s.used_mode IN ('actual-enhanced','intelligent') AND s.used_eligible AND r.used_enhancement THEN 'actual-enhanced' ELSE 'original' END,
  CASE WHEN on_ AND s.cpo_mode IN ('actual-enhanced','intelligent') AND s.cpo_eligible AND r.cpo AND r.used_enhancement THEN 'actual-enhanced' ELSE 'original' END,
  CASE WHEN on_ AND s.season_mode='automatic' AND g.preparation AND r.preparation AND r.geographic AND r.seasonal THEN 'automatic' ELSE 'year-round' END
 FROM public.mp_media_resolved_settings(p_tenant,p_store) s
 JOIN public.mp_media_platform_control g ON g.singleton
 LEFT JOIN public.mp_media_rooftop_control r ON r.tenant_id=p_tenant AND r.store_id=p_store
 CROSS JOIN LATERAL (SELECT coalesce(g.enabled AND r.enabled,false) AND EXISTS(SELECT 1 FROM public.dealer_stores d
   WHERE d.id=p_store AND d.tenant_id=p_tenant AND d.status='active' AND d.subscription_status='subscribed') AS on_) z $$;

-- The older effective read (20261210118100), now resolving through the layers. "resolved" still requires the rooftop's
-- own saved preference: an inherited setting has no channel and no fence, so no delivery path can act on it.
CREATE OR REPLACE FUNCTION public.mp_effective_dealer_media_preferences(p_tenant uuid, p_store uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE g public.mp_media_platform_control%ROWTYPE; r public.mp_media_rooftop_control%ROWTYPE;
  f public.mp_dealer_media_preferences%ROWTYPE; y public.mp_media_platform_policy%ROWTYPE; sub boolean; stale boolean;
  s record; e record; ch text[];
BEGIN
  IF p_tenant IS NULL OR p_store IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton;
  SELECT * INTO y FROM public.mp_media_platform_policy WHERE singleton;
  SELECT * INTO r FROM public.mp_media_rooftop_control WHERE tenant_id = p_tenant AND store_id = p_store;
  SELECT * INTO f FROM public.mp_dealer_media_preferences WHERE tenant_id = p_tenant AND store_id = p_store;
  sub := EXISTS (SELECT 1 FROM public.dealer_stores d WHERE d.id = p_store AND d.tenant_id = p_tenant AND d.status = 'active' AND d.subscription_status = 'subscribed');
  IF r.tenant_id IS NULL OR g.singleton IS NOT TRUE OR sub IS NOT TRUE OR g.enabled IS NOT TRUE OR r.enabled IS NOT TRUE THEN
    RETURN jsonb_build_object('newMode','original','usedMode','original','cpoMode','original','seasonMode','year-round','channels','[]'::jsonb,
      'stale', f.tenant_id IS NOT NULL, 'fenceCurrent', false,
      'reason', CASE WHEN f.tenant_id IS NULL THEN 'no-preference' WHEN r.tenant_id IS NULL THEN 'no-rooftop-control'
                     WHEN sub IS NOT TRUE THEN 'not-subscribed' ELSE 'disabled' END);
  END IF;
  SELECT * INTO s FROM public.mp_media_resolved_settings(p_tenant,p_store);
  SELECT * INTO e FROM public.mp_media_clamped_settings(p_tenant,p_store);
  IF f.tenant_id IS NULL THEN
    RETURN jsonb_build_object('newMode', e.new_mode, 'usedMode', e.used_mode, 'cpoMode', e.cpo_mode, 'seasonMode', e.season_mode, 'channels', '[]'::jsonb,
      'stale', false, 'fenceCurrent', false, 'reason', 'inherited', 'platformRevision', g.revision::text, 'rooftopRevision', r.revision::text);
  END IF;
  stale := f.platform_revision <> g.revision OR f.rooftop_revision <> r.revision;
  SELECT coalesce(array_agg(c ORDER BY c), ARRAY[]::text[]) INTO ch FROM unnest(f.channels) c
   WHERE g.delivery AND c = ANY(y.authorized_channels) AND CASE c WHEN 'marketpass' THEN r.marketpass WHEN 'customer-room' THEN r.customer_room
     WHEN 'website-vdp' THEN r.website_inventory WHEN 'website-srp' THEN r.website_inventory WHEN 'inventory-feed' THEN r.inventory_feed
     WHEN 'my-domain-inventory' THEN r.my_domain_inventory ELSE r.marketing END;
  RETURN jsonb_build_object('newMode', e.new_mode, 'usedMode', e.used_mode, 'cpoMode', e.cpo_mode, 'seasonMode', e.season_mode, 'channels', to_jsonb(ch),
    'stale', stale OR e.new_mode <> s.new_mode OR e.used_mode <> s.used_mode OR e.cpo_mode <> s.cpo_mode OR e.season_mode <> s.season_mode
      OR ch <> (SELECT coalesce(array_agg(c ORDER BY c), ARRAY[]::text[]) FROM unnest(f.channels) c),
    'fenceCurrent', NOT stale, 'reason', 'resolved',
    'preferenceRevision', f.revision::text, 'platformRevision', g.revision::text, 'rooftopRevision', r.revision::text);
END $$;

-- The older delivery lane's control read (20261210117000), through the same resolution. Representative artwork is never
-- allowed, whatever was saved or granted. Left without a pinned search_path so it stays inlinable (20261210119200).
CREATE OR REPLACE FUNCTION public.mp_media_control_context_candidate(
 p_tenant uuid,p_store uuid,p_stay uuid,p_channel text
) RETURNS TABLE(settings_revision text,condition text,allow_factory boolean,
 allow_actual boolean,allow_representative boolean,allow_prepare boolean,
 allow_paid_policy boolean,allow_seasonal boolean,allow_delivery boolean)
LANGUAGE sql STABLE SECURITY INVOKER AS $$
 SELECT 'mpc1:'||g.revision::text||':'||r.revision::text||':'||p.revision::text,
 i.condition,
 i.condition='new' AND e.new_mode='factory' AND e.new_eligible,
 ((i.condition='used' AND e.used_eligible AND e.used_mode IN ('actual-enhanced','intelligent'))
   OR (i.condition='cpo' AND r.cpo AND e.cpo_eligible AND e.cpo_mode IN ('actual-enhanced','intelligent'))) AND r.used_enhancement,
 false,
 g.preparation AND r.preparation,
 g.preparation AND r.preparation AND g.paid_generation AND r.paid_generation,
 g.preparation AND r.preparation AND r.geographic AND r.seasonal AND e.season_mode='automatic',
 g.delivery AND CASE i.condition WHEN 'new' THEN e.new_eligible WHEN 'used' THEN e.used_eligible WHEN 'cpo' THEN e.cpo_eligible ELSE false END
 FROM public.mp_inventory_stays s
 JOIN public.store_inventory i ON i.id=s.inventory_id AND i.store_id=s.store_id AND i.vin=s.vin
 JOIN public.dealer_stores d ON d.id=i.store_id AND d.tenant_id=s.tenant_id AND d.group_id=i.group_id
 JOIN public.vehicle_instances vi ON vi.id=s.instance_id AND vi.tenant_id=s.tenant_id AND vi.vin=s.vin
 JOIN public.mp_snapshot_state q ON q.stay_id=s.id AND q.tenant_id=s.tenant_id AND q.store_id=s.store_id AND q.vin=s.vin
 JOIN public.mp_media_platform_control g ON g.singleton
 JOIN public.mp_media_rooftop_control r ON r.tenant_id=s.tenant_id AND r.store_id=s.store_id
 JOIN public.mp_dealer_media_preferences p ON p.tenant_id=r.tenant_id AND p.store_id=r.store_id
 CROSS JOIN LATERAL public.mp_media_resolved_settings(s.tenant_id,s.store_id) e
 WHERE s.tenant_id=p_tenant AND s.store_id=p_store AND s.id=p_stay
 AND s.closed_at IS NULL AND i.presence='present' AND d.status='active' AND d.subscription_status='subscribed'
 AND vi.status='active' AND vi.custody_state='in_stock' AND vi.store_id::text=s.store_id::text
 AND public.mp_custody_seq(vi.id)=q.custody_seq
 AND g.enabled AND r.enabled AND p.revision>0
 AND p.platform_revision=g.revision AND p.rooftop_revision=r.revision
 AND p_channel=ANY(p.channels)
 AND CASE p_channel
  WHEN 'marketpass' THEN r.marketpass
  WHEN 'customer-room' THEN r.customer_room
  WHEN 'website-vdp' THEN r.website_inventory
  WHEN 'website-srp' THEN r.website_inventory
  WHEN 'inventory-feed' THEN r.inventory_feed
  WHEN 'my-domain-inventory' THEN r.my_domain_inventory
  WHEN 'website-marketing' THEN r.marketing
  WHEN 'my-domain-marketing' THEN r.marketing
  WHEN 'social' THEN r.marketing ELSE false END
$$;

-- What the rooftop may choose in the Dealer Image Studio: the existing limits, less any condition that is not eligible
-- and less representative artwork. The save reads the same function, so it refuses what is not listed.
DO $$ BEGIN
 IF to_regprocedure('public.mp_dealer_studio_limits_base(uuid,uuid)') IS NULL THEN
  ALTER FUNCTION public.mp_dealer_studio_limits(uuid,uuid) RENAME TO mp_dealer_studio_limits_base;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.mp_dealer_studio_limits(p_tenant uuid,p_store uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT b.l||jsonb_build_object(
   'newModes',CASE WHEN coalesce(s.new_eligible,false) THEN b.l->'newModes' ELSE '["original"]'::jsonb END,
   'usedModes',CASE WHEN coalesce(s.used_eligible,false) THEN (b.l->'usedModes')-'representative'-'intelligent' ELSE '["original"]'::jsonb END,
   'cpoModes',CASE WHEN coalesce(s.cpo_eligible,false) THEN (b.l->'cpoModes')-'representative'-'intelligent' ELSE '["original"]'::jsonb END)
 FROM (SELECT public.mp_dealer_studio_limits_base(p_tenant,p_store) AS l) b
 LEFT JOIN LATERAL public.mp_media_resolved_settings(p_tenant,p_store) s ON true
 WHERE b.l IS NOT NULL $$;

-- The platform's used and CPO defaults can no longer name representative artwork. A value stored before stays readable
-- and resolves to original photography.
CREATE OR REPLACE FUNCTION public.mp_media_platform_policy_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF (NEW.default_used_mode IN ('representative','intelligent') AND (TG_OP='INSERT' OR NEW.default_used_mode IS DISTINCT FROM OLD.default_used_mode))
  OR (NEW.default_cpo_mode IN ('representative','intelligent') AND (TG_OP='INSERT' OR NEW.default_cpo_mode IS DISTINCT FROM OLD.default_cpo_mode)) THEN
  RAISE EXCEPTION 'used and CPO vehicles permit actual VIN photography only' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_media_platform_policy_guard ON public.mp_media_platform_policy;
CREATE TRIGGER mp_media_platform_policy_guard BEFORE INSERT OR UPDATE ON public.mp_media_platform_policy
 FOR EACH ROW EXECUTE FUNCTION public.mp_media_platform_policy_guard();

-- Shared validation of a group or rooftop settings document: all seven keys, each a value or null (inherit).
CREATE OR REPLACE FUNCTION public.mp_media_settings_check(p_doc jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE y public.mp_media_platform_policy%ROWTYPE; k text;
BEGIN
 IF p_doc IS NULL OR jsonb_typeof(p_doc)<>'object' OR (SELECT array_agg(x ORDER BY x COLLATE "C") FROM jsonb_object_keys(p_doc) x)
   IS DISTINCT FROM ARRAY['cpoEligible','cpoMode','newEligible','newMode','seasonMode','usedEligible','usedMode'] THEN
  RAISE EXCEPTION 'invalid field: document' USING ERRCODE='22023';
 END IF;
 FOREACH k IN ARRAY ARRAY['newEligible','usedEligible','cpoEligible'] LOOP
  IF jsonb_typeof(p_doc->k) NOT IN ('boolean','null') THEN RAISE EXCEPTION 'invalid field: %',k USING ERRCODE='22023'; END IF;
 END LOOP;
 FOREACH k IN ARRAY ARRAY['newMode','usedMode','cpoMode','seasonMode'] LOOP
  IF jsonb_typeof(p_doc->k) NOT IN ('string','null') THEN RAISE EXCEPTION 'invalid field: %',k USING ERRCODE='22023'; END IF;
 END LOOP;
 IF p_doc->>'usedMode' IN ('representative','intelligent') OR p_doc->>'cpoMode' IN ('representative','intelligent') THEN
  RAISE EXCEPTION 'not permitted: used and CPO vehicles permit actual VIN photography only' USING ERRCODE='42501';
 END IF;
 IF p_doc->>'newMode' NOT IN ('original','factory') THEN RAISE EXCEPTION 'invalid field: newMode' USING ERRCODE='22023'; END IF;
 IF p_doc->>'usedMode' NOT IN ('original','actual-enhanced') THEN RAISE EXCEPTION 'invalid field: usedMode' USING ERRCODE='22023'; END IF;
 IF p_doc->>'cpoMode' NOT IN ('original','actual-enhanced') THEN RAISE EXCEPTION 'invalid field: cpoMode' USING ERRCODE='22023'; END IF;
 IF p_doc->>'seasonMode' NOT IN ('year-round','automatic') THEN RAISE EXCEPTION 'invalid field: seasonMode' USING ERRCODE='22023'; END IF;
 SELECT * INTO y FROM public.mp_media_platform_policy WHERE singleton FOR SHARE;
 IF NOT y.condition_new AND ((p_doc->>'newEligible') IS NOT DISTINCT FROM 'true' OR p_doc->>'newMode'='factory') THEN
  RAISE EXCEPTION 'not permitted: the platform has closed new vehicles' USING ERRCODE='42501';
 END IF;
 IF NOT y.condition_used AND ((p_doc->>'usedEligible') IS NOT DISTINCT FROM 'true' OR p_doc->>'usedMode'='actual-enhanced') THEN
  RAISE EXCEPTION 'not permitted: the platform has closed used vehicles' USING ERRCODE='42501';
 END IF;
 IF NOT y.condition_cpo AND ((p_doc->>'cpoEligible') IS NOT DISTINCT FROM 'true' OR p_doc->>'cpoMode'='actual-enhanced') THEN
  RAISE EXCEPTION 'not permitted: the platform has closed certified pre-owned vehicles' USING ERRCODE='42501';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.mp_media_settings_document(p jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('newMode',p->'new_mode','usedMode',p->'used_mode','cpoMode',p->'cpo_mode','seasonMode',p->'season_mode',
  'newEligible',p->'new_eligible','usedEligible',p->'used_eligible','cpoEligible',p->'cpo_eligible') $$;

CREATE OR REPLACE FUNCTION public.mp_save_group_media_settings(p_tenant uuid,p_expected bigint,p_document jsonb,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid()); v_reason text; o public.mp_group_media_settings%ROWTYPE; n public.mp_group_media_settings%ROWTYPE; have boolean;
BEGIN
 -- Authorization first, so a refused caller learns nothing about the request.
 IF v_actor IS NULL OR p_tenant IS NULL OR NOT (public.has_role(v_actor,'admin'::public.app_role) IS TRUE
   OR (public.mp_admin_member_scope(v_actor,p_tenant,NULL) IS NOT DISTINCT FROM 'group' AND EXISTS(SELECT 1 FROM public.tenant_members m
       WHERE m.tenant_id=p_tenant AND m.user_id=v_actor AND lower(btrim(m.role))=ANY(ARRAY['owner','admin','general_manager','gsm','manager'])))) THEN
  RAISE EXCEPTION 'not authorized' USING ERRCODE='42501';
 END IF;
 v_reason:=public.mp_admin_check_reason(p_reason);
 IF NOT EXISTS(SELECT 1 FROM public.dealer_groups g WHERE g.tenant_id=p_tenant) THEN RAISE EXCEPTION 'unknown dealer group' USING ERRCODE='22023'; END IF;
 IF p_expected IS NULL OR p_expected<0 THEN RAISE EXCEPTION 'invalid field: expectedRevision' USING ERRCODE='22023'; END IF;
 PERFORM public.mp_media_settings_check(p_document);
 PERFORM pg_advisory_xact_lock(hashtextextended('mp_group_media_settings:'||p_tenant::text,0));
 SELECT * INTO o FROM public.mp_group_media_settings x WHERE x.tenant_id=p_tenant FOR UPDATE;
 have:=FOUND;
 IF coalesce(o.revision,0)<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 IF have AND public.mp_media_settings_document(to_jsonb(o))=p_document THEN RETURN jsonb_build_object('changed',false,'revision',o.revision::text); END IF;
 INSERT INTO public.mp_group_media_settings AS x(tenant_id,revision,new_mode,used_mode,cpo_mode,season_mode,new_eligible,used_eligible,cpo_eligible,updated_by)
  VALUES(p_tenant,1,p_document->>'newMode',p_document->>'usedMode',p_document->>'cpoMode',p_document->>'seasonMode',
   (p_document->>'newEligible')::boolean,(p_document->>'usedEligible')::boolean,(p_document->>'cpoEligible')::boolean,v_actor)
  ON CONFLICT (tenant_id) DO UPDATE SET revision=x.revision+1,new_mode=EXCLUDED.new_mode,used_mode=EXCLUDED.used_mode,cpo_mode=EXCLUDED.cpo_mode,
   season_mode=EXCLUDED.season_mode,new_eligible=EXCLUDED.new_eligible,used_eligible=EXCLUDED.used_eligible,cpo_eligible=EXCLUDED.cpo_eligible,
   updated_by=v_actor,updated_at=clock_timestamp() RETURNING * INTO n;
 INSERT INTO public.mp_media_settings_history(level,tenant_id,revision,actor_id,reason,before_state,after_state)
  VALUES('group',p_tenant,n.revision,v_actor,v_reason,CASE WHEN have THEN to_jsonb(o) END,to_jsonb(n));
 RETURN jsonb_build_object('changed',true,'revision',n.revision::text);
END $$;

-- The tenant is read from the store, never taken from the caller.
CREATE OR REPLACE FUNCTION public.mp_save_store_media_settings(p_store uuid,p_expected bigint,p_document jsonb,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid()); v_reason text; v_tenant uuid; r public.mp_media_rooftop_control%ROWTYPE;
 o public.mp_store_media_overrides%ROWTYPE; n public.mp_store_media_overrides%ROWTYPE; have boolean;
BEGIN
 SELECT d.tenant_id INTO v_tenant FROM public.dealer_stores d WHERE d.id=p_store;
 IF v_actor IS NULL OR v_tenant IS NULL OR NOT (public.has_role(v_actor,'admin'::public.app_role) IS TRUE
   OR EXISTS(SELECT 1 FROM public.mp_dealer_admin_member_candidate(v_actor,v_tenant,p_store))) THEN
  RAISE EXCEPTION 'not authorized' USING ERRCODE='42501';
 END IF;
 v_reason:=public.mp_admin_check_reason(p_reason);
 IF p_expected IS NULL OR p_expected<0 THEN RAISE EXCEPTION 'invalid field: expectedRevision' USING ERRCODE='22023'; END IF;
 PERFORM public.mp_media_settings_check(p_document);
 PERFORM 1 FROM public.dealer_stores d WHERE d.id=p_store FOR UPDATE;
 SELECT * INTO r FROM public.mp_media_rooftop_control x WHERE x.tenant_id=v_tenant AND x.store_id=p_store;
 IF (p_document->>'usedMode'='actual-enhanced' AND r.used_enhancement IS NOT TRUE)
  OR (p_document->>'cpoMode'='actual-enhanced' AND (r.used_enhancement AND r.cpo) IS NOT TRUE)
  OR ((p_document->>'cpoEligible') IS NOT DISTINCT FROM 'true' AND r.cpo IS NOT TRUE) THEN
  RAISE EXCEPTION 'not permitted: the Super Admin has not granted this to the rooftop' USING ERRCODE='42501';
 END IF;
 SELECT * INTO o FROM public.mp_store_media_overrides x WHERE x.tenant_id=v_tenant AND x.store_id=p_store FOR UPDATE;
 have:=FOUND;
 IF coalesce(o.revision,0)<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 IF have AND public.mp_media_settings_document(to_jsonb(o))=p_document THEN RETURN jsonb_build_object('changed',false,'revision',o.revision::text); END IF;
 INSERT INTO public.mp_store_media_overrides AS x(tenant_id,store_id,revision,new_mode,used_mode,cpo_mode,season_mode,new_eligible,used_eligible,cpo_eligible,updated_by)
  VALUES(v_tenant,p_store,1,p_document->>'newMode',p_document->>'usedMode',p_document->>'cpoMode',p_document->>'seasonMode',
   (p_document->>'newEligible')::boolean,(p_document->>'usedEligible')::boolean,(p_document->>'cpoEligible')::boolean,v_actor)
  ON CONFLICT (tenant_id,store_id) DO UPDATE SET revision=x.revision+1,new_mode=EXCLUDED.new_mode,used_mode=EXCLUDED.used_mode,cpo_mode=EXCLUDED.cpo_mode,
   season_mode=EXCLUDED.season_mode,new_eligible=EXCLUDED.new_eligible,used_eligible=EXCLUDED.used_eligible,cpo_eligible=EXCLUDED.cpo_eligible,
   updated_by=v_actor,updated_at=clock_timestamp() RETURNING * INTO n;
 INSERT INTO public.mp_media_settings_history(level,tenant_id,store_id,revision,actor_id,reason,before_state,after_state)
  VALUES('rooftop',v_tenant,p_store,n.revision,v_actor,v_reason,CASE WHEN have THEN to_jsonb(o) END,to_jsonb(n));
 RETURN jsonb_build_object('changed',true,'revision',n.revision::text);
END $$;

CREATE OR REPLACE FUNCTION public.mp_media_settings_history_json(p_tenant uuid,p_store uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('level',h.level,'revision',h.revision::text,'actorId',h.actor_id,'reason',h.reason,'at',h.created_at,
   'before',CASE WHEN h.before_state IS NULL THEN NULL ELSE public.mp_media_settings_document(h.before_state) END,'after',public.mp_media_settings_document(h.after_state)) ORDER BY h.seq DESC)
  FROM (SELECT * FROM public.mp_media_settings_history x WHERE x.tenant_id=p_tenant AND x.store_id IS NOT DISTINCT FROM p_store ORDER BY x.seq DESC LIMIT 50) h),'[]'::jsonb) $$;

CREATE OR REPLACE FUNCTION public.mp_group_media_settings_read(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid()); o public.mp_group_media_settings%ROWTYPE; y public.mp_media_platform_policy%ROWTYPE; have boolean; v_super boolean;
BEGIN
 v_super:=v_actor IS NOT NULL AND public.has_role(v_actor,'admin'::public.app_role) IS TRUE;
 IF v_actor IS NULL OR p_tenant IS NULL OR NOT (v_super OR public.mp_admin_member_scope(v_actor,p_tenant,NULL) IS NOT DISTINCT FROM 'group') THEN
  RAISE EXCEPTION 'not authorized' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.dealer_groups g WHERE g.tenant_id=p_tenant) THEN RAISE EXCEPTION 'unknown dealer group' USING ERRCODE='22023'; END IF;
 SELECT * INTO o FROM public.mp_group_media_settings x WHERE x.tenant_id=p_tenant; have:=FOUND;
 SELECT * INTO y FROM public.mp_media_platform_policy WHERE singleton;
 RETURN jsonb_build_object('tenantId',p_tenant,'saved',have,'revision',CASE WHEN have THEN o.revision::text ELSE '0' END,
  'canEdit',v_super OR EXISTS(SELECT 1 FROM public.tenant_members m WHERE m.tenant_id=p_tenant AND m.user_id=v_actor AND lower(btrim(m.role))=ANY(ARRAY['owner','admin','general_manager','gsm','manager'])),
  'document',public.mp_media_settings_document(CASE WHEN have THEN to_jsonb(o) ELSE '{}'::jsonb END),
  'platform',jsonb_build_object('defaults',jsonb_build_object('newMode',y.default_new_mode,'usedMode',y.default_used_mode,'cpoMode',y.default_cpo_mode,'seasonMode',y.default_season_mode),
    'conditions',jsonb_build_object('new',y.condition_new,'used',y.condition_used,'cpo',y.condition_cpo)),
  'history',public.mp_media_settings_history_json(p_tenant,NULL));
END $$;

-- One rooftop: what each setting resolves to, which layer it came from, what is in effect and why not when it differs.
CREATE OR REPLACE FUNCTION public.mp_effective_media_settings(p_store uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a record; s record; e record; o public.mp_store_media_overrides%ROWTYPE; g public.mp_media_platform_control%ROWTYPE;
 y public.mp_media_platform_policy%ROWTYPE; r public.mp_media_rooftop_control%ROWTYPE; d public.dealer_stores%ROWTYPE; have boolean; common text[];
BEGIN
 SELECT * INTO a FROM public.mp_dealer_studio_access(p_store);
 IF a.tenant_id IS NULL THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 SELECT * INTO d FROM public.dealer_stores x WHERE x.id=p_store;
 SELECT * INTO s FROM public.mp_media_resolved_settings(a.tenant_id,p_store);
 SELECT * INTO e FROM public.mp_media_clamped_settings(a.tenant_id,p_store);
 SELECT * INTO o FROM public.mp_store_media_overrides x WHERE x.tenant_id=a.tenant_id AND x.store_id=p_store; have:=FOUND;
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton;
 SELECT * INTO y FROM public.mp_media_platform_policy WHERE singleton;
 SELECT * INTO r FROM public.mp_media_rooftop_control x WHERE x.tenant_id=a.tenant_id AND x.store_id=p_store;
 common:=array_remove(ARRAY[CASE WHEN g.enabled IS NOT TRUE THEN 'platform-off' END,CASE WHEN r.enabled IS NOT TRUE THEN 'rooftop-off' END,
  CASE WHEN d.status<>'active' OR d.subscription_status<>'subscribed' THEN 'store-not-subscribed' END],NULL);
 RETURN jsonb_build_object('tenantId',a.tenant_id,'storeId',p_store,'storeName',d.display_name,
  'canEdit',a.access='edit' OR a.role IS NOT DISTINCT FROM 'super_admin',
  'saved',have,'revision',CASE WHEN have THEN o.revision::text ELSE '0' END,
  'override',public.mp_media_settings_document(CASE WHEN have THEN to_jsonb(o) ELSE '{}'::jsonb END),
  'settings',jsonb_build_object(
   'newMode',jsonb_build_object('value',s.new_mode,'source',s.new_source,'effective',e.new_mode,'limitedBy',to_jsonb(CASE WHEN e.new_mode=s.new_mode THEN ARRAY[]::text[] ELSE common||array_remove(ARRAY[
     CASE WHEN NOT s.new_eligible THEN 'condition-not-eligible' END,CASE WHEN g.delivery IS NOT TRUE THEN 'delivery-closed' END],NULL) END)),
   'usedMode',jsonb_build_object('value',s.used_mode,'source',s.used_source,'effective',e.used_mode,'limitedBy',to_jsonb(CASE WHEN e.used_mode=s.used_mode THEN ARRAY[]::text[] ELSE common||array_remove(ARRAY[
     CASE WHEN s.used_mode='representative' THEN 'representative-never' END,CASE WHEN NOT s.used_eligible THEN 'condition-not-eligible' END,CASE WHEN r.used_enhancement IS NOT TRUE THEN 'not-granted' END],NULL) END)),
   'cpoMode',jsonb_build_object('value',s.cpo_mode,'source',s.cpo_source,'effective',e.cpo_mode,'limitedBy',to_jsonb(CASE WHEN e.cpo_mode=s.cpo_mode THEN ARRAY[]::text[] ELSE common||array_remove(ARRAY[
     CASE WHEN s.cpo_mode='representative' THEN 'representative-never' END,CASE WHEN NOT s.cpo_eligible THEN 'condition-not-eligible' END,CASE WHEN (r.used_enhancement AND r.cpo) IS NOT TRUE THEN 'not-granted' END],NULL) END)),
   'seasonMode',jsonb_build_object('value',s.season_mode,'source',s.season_source,'effective',e.season_mode,'limitedBy',to_jsonb(CASE WHEN e.season_mode=s.season_mode THEN ARRAY[]::text[] ELSE common||array_remove(ARRAY[
     CASE WHEN (g.preparation AND r.preparation AND r.geographic AND r.seasonal) IS NOT TRUE THEN 'not-granted' END],NULL) END))),
  'eligibility',jsonb_build_object('new',jsonb_build_object('eligible',s.new_eligible,'source',s.new_eligible_source),
    'used',jsonb_build_object('eligible',s.used_eligible,'source',s.used_eligible_source),'cpo',jsonb_build_object('eligible',s.cpo_eligible,'source',s.cpo_eligible_source)),
  'platform',jsonb_build_object('conditions',jsonb_build_object('new',y.condition_new,'used',y.condition_used,'cpo',y.condition_cpo),'delivery',g.delivery),
  'rooftopGrants',CASE WHEN r.tenant_id IS NULL THEN NULL ELSE jsonb_build_object('enabled',r.enabled,'usedEnhancement',r.used_enhancement,'cpo',r.cpo,'preparation',r.preparation,'geographic',r.geographic,'seasonal',r.seasonal) END,
  'history',public.mp_media_settings_history_json(a.tenant_id,p_store));
END $$;

-- 3. Revocation -----------------------------------------------------------------------------------------------------
-- A digest is spent once a photograph with it was revoked anywhere, or this tenant revoked it in review.
CREATE OR REPLACE FUNCTION public.mp_artwork_digest_revoked(p_tenant uuid,p_sha text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.mp_media_review_decisions d WHERE d.tenant_id=p_tenant AND d.object_sha=p_sha AND d.decision='revoked')
  OR EXISTS(SELECT 1 FROM public.mp_vehicle_photographs p JOIN public.mp_vehicle_photograph_decisions d ON d.photograph_id=p.id WHERE p.sha256=p_sha AND d.decision='revoked') $$;

-- Revoked directly, or made from a photograph that was: a master or a rendition falls with its source photograph.
CREATE OR REPLACE FUNCTION public.mp_artwork_asset_revoked(p_tenant uuid,p_kind text,p_asset uuid,p_sha text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT public.mp_artwork_digest_revoked(p_tenant,p_sha) OR EXISTS(SELECT 1 FROM public.mp_vehicle_photographs h JOIN public.mp_vehicle_photograph_decisions v ON v.photograph_id=h.id
  WHERE v.decision='revoked' AND h.sha256=CASE p_kind
   WHEN 'master' THEN (SELECT m.source_sha FROM public.mp_vehicle_masters m WHERE m.id=p_asset AND m.tenant_id=p_tenant)
   WHEN 'rendition' THEN (SELECT m.source_sha FROM public.mp_media_renditions r JOIN public.mp_vehicle_masters m ON m.id=r.master_id AND m.tenant_id=r.tenant_id WHERE r.id=p_asset AND r.tenant_id=p_tenant) END) $$;

-- 20261210117500, plus the revocation above. Every head, assignment, studio and registry read goes through this.
CREATE OR REPLACE FUNCTION public.mp_media_approval_current(p_tenant uuid,p_kind text,p_asset uuid,p_sha text,p_policy text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((
  SELECT d.decision='approved' AND d.object_sha=p_sha AND d.policy_revision=p_policy
   AND d.rights_valid_until>statement_timestamp() AND isfinite(d.rights_valid_until)
   AND NOT public.mp_artwork_asset_revoked(p_tenant,p_kind,p_asset,p_sha)
   AND NOT EXISTS(SELECT 1 FROM public.mp_media_result_intake x
    WHERE x.tenant_id=p_tenant AND x.object_sha=p_sha
    AND NOT (p_kind='rendition' AND public.mp_local_release_current_candidate(x.job_id,p_tenant,p_asset,p_sha,p_policy,d.id)))
  FROM public.mp_media_review_decisions d
  WHERE d.tenant_id=p_tenant AND ((p_kind='master' AND d.master_id=p_asset) OR
    (p_kind='background' AND d.background_id=p_asset) OR (p_kind='rendition' AND d.rendition_id=p_asset))
  ORDER BY d.decision_revision DESC LIMIT 1
 ),false)
$$;
-- 20261211105200, plus the same, so the library and the studio show it as revoked at once.
CREATE OR REPLACE FUNCTION public.mp_artwork_approval_state(p_tenant uuid,p_kind text,p_asset uuid,p_digest text)
RETURNS TABLE(state text,decision_revision bigint,policy_revision text,reviewed_at timestamptz,valid_until timestamptz,reviewer_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH l AS (
  SELECT d.* FROM public.mp_media_review_decisions d
  WHERE d.tenant_id=p_tenant AND ((p_kind='master' AND d.master_id=p_asset) OR (p_kind='background' AND d.background_id=p_asset)
   OR (p_kind='rendition' AND d.rendition_id=p_asset))
  ORDER BY d.decision_revision DESC LIMIT 1
 )
 SELECT CASE
   WHEN public.mp_artwork_asset_revoked(p_tenant,p_kind,p_asset,p_digest) THEN 'revoked'
   WHEN l.id IS NULL THEN 'unreviewed'
   WHEN l.object_sha<>p_digest THEN 'conflict'
   WHEN l.decision='rejected' THEN 'rejected'
   WHEN l.decision='approved' AND isfinite(l.rights_valid_until) AND l.rights_valid_until>statement_timestamp() THEN 'approved'
   ELSE 'expired' END,
  coalesce(l.decision_revision,0),l.policy_revision,l.reviewed_at,l.rights_valid_until,l.reviewer_id
 FROM (SELECT 1) one LEFT JOIN l ON true
$$;

-- Replacement never reuses a revoked digest: no new approval, photograph intake or delivery approval can name one.
CREATE OR REPLACE FUNCTION public.mp_revoked_digest_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n jsonb:=to_jsonb(NEW); k text;
BEGIN
 IF TG_TABLE_NAME='mp_media_review_decisions' AND n->>'decision'<>'approved' THEN RETURN NEW; END IF;
 FOREACH k IN ARRAY TG_ARGV LOOP
  IF n->>k IS NOT NULL AND public.mp_artwork_digest_revoked((n->>'tenant_id')::uuid,n->>k) THEN
   RAISE EXCEPTION 'a revoked digest is never used again' USING ERRCODE='42501';
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_revoked_digest_guard ON public.mp_media_review_decisions;
CREATE TRIGGER mp_revoked_digest_guard BEFORE INSERT ON public.mp_media_review_decisions FOR EACH ROW EXECUTE FUNCTION public.mp_revoked_digest_guard('object_sha');
DROP TRIGGER IF EXISTS mp_revoked_digest_guard ON public.mp_vehicle_photographs;
CREATE TRIGGER mp_revoked_digest_guard BEFORE INSERT ON public.mp_vehicle_photographs FOR EACH ROW EXECUTE FUNCTION public.mp_revoked_digest_guard('sha256');
DROP TRIGGER IF EXISTS mp_revoked_digest_guard ON public.mp_artwork_delivery_approvals;
CREATE TRIGGER mp_revoked_digest_guard BEFORE INSERT ON public.mp_artwork_delivery_approvals FOR EACH ROW EXECUTE FUNCTION public.mp_revoked_digest_guard('object_sha','vehicle_sha','background_sha');

-- 4. Verifier is never the recorder ---------------------------------------------------------------------------------
-- A reviewer cannot be an administrator today, but may have been one when they recorded what they are now asked to check.
CREATE OR REPLACE FUNCTION public.mp_artwork_verifier_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.mp_artwork_digest_provenance x WHERE x.sha256=NEW.sha256 AND x.flagged_by=NEW.verified_by)
  OR EXISTS(SELECT 1 FROM public.mp_vehicle_photographs x WHERE x.sha256=NEW.sha256 AND x.intake_by=NEW.verified_by)
  OR EXISTS(SELECT 1 FROM public.mp_artwork_configuration_documents x WHERE x.configuration_sha=NEW.sha256 AND x.recorded_by=NEW.verified_by)
  OR EXISTS(SELECT 1 FROM public.mp_generation_configuration_evidence x WHERE x.source_document_sha=NEW.sha256 AND x.registered_by=NEW.verified_by)
  OR EXISTS(SELECT 1 FROM public.mp_generation_slots x WHERE NEW.sha256 IN (x.background_sha,x.composition_sha) AND x.registered_by=NEW.verified_by)
  OR EXISTS(SELECT 1 FROM public.mp_generation_lineage_edges x WHERE NEW.sha256 IN (x.child_sha,x.parent_sha) AND x.recorded_by=NEW.verified_by) THEN
  RAISE EXCEPTION 'the person who recorded this cannot verify it' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_artwork_verifier_guard ON public.mp_artwork_digest_verifications;
CREATE TRIGGER mp_artwork_verifier_guard BEFORE INSERT ON public.mp_artwork_digest_verifications FOR EACH ROW EXECUTE FUNCTION public.mp_artwork_verifier_guard();

-- 5. Composition-specific delivery approval -------------------------------------------------------------------------
-- The approver also names the composition digest; the existing command records the approval, layouts and approver.
CREATE OR REPLACE FUNCTION public.mp_admin_approve_composition_delivery(p_tenant uuid,p_rendition uuid,p_composition_sha text,p_object_sha text,p_vehicle_sha text,p_background_sha text,p_layouts text[],p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super();
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.mp_media_renditions r WHERE r.id=p_rendition AND r.tenant_id=p_tenant AND r.identity_sha=p_composition_sha) THEN
  RAISE EXCEPTION 'not the composition that was reviewed' USING ERRCODE='22023';
 END IF;
 RETURN public.mp_admin_approve_artwork_delivery(p_tenant,p_rendition,p_object_sha,p_vehicle_sha,p_background_sha,p_layouts,p_reason);
END $$;

-- 6. Reads ----------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mp_admin_artwork_controls() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); y public.mp_media_platform_policy%ROWTYPE; g public.mp_media_platform_control%ROWTYPE;
BEGIN
 SELECT * INTO y FROM public.mp_media_platform_policy WHERE singleton;
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton;
 RETURN jsonb_build_object(
  'policy',jsonb_build_object('revision',y.revision::text,'emergencyShutdown',y.emergency_shutdown,'channels',to_jsonb(y.authorized_channels),
   'conditions',jsonb_build_object('new',y.condition_new,'used',y.condition_used,'cpo',y.condition_cpo),
   'defaults',jsonb_build_object('newMode',y.default_new_mode,'usedMode',y.default_used_mode,'cpoMode',y.default_cpo_mode,'seasonMode',y.default_season_mode)),
  'controls',jsonb_build_object('revision',g.revision::text,'enabled',g.enabled,'preparation',g.preparation,'paidGeneration',g.paid_generation,'delivery',g.delivery,
   'locks',jsonb_build_object('paidGeneration',public.mp_admin_activation_locked('paid_generation'),'delivery',public.mp_admin_activation_locked('delivery'))),
  -- A condition with no layout record is 'not recorded' (nothing is deliverable for it), which differs from an empty list.
  'layouts',(SELECT jsonb_object_agg(c.k,CASE WHEN l.condition IS NULL THEN jsonb_build_object('recorded',false,'revision','0','layouts',NULL)
     ELSE jsonb_build_object('recorded',true,'revision',l.revision::text,'layouts',to_jsonb(l.layouts),'updatedBy',l.updated_by,'updatedAt',l.updated_at) END)
   FROM unnest(ARRAY['new','used','cpo']) c(k) LEFT JOIN public.mp_marketpass_layout_policy l ON l.condition=c.k),
  'modes',jsonb_build_object('newMode',jsonb_build_array('original','factory'),'usedMode',jsonb_build_array('original','actual-enhanced'),
   'cpoMode',jsonb_build_array('original','actual-enhanced'),'seasonMode',jsonb_build_array('year-round','automatic')));
END $$;

-- Exact 1920x1080 MarketPASS composites bound to a composition, with their digests and approval history.
CREATE OR REPLACE FUNCTION public.mp_admin_delivery_candidates() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super();
BEGIN
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('tenantId',r.tenant_id,'storeId',r.store_id,'vin',r.vin,'renditionId',r.id,
    'compositionSha',r.identity_sha,'objectSha',r.object_sha,'vehicleSha',r.master_sha,'backgroundSha',r.background_sha,'compositionCode',b.composition_code,
    'revoked',public.mp_artwork_digest_revoked(r.tenant_id,r.object_sha) OR public.mp_artwork_digest_revoked(r.tenant_id,r.master_sha) OR public.mp_artwork_digest_revoked(r.tenant_id,r.background_sha),
    'approvals',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'layouts',to_jsonb(a.layouts),'approvedBy',a.approved_by,'approvedAt',a.approved_at,'reason',a.reason,
       'revokedBy',a.revoked_by,'revokedAt',a.revoked_at,'revokedReason',a.revoked_reason) ORDER BY a.approved_at DESC,a.id) FROM public.mp_artwork_delivery_approvals a WHERE a.rendition_id=r.id),'[]'::jsonb))
   ORDER BY r.created_at DESC,r.id)
  FROM (SELECT x.* FROM public.mp_media_renditions x WHERE x.channel='marketpass' ORDER BY x.created_at DESC,x.id LIMIT 500) r
  JOIN public.mp_composition_bindings b ON b.rendition_id=r.id AND b.tenant_id=r.tenant_id AND b.object_sha=r.object_sha AND b.device_profile='mp-ref02-desktop'
  JOIN public.mp_media_objects o ON o.id=r.object_id AND o.tenant_id=r.tenant_id AND (o.width,o.height)=(1920,1080)),'[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_vehicle_photographs() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super();
BEGIN
 RETURN jsonb_build_object(
  'stays',coalesce((SELECT jsonb_agg(jsonb_build_object('stayId',s.id,'tenantId',s.tenant_id,'storeId',s.store_id,'storeName',d.display_name,'vin',s.vin,'condition',i.condition) ORDER BY d.display_name,s.vin)
    FROM public.mp_inventory_stays s JOIN public.store_inventory i ON i.id=s.inventory_id AND i.store_id=s.store_id AND i.vin=s.vin AND i.presence='present'
    JOIN public.dealer_stores d ON d.id=s.store_id AND d.tenant_id=s.tenant_id WHERE s.closed_at IS NULL),'[]'::jsonb),
  'photographs',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'tenantId',p.tenant_id,'storeId',p.store_id,'stayId',p.stay_id,'vin',p.vin,'sha256',p.sha256,
     'mimeType',p.mime_type,'byteCount',p.byte_count,'width',p.width,'height',p.height,'sourceRef',p.source_ref,'rightsEvidenceRef',p.rights_evidence_ref,'intakeBy',p.intake_by,'intakeAt',p.intake_at,
     'status',CASE WHEN public.mp_artwork_digest_revoked(p.tenant_id,p.sha256) THEN 'revoked' ELSE coalesce(l.decision,'pending') END,
     'eligible',public.mp_vehicle_photograph_approved(p.id) AND NOT public.mp_artwork_digest_revoked(p.tenant_id,p.sha256),
     'decisions',coalesce((SELECT jsonb_agg(jsonb_build_object('decision',x.decision,'decidedBy',x.decided_by,'decidedAt',x.decided_at,'evidenceRef',x.evidence_ref) ORDER BY x.seq) FROM public.mp_vehicle_photograph_decisions x WHERE x.photograph_id=p.id),'[]'::jsonb))
    ORDER BY p.intake_at DESC,p.id)
   FROM (SELECT * FROM public.mp_vehicle_photographs ORDER BY intake_at DESC,id LIMIT 500) p
   LEFT JOIN LATERAL (SELECT x.decision FROM public.mp_vehicle_photograph_decisions x WHERE x.photograph_id=p.id ORDER BY x.seq DESC LIMIT 1) l ON true),'[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_calibration_provenance() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super();
BEGIN
 RETURN jsonb_build_object(
  'digests',coalesce((SELECT jsonb_agg(jsonb_build_object('sha256',g.sha256,'basis',g.basis,'calibration',g.calibration,'width',g.width,'height',g.height,
     'recordedVia',g.recorded_via,'recordedAt',g.recorded_at,'recordedBy',CASE WHEN g.basis='flagged' THEN 'person' ELSE 'database' END,
     'flaggedBy',g.flagged_by,'flaggedAt',g.flagged_at,'flagReason',g.flag_reason,'standing',public.mp_artwork_digest_standing(g.sha256),
     'verifications',coalesce((SELECT jsonb_agg(jsonb_build_object('verdict',v.verdict,'verifiedBy',v.verified_by,'verifiedAt',v.verified_at,'evidenceRef',v.evidence_ref,'seen',v.seen) ORDER BY v.seq)
       FROM public.mp_artwork_digest_verifications v WHERE v.sha256=g.sha256),'[]'::jsonb)) ORDER BY g.recorded_at DESC,g.sha256)
   FROM (SELECT * FROM public.mp_artwork_digest_provenance ORDER BY recorded_at DESC,sha256 LIMIT 500) g),'[]'::jsonb),
  'cameras',coalesce((SELECT jsonb_agg(jsonb_build_object('profile',k.id,'revision',k.revision::text,'calibration',k.calibration,
     'geometryFingerprint',public.mp_composition_camera_geometry_fingerprint(k.id),'calibrationFingerprint',public.mp_composition_camera_fingerprint(k.id),
     'evidence',(SELECT jsonb_build_object('status',e.status,'evidenceRef',e.evidence_ref,'evidenceSha256',e.evidence_sha256,'recordedBy',e.submitted_by,'recordedAt',e.submitted_at,
        'geometryEditedBy',e.editor_id,'verifiedBy',e.reviewed_by,'verifiedAt',e.reviewed_at)
       FROM public.mp_composition_camera_evidence e WHERE e.camera_profile=k.id AND e.revision=k.revision)) ORDER BY k.id)
   FROM public.mp_composition_camera_profiles k),'[]'::jsonb));
END $$;

-- What an independent reviewer still has to look at. The recorded answer (calibration, size, VIN) is withheld, so the
-- reviewer states what they see.
CREATE OR REPLACE FUNCTION public.mp_reviewer_queue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_require_independent_reviewer('artwork-engineering-certification');
BEGIN
 RETURN jsonb_build_object(
  'digests',coalesce((SELECT jsonb_agg(jsonb_build_object('sha256',g.sha256,'basis',g.basis,'recordedAt',g.recorded_at) ORDER BY g.recorded_at,g.sha256)
   FROM (SELECT p.* FROM public.mp_artwork_digest_provenance p WHERE p.basis<>'flagged' AND NOT EXISTS(SELECT 1 FROM public.mp_artwork_digest_verifications v WHERE v.sha256=p.sha256)
     ORDER BY p.recorded_at,p.sha256 LIMIT 200) g),'[]'::jsonb),
  'photographs',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'sha256',p.sha256,'mimeType',p.mime_type,'intakeAt',p.intake_at) ORDER BY p.intake_at,p.id)
   FROM (SELECT x.* FROM public.mp_vehicle_photographs x WHERE x.intake_by<>v_actor AND NOT EXISTS(SELECT 1 FROM public.mp_vehicle_photograph_decisions d WHERE d.photograph_id=x.id)
     ORDER BY x.intake_at,x.id LIMIT 200) p),'[]'::jsonb));
END $$;

-- Who decided what, from the append-only records that exist. Newest first.
CREATE OR REPLACE FUNCTION public.mp_admin_approval_history() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super();
BEGIN
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('at',x.at,'kind',x.kind,'action',x.action,'subject',x.subject,'tenantId',x.tenant_id,'actorId',x.actor_id,'note',x.note) ORDER BY x.at DESC,x.kind,x.subject)
  FROM (SELECT * FROM (
   SELECT e.created_at AS at,'artwork'::text AS kind,e.action,e.asset_kind||':'||e.asset_id::text AS subject,e.tenant_id,e.actor_id,e.reason AS note FROM public.mp_artwork_governance_events e
   UNION ALL SELECT a.approved_at,'delivery-approval','approve',a.rendition_id::text,a.tenant_id,a.approved_by,a.reason FROM public.mp_artwork_delivery_approvals a
   UNION ALL SELECT a.revoked_at,'delivery-approval','revoke',a.rendition_id::text,a.tenant_id,a.revoked_by,a.revoked_reason FROM public.mp_artwork_delivery_approvals a WHERE a.revoked_at IS NOT NULL
   UNION ALL SELECT d.decided_at,'vehicle-photograph',d.decision,p.id::text,p.tenant_id,d.decided_by,d.evidence_ref FROM public.mp_vehicle_photograph_decisions d JOIN public.mp_vehicle_photographs p ON p.id=d.photograph_id
   UNION ALL SELECT v.verified_at,'digest-verification',v.verdict,v.sha256,NULL,v.verified_by,v.evidence_ref FROM public.mp_artwork_digest_verifications v
   UNION ALL SELECT e.reviewed_at,'camera-evidence',e.status,e.camera_profile||' r'||e.revision::text,NULL,e.reviewed_by,e.evidence_ref FROM public.mp_composition_camera_evidence e WHERE e.reviewed_at IS NOT NULL
   UNION ALL SELECT a.approved_at,'generation-authorization','approve:'||a.approval_mode,a.authorization_id::text,NULL,a.approved_by,NULL FROM public.mp_generation_authorization_approvals a
  ) u ORDER BY u.at DESC LIMIT 500) x),'[]'::jsonb);
END $$;

-- Generation status and money, only from stored records. A NULL amount is "not recorded": it is not zero. The queue is
-- platform-wide, so no generation cost is recorded for any rooftop.
CREATE OR REPLACE FUNCTION public.mp_admin_generation_history() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); c record;
BEGIN
 SELECT * INTO c FROM public.mp_generation_control WHERE singleton;
 RETURN jsonb_build_object('asOf',statement_timestamp(),
  'control',jsonb_build_object('mode',c.mode,'emergencyStop',c.emergency_stop),
  'jobsByState',(SELECT coalesce(jsonb_object_agg(s.state,s.n),'{}'::jsonb) FROM (SELECT state,count(*) AS n FROM public.mp_generation_jobs GROUP BY state) s),
  'jobCount',(SELECT count(*) FROM public.mp_generation_jobs),
  'jobs',coalesce((SELECT jsonb_agg(jsonb_build_object('id',j.id,'oem',j.oem,'provider',j.provider,'model',j.model,'state',j.state,'attempt',j.attempt,'createdAt',j.created_at,
     'lastError',j.last_error,'resultSha256',j.result_sha,'authorizationId',j.authorization_id,
     'estimateCents',j.estimate_cents,'reservedCents',j.reserved_cents,'actualCents',j.actual_cents,
     'providerCharge',(SELECT jsonb_build_object('cents',p.cents,'chargeId',p.charge_id,'recordedAt',p.recorded_at) FROM public.mp_generation_provider_charges p WHERE p.dispatch_key=j.dispatch_key),
     'events',coalesce((SELECT jsonb_agg(jsonb_build_object('kind',e.kind,'actor',e.actor,'at',e.created_at) ORDER BY e.seq) FROM public.mp_generation_events e WHERE e.job_id=j.id),'[]'::jsonb))
    ORDER BY j.created_at DESC,j.id)
   FROM (SELECT * FROM public.mp_generation_jobs ORDER BY created_at DESC,id LIMIT 200) j),'[]'::jsonb),
  'authorizations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'status',a.status,'oems',to_jsonb(a.oems),'maxJobs',a.max_jobs,'usedJobs',a.used_jobs,
     'maxTotalCents',a.max_total_cents,'reservedCents',a.reserved_cents,'settledCents',a.settled_cents,'createdAt',a.created_at,'expiresAt',a.expires_at,'reason',a.reason,
     'approval',(SELECT jsonb_build_object('mode',p.approval_mode,'approvedBy',p.approved_by,'approvedAt',p.approved_at) FROM public.mp_generation_authorization_approvals p WHERE p.authorization_id=a.id))
    ORDER BY a.created_at DESC,a.id) FROM public.mp_generation_authorizations a),'[]'::jsonb),
  'budgets',coalesce((SELECT jsonb_agg(jsonb_build_object('periodStart',b.period_start,'capCents',b.cap_cents,'reservedCents',b.reserved_cents,'settledCents',b.settled_cents,'frozen',b.frozen) ORDER BY b.period_start DESC)
    FROM public.mp_generation_budget b),'[]'::jsonb),
  'rooftopMediaBudgets',coalesce((SELECT jsonb_agg(jsonb_build_object('tenantId',b.tenant_id,'storeId',b.store_id,'periodStart',b.period_start,'capCents',b.cap_cents,'reservedCents',b.reserved_cents,'settledCents',b.settled_cents,'enabled',b.enabled,'frozen',b.frozen)
     ORDER BY b.period_start DESC,b.store_id) FROM public.mp_media_budgets b),'[]'::jsonb),
  'perRooftopGenerationCost',jsonb_build_object('recorded',false,'reason','The generation queue records no rooftop.'));
END $$;

-- 7. Records are append-only; an assignment can be revoked once. Explicit grants. --------------------------------------
CREATE OR REPLACE FUNCTION public.mp_admin_system_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='UPDATE' AND TG_TABLE_NAME='mp_admin_scope_assignments' THEN
  IF to_jsonb(OLD)->>'revoked_at' IS NULL AND to_jsonb(NEW)->>'revoked_at' IS NOT NULL
   AND to_jsonb(OLD)-'revoked_by'-'revoked_at'-'revoked_reason'=to_jsonb(NEW)-'revoked_by'-'revoked_at'-'revoked_reason' THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION '% is append-only',TG_TABLE_NAME USING ERRCODE='42501';
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['mp_admin_scope_assignments','mp_media_settings_history'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS mp_admin_system_guard ON public.%I',t);
  EXECUTE format('CREATE TRIGGER mp_admin_system_guard BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.mp_admin_system_guard()',t);
  EXECUTE format('DROP TRIGGER IF EXISTS mp_admin_system_no_truncate ON public.%I',t);
  EXECUTE format('CREATE TRIGGER mp_admin_system_no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.mp_admin_system_guard()',t);
 END LOOP;
END $$;

DO $$
DECLARE f text; r text; t text;
 tables text[]:=ARRAY['mp_admin_scope_assignments','mp_group_media_settings','mp_store_media_overrides','mp_media_settings_history'];
 internal text[]:=ARRAY['mp_admin_member_scope(uuid,uuid,uuid)','mp_store_override_mirror()','mp_media_resolved_settings(uuid,uuid)','mp_media_clamped_settings(uuid,uuid)',
  'mp_media_platform_policy_guard()','mp_media_settings_check(jsonb)','mp_media_settings_document(jsonb)','mp_media_settings_history_json(uuid,uuid)','mp_artwork_digest_revoked(uuid,text)',
  'mp_artwork_asset_revoked(uuid,text,uuid,text)','mp_revoked_digest_guard()','mp_artwork_verifier_guard()','mp_admin_system_guard()','mp_dealer_studio_limits(uuid,uuid)','mp_dealer_studio_limits_base(uuid,uuid)',
  'mp_dealer_admin_member_candidate(uuid,uuid,uuid)','mp_dealer_studio_access(uuid)','mp_media_control_context_candidate(uuid,uuid,uuid,text)'];
 people text[]:=ARRAY['mp_admin_assign_scope(uuid,uuid,text,uuid,text)','mp_admin_revoke_scope(uuid,text)','mp_admin_scope_assignments_read()','mp_media_scope()',
  'mp_save_group_media_settings(uuid,bigint,jsonb,text)','mp_save_store_media_settings(uuid,bigint,jsonb,text)','mp_group_media_settings_read(uuid)','mp_effective_media_settings(uuid)',
  'mp_admin_approve_composition_delivery(uuid,uuid,text,text,text,text,text[],text)','mp_admin_artwork_controls()','mp_admin_delivery_candidates()','mp_admin_vehicle_photographs()',
  'mp_admin_calibration_provenance()','mp_reviewer_queue()','mp_admin_approval_history()','mp_admin_generation_history()'];
BEGIN
 FOREACH t IN ARRAY tables LOOP EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t); EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t); END LOOP;
 FOREACH f IN ARRAY internal||people LOOP EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC',f); END LOOP;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  CONTINUE WHEN NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r);
  FOREACH t IN ARRAY tables LOOP EXECUTE format('REVOKE ALL ON public.%I FROM %I',t,r); END LOOP;
  FOREACH f IN ARRAY internal||people LOOP EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I',f,r); END LOOP;
 END LOOP;
 -- Each checks its caller itself.
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
  FOREACH f IN ARRAY people LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated',f); END LOOP;
 END IF;
END $$;

COMMIT;
NOTIFY pgrst, 'reload schema';
