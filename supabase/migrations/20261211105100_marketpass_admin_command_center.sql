-- Super Admin Image Intelligence Command Center: platform policy, rooftop
-- privileges, per-rooftop family enablement and the read projections.
-- Candidate; disposable databases only until release is approved. Replay-safe.
--
-- Builds on the existing control registry (20261210116700) and its audited CAS
-- transactions (20261210116800): every platform and rooftop flag change still
-- goes through mp_set_platform_media_controls_candidate /
-- mp_set_rooftop_media_controls_candidate, which audit to mp_media_control_audit.
-- The wrappers here add the Super Admin check for authenticated callers, the
-- activation locks of this build, the emergency shutdown, the rooftop privilege
-- state and the family fences. Everything else is audited append-only in
-- mp_media_admin_audit.
--
-- Activation locks (constants in code, not rows): paid generation and platform
-- delivery cannot be turned ON through any function here. Turning them off is
-- always allowed. The shared snapshot hero-null publication gate is untouched.
--
-- Lock order everywhere: platform policy, platform control, dealer store,
-- rooftop privilege, rooftop control, dealer preferences.
BEGIN;

DO $$ BEGIN
 IF to_regprocedure('public.mp_set_platform_media_controls_candidate(bigint,jsonb,text)') IS NULL
  OR to_regprocedure('public.mp_set_rooftop_media_controls_candidate(uuid,uuid,bigint,bigint,jsonb,text)') IS NULL
  OR to_regclass('public.mp_image_family_channels') IS NULL OR to_regclass('public.app_entitlements') IS NULL THEN
  RAISE EXCEPTION 'requires the MarketPASS chain through 20261211105000';
 END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.mp_media_platform_policy (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 revision bigint NOT NULL DEFAULT 0 CHECK (revision>=0),
 emergency_shutdown boolean NOT NULL DEFAULT false,
 authorized_channels text[] NOT NULL DEFAULT ARRAY[]::text[] CHECK (array_position(authorized_channels,NULL) IS NULL AND cardinality(authorized_channels)<=16),
 condition_new boolean NOT NULL DEFAULT false,
 condition_used boolean NOT NULL DEFAULT false,
 condition_cpo boolean NOT NULL DEFAULT false,
 default_new_mode text NOT NULL DEFAULT 'original' CHECK (default_new_mode IN ('original','factory')),
 default_used_mode text NOT NULL DEFAULT 'original' CHECK (default_used_mode IN ('original','actual-enhanced','representative','intelligent')),
 default_cpo_mode text NOT NULL DEFAULT 'original' CHECK (default_cpo_mode IN ('original','actual-enhanced','representative','intelligent')),
 default_season_mode text NOT NULL DEFAULT 'year-round' CHECK (default_season_mode IN ('year-round','automatic'))
);
INSERT INTO public.mp_media_platform_policy(singleton) VALUES(true) ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.mp_media_rooftop_privilege (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
 store_id uuid NOT NULL REFERENCES public.dealer_stores(id) ON DELETE RESTRICT,
 status text NOT NULL CHECK (status IN ('granted','suspended','revoked')),
 revision bigint NOT NULL CHECK (revision>=1),
 cinematic boolean NOT NULL DEFAULT false,
 retail_inventory boolean NOT NULL DEFAULT false,
 held_flags jsonb,
 updated_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,store_id),
 CHECK (status='granted' OR NOT (cinematic OR retail_inventory)),
 CHECK (held_flags IS NULL OR status='suspended')
);

CREATE TABLE IF NOT EXISTS public.mp_media_admin_audit (
 seq bigserial PRIMARY KEY,
 scope text NOT NULL CHECK (scope IN ('platform-policy','emergency-shutdown','rooftop-privilege','rooftop-families','artwork','dealer-studio')),
 tenant_id uuid, store_id uuid,
 subject text,
 revision bigint,
 actor_id uuid NOT NULL,
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 256),
 before_state jsonb,
 after_state jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS mp_media_admin_audit_scope ON public.mp_media_admin_audit(scope,created_at DESC);

CREATE OR REPLACE FUNCTION public.mp_media_admin_audit_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION '% is append-only',TG_TABLE_NAME USING ERRCODE='42501'; END $$;
DROP TRIGGER IF EXISTS mp_media_admin_audit_append_only ON public.mp_media_admin_audit;
CREATE TRIGGER mp_media_admin_audit_append_only BEFORE UPDATE OR DELETE ON public.mp_media_admin_audit
 FOR EACH ROW EXECUTE FUNCTION public.mp_media_admin_audit_append_only();
DROP TRIGGER IF EXISTS mp_media_admin_audit_no_truncate ON public.mp_media_admin_audit;
CREATE TRIGGER mp_media_admin_audit_no_truncate BEFORE TRUNCATE ON public.mp_media_admin_audit
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only();

-- Super Admin: the platform-admin check of 20261210116700/116800/117600.
CREATE OR REPLACE FUNCTION public.mp_admin_require_super() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid());
BEGIN
 IF v_actor IS NULL OR public.has_role(v_actor,'admin'::public.app_role) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'not authorized' USING ERRCODE='42501';
 END IF;
 RETURN v_actor;
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_activation_locked(p_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$ SELECT p_key IN ('paid_generation','delivery') $$;

CREATE OR REPLACE FUNCTION public.mp_admin_check_reason(p_reason text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 256 THEN
  RAISE EXCEPTION 'a reason of 1 to 256 characters is required' USING ERRCODE='22023';
 END IF;
 RETURN btrim(p_reason);
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_rooftop_flag_keys() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT ARRAY['enabled','preparation','paid_generation','geographic','seasonal','marketpass','customer_room','website_inventory',
  'inventory_feed','my_domain_inventory','marketing','used_enhancement','representative_used','cpo'] $$;

CREATE OR REPLACE FUNCTION public.mp_admin_rooftop_flags(p_tenant uuid,p_store uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT to_jsonb(r)-ARRAY['tenant_id','store_id','revision'] FROM public.mp_media_rooftop_control r
  WHERE r.tenant_id=p_tenant AND r.store_id=p_store),
  (SELECT jsonb_object_agg(k,false) FROM unnest(public.mp_admin_rooftop_flag_keys()) k)) $$;

-- Channels a rooftop is effectively authorized on right now: platform on and
-- not shut down, platform delivery, the channel globally authorized, the store
-- active and subscribed, the rooftop privilege granted with the channel's
-- family enabled, and the rooftop's own channel flag.
CREATE OR REPLACE FUNCTION public.mp_rooftop_allowed_channels(p_tenant uuid,p_store uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(array_agg(c.channel ORDER BY c.sort_order),ARRAY[]::text[])
 FROM public.mp_image_family_channels c
 JOIN public.mp_media_platform_control g ON g.singleton
 JOIN public.mp_media_platform_policy y ON y.singleton
 JOIN public.dealer_stores d ON d.id=p_store AND d.tenant_id=p_tenant
 JOIN public.mp_media_rooftop_privilege v ON v.tenant_id=p_tenant AND v.store_id=p_store
 JOIN public.mp_media_rooftop_control r ON r.tenant_id=p_tenant AND r.store_id=p_store
 WHERE g.enabled AND g.delivery AND NOT y.emergency_shutdown AND c.channel=ANY(y.authorized_channels)
  AND d.status='active' AND d.subscription_status='subscribed' AND v.status='granted' AND r.enabled
  AND CASE c.family WHEN 'cinematic' THEN v.cinematic ELSE v.retail_inventory END
  AND CASE c.channel
   WHEN 'marketpass' THEN r.marketpass WHEN 'customer-room' THEN r.customer_room
   WHEN 'website-vdp' THEN r.website_inventory WHEN 'website-srp' THEN r.website_inventory
   WHEN 'inventory-feed' THEN r.inventory_feed WHEN 'my-domain-inventory' THEN r.my_domain_inventory
   ELSE true END
$$;

-- 1. Platform controls ------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mp_admin_set_platform_controls(p_expected bigint,p_flags jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); y public.mp_media_platform_policy%ROWTYPE;
 g public.mp_media_platform_control%ROWTYPE; k text;
BEGIN
 PERFORM public.mp_admin_check_reason(p_reason);
 IF p_flags IS NULL OR jsonb_typeof(p_flags)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(p_flags))<>4
  OR EXISTS(SELECT 1 FROM unnest(ARRAY['enabled','preparation','paid_generation','delivery']) x(key) WHERE jsonb_typeof(p_flags->x.key) IS DISTINCT FROM 'boolean') THEN
  RAISE EXCEPTION 'invalid flags' USING ERRCODE='22023';
 END IF;
 SELECT * INTO y FROM public.mp_media_platform_policy WHERE singleton FOR UPDATE;
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton FOR UPDATE;
 IF NOT FOUND OR g.revision<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 FOREACH k IN ARRAY ARRAY['enabled','preparation','paid_generation','delivery'] LOOP
  IF (p_flags->>k)::boolean AND NOT (to_jsonb(g)->>k)::boolean THEN
   IF public.mp_admin_activation_locked(k) THEN
    RAISE EXCEPTION 'locked in this build: % cannot be turned on',replace(k,'_',' ') USING ERRCODE='42501';
   END IF;
   IF y.emergency_shutdown THEN RAISE EXCEPTION 'emergency shutdown is engaged' USING ERRCODE='42501'; END IF;
  END IF;
 END LOOP;
 RETURN public.mp_set_platform_media_controls_candidate(p_expected,p_flags,p_reason);
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_set_platform_policy(p_expected bigint,p_policy jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
 y public.mp_media_platform_policy%ROWTYPE; n public.mp_media_platform_policy%ROWTYPE; ch text[]; c jsonb; d jsonb;
BEGIN
 IF p_policy IS NULL OR jsonb_typeof(p_policy)<>'object' OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_policy) k)<>ARRAY['channels','conditions','defaults']
  OR jsonb_typeof(p_policy->'channels')<>'array' OR jsonb_typeof(p_policy->'conditions')<>'object' OR jsonb_typeof(p_policy->'defaults')<>'object' THEN
  RAISE EXCEPTION 'invalid policy' USING ERRCODE='22023';
 END IF;
 c:=p_policy->'conditions'; d:=p_policy->'defaults';
 IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(c) k)<>ARRAY['cpo','new','used']
  OR EXISTS(SELECT 1 FROM jsonb_each(c) e WHERE jsonb_typeof(e.value)<>'boolean')
  OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(d) k)<>ARRAY['cpoMode','newMode','seasonMode','usedMode']
  OR NOT (d->>'newMode' IN ('original','factory')) OR NOT (d->>'usedMode' IN ('original','actual-enhanced','representative','intelligent'))
  OR NOT (d->>'cpoMode' IN ('original','actual-enhanced','representative','intelligent')) OR NOT (d->>'seasonMode' IN ('year-round','automatic'))
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_policy->'channels') e WHERE jsonb_typeof(e)<>'string') THEN
  RAISE EXCEPTION 'invalid policy' USING ERRCODE='22023';
 END IF;
 SELECT coalesce(array_agg(DISTINCT e ORDER BY e),ARRAY[]::text[]) INTO ch FROM jsonb_array_elements_text(p_policy->'channels') e;
 IF cardinality(ch)<>jsonb_array_length(p_policy->'channels')
  OR EXISTS(SELECT 1 FROM unnest(ch) x WHERE NOT EXISTS(SELECT 1 FROM public.mp_image_family_channels f WHERE f.channel=x)) THEN
  RAISE EXCEPTION 'invalid or duplicate channel' USING ERRCODE='22023';
 END IF;
 IF (d->>'newMode'<>'original' AND NOT (c->>'new')::boolean) OR (d->>'usedMode'<>'original' AND NOT (c->>'used')::boolean)
  OR (d->>'cpoMode'<>'original' AND NOT (c->>'cpo')::boolean) THEN
  RAISE EXCEPTION 'a default cannot exceed the condition policy' USING ERRCODE='22023';
 END IF;
 SELECT * INTO y FROM public.mp_media_platform_policy WHERE singleton FOR UPDATE;
 IF y.revision<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 IF y.authorized_channels=ch AND y.condition_new=(c->>'new')::boolean AND y.condition_used=(c->>'used')::boolean AND y.condition_cpo=(c->>'cpo')::boolean
  AND y.default_new_mode=d->>'newMode' AND y.default_used_mode=d->>'usedMode' AND y.default_cpo_mode=d->>'cpoMode' AND y.default_season_mode=d->>'seasonMode' THEN
  RETURN jsonb_build_object('changed',false,'revision',y.revision::text);
 END IF;
 UPDATE public.mp_media_platform_policy SET revision=y.revision+1,authorized_channels=ch,condition_new=(c->>'new')::boolean,
  condition_used=(c->>'used')::boolean,condition_cpo=(c->>'cpo')::boolean,default_new_mode=d->>'newMode',default_used_mode=d->>'usedMode',
  default_cpo_mode=d->>'cpoMode',default_season_mode=d->>'seasonMode'
 WHERE singleton RETURNING * INTO n;
 INSERT INTO public.mp_media_admin_audit(scope,revision,actor_id,reason,before_state,after_state)
 VALUES('platform-policy',n.revision,v_actor,v_reason,to_jsonb(y),to_jsonb(n));
 RETURN jsonb_build_object('changed',true,'revision',n.revision::text);
END $$;

-- Engaging turns every platform control off in the same transaction (audited
-- by the 116800 transaction). Disengaging only clears the shutdown: nothing is
-- re-enabled automatically.
CREATE OR REPLACE FUNCTION public.mp_admin_emergency_shutdown(p_expected_policy bigint,p_engage boolean,p_confirm text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
 y public.mp_media_platform_policy%ROWTYPE; n public.mp_media_platform_policy%ROWTYPE; g public.mp_media_platform_control%ROWTYPE; r jsonb;
BEGIN
 IF p_engage IS NULL THEN RAISE EXCEPTION 'invalid request' USING ERRCODE='22023'; END IF;
 IF p_engage AND p_confirm IS DISTINCT FROM 'SHUTDOWN' THEN RAISE EXCEPTION 'type SHUTDOWN to confirm' USING ERRCODE='22023'; END IF;
 SELECT * INTO y FROM public.mp_media_platform_policy WHERE singleton FOR UPDATE;
 IF y.revision<>p_expected_policy THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton FOR UPDATE;
 IF y.emergency_shutdown=p_engage THEN
  RETURN jsonb_build_object('changed',false,'revision',y.revision::text,'platformRevision',g.revision::text);
 END IF;
 UPDATE public.mp_media_platform_policy SET revision=y.revision+1,emergency_shutdown=p_engage WHERE singleton RETURNING * INTO n;
 INSERT INTO public.mp_media_admin_audit(scope,revision,actor_id,reason,before_state,after_state)
 VALUES('emergency-shutdown',n.revision,v_actor,v_reason,to_jsonb(y),to_jsonb(n));
 IF p_engage AND (g.enabled OR g.preparation OR g.paid_generation OR g.delivery) THEN
  r:=public.mp_set_platform_media_controls_candidate(g.revision,
   '{"enabled":false,"preparation":false,"paid_generation":false,"delivery":false}'::jsonb,'Emergency shutdown: '||v_reason);
  SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton;
 END IF;
 RETURN jsonb_build_object('changed',true,'revision',n.revision::text,'platformRevision',g.revision::text,'engaged',p_engage);
END $$;

-- 2. Rooftop privileges -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mp_admin_zero_rooftop(p_tenant uuid,p_store uuid,p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g public.mp_media_platform_control%ROWTYPE; r public.mp_media_rooftop_control%ROWTYPE;
BEGIN
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton FOR UPDATE;
 SELECT * INTO r FROM public.mp_media_rooftop_control WHERE tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF FOUND AND r.enabled THEN
  PERFORM public.mp_set_rooftop_media_controls_candidate(p_tenant,p_store,g.revision,r.revision,
   (SELECT jsonb_object_agg(k,false) FROM unnest(public.mp_admin_rooftop_flag_keys()) k),p_reason);
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_set_rooftop_privilege(p_tenant uuid,p_store uuid,p_expected bigint,p_action text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
 o public.mp_media_rooftop_privilege%ROWTYPE; n public.mp_media_rooftop_privilege%ROWTYPE; have boolean; held jsonb;
BEGIN
 IF p_tenant IS NULL OR p_store IS NULL OR p_expected IS NULL OR p_expected<0 OR p_action IS NULL OR p_action NOT IN ('grant','suspend','revoke') THEN
  RAISE EXCEPTION 'invalid request' USING ERRCODE='22023';
 END IF;
 PERFORM 1 FROM public.mp_media_platform_control WHERE singleton FOR UPDATE;
 PERFORM 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=p_tenant FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid rooftop scope' USING ERRCODE='22023'; END IF;
 SELECT * INTO o FROM public.mp_media_rooftop_privilege WHERE tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 have:=FOUND;
 IF (NOT have AND p_expected<>0) OR (have AND o.revision<>p_expected) THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 IF (p_action='grant' AND have AND o.status='granted') OR (p_action='revoke' AND have AND o.status='revoked') OR (p_action='suspend' AND have AND o.status='suspended') THEN
  RETURN jsonb_build_object('changed',false,'revision',o.revision::text,'status',o.status);
 END IF;
 IF p_action='suspend' AND (NOT have OR o.status<>'granted') THEN
  RAISE EXCEPTION 'only a granted rooftop can be suspended' USING ERRCODE='22023';
 END IF;
 IF p_action='revoke' AND NOT have THEN RAISE EXCEPTION 'nothing to revoke' USING ERRCODE='22023'; END IF;
 IF p_action='suspend' THEN
  held:=public.mp_admin_rooftop_flags(p_tenant,p_store)||jsonb_build_object('cinematic',o.cinematic,'retail_inventory',o.retail_inventory);
 END IF;
 IF p_action IN ('suspend','revoke') THEN
  PERFORM public.mp_admin_zero_rooftop(p_tenant,p_store,initcap(p_action)||': '||v_reason);
 END IF;
 IF have THEN
  UPDATE public.mp_media_rooftop_privilege SET status=CASE p_action WHEN 'grant' THEN 'granted' WHEN 'suspend' THEN 'suspended' ELSE 'revoked' END,
   revision=o.revision+1,cinematic=false,retail_inventory=false,held_flags=held,updated_by=v_actor,updated_at=clock_timestamp()
  WHERE tenant_id=p_tenant AND store_id=p_store RETURNING * INTO n;
 ELSE
  INSERT INTO public.mp_media_rooftop_privilege(tenant_id,store_id,status,revision,updated_by)
  VALUES(p_tenant,p_store,'granted',1,v_actor) RETURNING * INTO n;
 END IF;
 INSERT INTO public.mp_media_admin_audit(scope,tenant_id,store_id,subject,revision,actor_id,reason,before_state,after_state)
 VALUES('rooftop-privilege',p_tenant,p_store,p_action,n.revision,v_actor,v_reason,CASE WHEN have THEN to_jsonb(o) END,to_jsonb(n));
 RETURN jsonb_build_object('changed',true,'revision',n.revision::text,'status',n.status);
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_set_rooftop_families(p_tenant uuid,p_store uuid,p_expected bigint,p_cinematic boolean,p_retail boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
 o public.mp_media_rooftop_privilege%ROWTYPE; n public.mp_media_rooftop_privilege%ROWTYPE;
BEGIN
 IF p_tenant IS NULL OR p_store IS NULL OR p_expected IS NULL OR p_cinematic IS NULL OR p_retail IS NULL THEN
  RAISE EXCEPTION 'invalid request' USING ERRCODE='22023';
 END IF;
 PERFORM 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=p_tenant FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid rooftop scope' USING ERRCODE='22023'; END IF;
 SELECT * INTO o FROM public.mp_media_rooftop_privilege WHERE tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND OR o.revision<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 IF o.status<>'granted' AND (p_cinematic OR p_retail) THEN RAISE EXCEPTION 'rooftop privilege is %',o.status USING ERRCODE='42501'; END IF;
 IF o.cinematic=p_cinematic AND o.retail_inventory=p_retail THEN RETURN jsonb_build_object('changed',false,'revision',o.revision::text); END IF;
 UPDATE public.mp_media_rooftop_privilege SET revision=o.revision+1,cinematic=p_cinematic,retail_inventory=p_retail,updated_by=v_actor,updated_at=clock_timestamp()
 WHERE tenant_id=p_tenant AND store_id=p_store RETURNING * INTO n;
 INSERT INTO public.mp_media_admin_audit(scope,tenant_id,store_id,subject,revision,actor_id,reason,before_state,after_state)
 VALUES('rooftop-families',p_tenant,p_store,'families',n.revision,v_actor,v_reason,to_jsonb(o),to_jsonb(n));
 RETURN jsonb_build_object('changed',true,'revision',n.revision::text);
END $$;

-- Rooftop control flags through the 116800 transaction, fenced by the privilege,
-- the family enablement, the global channel policy and the activation locks.
CREATE OR REPLACE FUNCTION public.mp_admin_set_rooftop_controls(p_tenant uuid,p_store uuid,p_platform_expected bigint,p_expected bigint,p_flags jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); y public.mp_media_platform_policy%ROWTYPE;
 v public.mp_media_rooftop_privilege%ROWTYPE; old jsonb; k text; newly text[]:=ARRAY[]::text[];
BEGIN
 PERFORM public.mp_admin_check_reason(p_reason);
 IF p_tenant IS NULL OR p_store IS NULL OR p_flags IS NULL OR jsonb_typeof(p_flags)<>'object'
  OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(p_flags) x)<>(SELECT array_agg(x ORDER BY x) FROM unnest(public.mp_admin_rooftop_flag_keys()) x)
  OR EXISTS(SELECT 1 FROM jsonb_each(p_flags) e WHERE jsonb_typeof(e.value)<>'boolean') THEN
  RAISE EXCEPTION 'invalid flags' USING ERRCODE='22023';
 END IF;
 SELECT * INTO y FROM public.mp_media_platform_policy WHERE singleton FOR UPDATE;
 PERFORM 1 FROM public.mp_media_platform_control WHERE singleton FOR UPDATE;
 PERFORM 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=p_tenant FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid rooftop scope' USING ERRCODE='22023'; END IF;
 SELECT * INTO v FROM public.mp_media_rooftop_privilege WHERE tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 old:=public.mp_admin_rooftop_flags(p_tenant,p_store);
 FOREACH k IN ARRAY public.mp_admin_rooftop_flag_keys() LOOP
  IF (p_flags->>k)::boolean AND NOT (old->>k)::boolean THEN newly:=newly||k; END IF;
 END LOOP;
 IF cardinality(newly)>0 THEN
  IF v.status IS DISTINCT FROM 'granted' THEN RAISE EXCEPTION 'rooftop privilege is %',coalesce(v.status,'not granted') USING ERRCODE='42501'; END IF;
  IF y.emergency_shutdown THEN RAISE EXCEPTION 'emergency shutdown is engaged' USING ERRCODE='42501'; END IF;
  IF 'paid_generation'=ANY(newly) THEN RAISE EXCEPTION 'locked in this build: paid generation cannot be turned on' USING ERRCODE='42501'; END IF;
  IF 'marketing'=ANY(newly) THEN RAISE EXCEPTION 'marketing channels are outside the governed image families' USING ERRCODE='42501'; END IF;
  IF (('marketpass'=ANY(newly) OR 'customer_room'=ANY(newly)) AND NOT v.cinematic)
   OR (('website_inventory'=ANY(newly) OR 'inventory_feed'=ANY(newly) OR 'my_domain_inventory'=ANY(newly)) AND NOT v.retail_inventory) THEN
   RAISE EXCEPTION 'image family not enabled for this rooftop' USING ERRCODE='42501';
  END IF;
  IF ('marketpass'=ANY(newly) AND NOT 'marketpass'=ANY(y.authorized_channels))
   OR ('customer_room'=ANY(newly) AND NOT 'customer-room'=ANY(y.authorized_channels))
   OR ('website_inventory'=ANY(newly) AND NOT (y.authorized_channels && ARRAY['website-vdp','website-srp']))
   OR ('inventory_feed'=ANY(newly) AND NOT 'inventory-feed'=ANY(y.authorized_channels))
   OR ('my_domain_inventory'=ANY(newly) AND NOT 'my-domain-inventory'=ANY(y.authorized_channels)) THEN
   RAISE EXCEPTION 'channel not authorized by the platform policy' USING ERRCODE='42501';
  END IF;
  IF ('cpo'=ANY(newly) AND NOT y.condition_cpo) OR (('used_enhancement'=ANY(newly) OR 'representative_used'=ANY(newly)) AND NOT y.condition_used) THEN
   RAISE EXCEPTION 'vehicle condition not authorized by the platform policy' USING ERRCODE='42501';
  END IF;
 END IF;
 RETURN public.mp_set_rooftop_media_controls_candidate(p_tenant,p_store,p_platform_expected,p_expected,p_flags,p_reason);
END $$;

-- 3. Projections -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mp_admin_command_center() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); g public.mp_media_platform_control%ROWTYPE; y public.mp_media_platform_policy%ROWTYPE;
BEGIN
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton;
 SELECT * INTO y FROM public.mp_media_platform_policy WHERE singleton;
 RETURN jsonb_build_object('schemaVersion',1,'asOf',statement_timestamp(),
  'platform',jsonb_build_object('revision',g.revision::text,'enabled',g.enabled,'preparation',g.preparation,'paidGeneration',g.paid_generation,'delivery',g.delivery,
   'locks',jsonb_build_object('paidGeneration',public.mp_admin_activation_locked('paid_generation'),'delivery',public.mp_admin_activation_locked('delivery'))),
  'policy',jsonb_build_object('revision',y.revision::text,'emergencyShutdown',y.emergency_shutdown,'channels',to_jsonb(y.authorized_channels),
   'conditions',jsonb_build_object('new',y.condition_new,'used',y.condition_used,'cpo',y.condition_cpo),
   'defaults',jsonb_build_object('newMode',y.default_new_mode,'usedMode',y.default_used_mode,'cpoMode',y.default_cpo_mode,'seasonMode',y.default_season_mode)),
  'families',(SELECT jsonb_agg(jsonb_build_object('family',f.family,'label',f.label,'catalogFamily',f.catalog_family) ORDER BY f.family) FROM public.mp_image_families f),
  'channels',(SELECT jsonb_agg(jsonb_build_object('channel',c.channel,'family',c.family,'label',c.label) ORDER BY c.sort_order) FROM public.mp_image_family_channels c),
  'publicationGate','closed',
  'recentAudit',coalesce((SELECT jsonb_agg(a ORDER BY a->>'at' DESC) FROM (
    SELECT jsonb_build_object('scope',x.scope,'subject',x.subject,'storeId',x.store_id,'revision',x.revision::text,'reason',x.reason,'at',x.created_at) a
    FROM public.mp_media_admin_audit x ORDER BY x.seq DESC LIMIT 20) s),'[]'::jsonb)
  ||coalesce((SELECT jsonb_agg(a) FROM (
    SELECT jsonb_build_object('scope',c.scope||'-controls','subject',NULL,'storeId',c.store_id,'revision',c.revision::text,'reason',c.reason,'at',c.created_at) a
    FROM public.mp_media_control_audit c ORDER BY c.created_at DESC LIMIT 20) s),'[]'::jsonb));
END $$;

-- Every figure here has a source; a figure without one is NULL ("Unknown").
-- OEM is NULL: no authoritative per-rooftop OEM column exists yet.
CREATE OR REPLACE FUNCTION public.mp_admin_rooftops() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); g public.mp_media_platform_control%ROWTYPE; y public.mp_media_platform_policy%ROWTYPE;
BEGIN
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton;
 SELECT * INTO y FROM public.mp_media_platform_policy WHERE singleton;
 RETURN coalesce((SELECT jsonb_agg(row ORDER BY row->>'name',row->>'storeId') FROM (
  SELECT jsonb_build_object(
   'tenantId',d.tenant_id,'storeId',d.id,'name',d.display_name,'oem',NULL,
   'storeStatus',d.status,'subscriptionStatus',d.subscription_status,
   'entitlementStatus',(SELECT CASE WHEN count(*)=1 THEN min(e.status) END FROM public.app_entitlements e WHERE e.tenant_id=d.tenant_id AND e.app_slug='autolabels'),
   'climate',jsonb_build_object('status',c.climate_status,'region',c.region,'timezone',c.timezone,'stateCode',c.state_code,
     'latitude',c.latitude,'longitude',c.longitude,'season',c.current_season,'revision',c.revision,'verifiedAt',c.verified_at,'evidenceSource',c.evidence_source),
   'privilege',CASE WHEN v.tenant_id IS NULL THEN jsonb_build_object('status','none','revision','0','cinematic',false,'retailInventory',false,'heldFlags',NULL)
     ELSE jsonb_build_object('status',v.status,'revision',v.revision::text,'cinematic',v.cinematic,'retailInventory',v.retail_inventory,'heldFlags',v.held_flags) END,
   'controls',CASE WHEN r.tenant_id IS NULL THEN NULL ELSE (to_jsonb(r)-ARRAY['tenant_id','store_id'])||jsonb_build_object('revision',r.revision::text) END,
   'platformRevision',g.revision::text,
   'allowedChannels',to_jsonb(public.mp_rooftop_allowed_channels(d.tenant_id,d.id)),
   'activeInventory',k.active,
   'verifiedCoverage',k.covered,
   'missingArtwork',k.active-k.covered,
   'pendingApprovals',k.pending,
   'activeDelivery',k.delivering,
   'conflicts',to_jsonb(array_remove(ARRAY[
     CASE WHEN p.tenant_id IS NOT NULL AND (p.platform_revision<>g.revision OR r.tenant_id IS NULL OR p.rooftop_revision<>r.revision) THEN 'stale-preferences' END,
     CASE WHEN r.enabled AND coalesce(v.status,'none')<>'granted' THEN 'controls-without-privilege' END,
     CASE WHEN r.seasonal AND c.climate_status<>'verified' THEN 'seasonal-without-verified-climate' END,
     CASE WHEN (r.marketpass AND NOT 'marketpass'=ANY(y.authorized_channels)) OR (r.customer_room AND NOT 'customer-room'=ANY(y.authorized_channels))
       OR (r.inventory_feed AND NOT 'inventory-feed'=ANY(y.authorized_channels)) OR (r.my_domain_inventory AND NOT 'my-domain-inventory'=ANY(y.authorized_channels))
       OR (r.website_inventory AND NOT (y.authorized_channels && ARRAY['website-vdp','website-srp'])) THEN 'channel-not-globally-authorized' END,
     CASE WHEN ((r.marketpass OR r.customer_room) AND NOT coalesce(v.cinematic,false))
       OR ((r.website_inventory OR r.inventory_feed OR r.my_domain_inventory) AND NOT coalesce(v.retail_inventory,false)) THEN 'channel-without-family' END
   ]::text[],NULL)),
   'lastVerifiedAt',c.verified_at) AS row
  FROM public.dealer_stores d
  JOIN public.mp_admin_rooftop_climate(NULL,NULL) c ON c.store_id=d.id AND c.tenant_id=d.tenant_id
  LEFT JOIN public.mp_media_rooftop_privilege v ON v.tenant_id=d.tenant_id AND v.store_id=d.id
  LEFT JOIN public.mp_media_rooftop_control r ON r.tenant_id=d.tenant_id AND r.store_id=d.id
  LEFT JOIN public.mp_dealer_media_preferences p ON p.tenant_id=d.tenant_id AND p.store_id=d.id
  CROSS JOIN LATERAL public.mp_admin_rooftop_counts(d.tenant_id,d.id) k
 ) q),'[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_rooftop_counts(p_tenant uuid,p_store uuid)
RETURNS TABLE(active bigint,covered bigint,pending bigint,delivering bigint,rejected bigint,failed_jobs bigint,
 integrity bigint,quarantined bigint,settled_cents bigint,budget_rows bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH open_stays AS (
  SELECT s.id FROM public.mp_inventory_stays s
  JOIN public.store_inventory i ON i.id=s.inventory_id AND i.store_id=s.store_id AND i.vin=s.vin
  WHERE s.tenant_id=p_tenant AND s.store_id=p_store AND s.closed_at IS NULL AND i.presence='present'
 ), latest AS (
  SELECT DISTINCT ON (d.rendition_id) d.rendition_id,d.decision,d.object_sha
  FROM public.mp_media_review_decisions d WHERE d.tenant_id=p_tenant AND d.rendition_id IS NOT NULL
  ORDER BY d.rendition_id,d.decision_revision DESC
 ), rend AS (
  SELECT r.id,r.object_sha,l.decision,l.object_sha AS reviewed_sha FROM public.mp_media_renditions r
  LEFT JOIN latest l ON l.rendition_id=r.id
  WHERE r.tenant_id=p_tenant AND r.store_id=p_store
 )
 SELECT
  (SELECT count(*) FROM open_stays),
  (SELECT count(*) FROM open_stays o WHERE EXISTS(
    SELECT 1 FROM public.mp_media_delivery_heads h JOIN public.mp_media_delivery_versions v ON v.id=h.version_id
    WHERE h.stay_id=o.id AND h.tenant_id=p_tenant AND v.action IN ('assign','rollback')
     AND public.mp_rendition_approvals_current(p_tenant,v.rendition_id,v.policy_revision))),
  (SELECT count(*) FROM rend WHERE decision IS NULL),
  (SELECT count(*) FROM open_stays o JOIN public.mp_snapshot_state q ON q.stay_id=o.id AND q.ready_sha IS NOT NULL
    JOIN public.mp_snapshot_content sc ON sc.stay_id=q.stay_id AND sc.revision=q.revision AND sc.sha=q.ready_sha
    WHERE jsonb_typeof(sc.body#>'{media,hero}')='object'),
  (SELECT count(*) FROM rend WHERE decision='rejected'),
  (SELECT count(*) FROM public.mp_media_jobs j WHERE j.tenant_id=p_tenant AND j.store_id=p_store AND j.state='failed'),
  (SELECT count(*) FROM rend WHERE decision IS NOT NULL AND reviewed_sha IS DISTINCT FROM object_sha),
  (SELECT count(*) FROM public.mp_media_result_intake x WHERE x.tenant_id=p_tenant AND x.store_id=p_store),
  (SELECT sum(b.settled_cents)::bigint FROM public.mp_media_budgets b WHERE b.tenant_id=p_tenant AND b.store_id=p_store
    AND b.period_start=date_trunc('month',statement_timestamp() AT TIME ZONE 'UTC')::date),
  (SELECT count(*) FROM public.mp_media_budgets b WHERE b.tenant_id=p_tenant AND b.store_id=p_store
    AND b.period_start=date_trunc('month',statement_timestamp() AT TIME ZONE 'UTC')::date)
$$;

-- Diagnostics. Status is exactly one of: Configured, Authorized, Artwork
-- approved, Ready, Delivering, Restricted, Failed, Unknown. Unknown means no
-- evidence at all for the rooftop. Generation cost is NULL without a budget row.
CREATE OR REPLACE FUNCTION public.mp_admin_image_diagnostics() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); g public.mp_media_platform_control%ROWTYPE; y public.mp_media_platform_policy%ROWTYPE; rows jsonb;
BEGIN
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton;
 SELECT * INTO y FROM public.mp_media_platform_policy WHERE singleton;
 SELECT coalesce(jsonb_agg(x ORDER BY x->>'name',x->>'storeId'),'[]'::jsonb) INTO rows FROM (
  SELECT jsonb_build_object('tenantId',d.tenant_id,'storeId',d.id,'name',d.display_name,
   'status',CASE
     WHEN y.emergency_shutdown OR d.status<>'active' OR d.subscription_status<>'subscribed' OR v.status IN ('suspended','revoked') THEN 'Restricted'
     WHEN k.failed_jobs>0 OR k.integrity>0 THEN 'Failed'
     WHEN k.delivering>0 THEN 'Delivering'
     WHEN auth_ok AND k.covered>0 AND c.climate_status='verified' THEN 'Ready'
     WHEN auth_ok AND k.covered>0 THEN 'Artwork approved'
     WHEN auth_ok THEN 'Authorized'
     WHEN v.tenant_id IS NOT NULL OR r.tenant_id IS NOT NULL OR p.tenant_id IS NOT NULL THEN 'Configured'
     ELSE 'Unknown' END,
   'missingImages',k.active-k.covered,'failedAssignments',k.failed_jobs,'rejectedAssets',k.rejected,
   'storageIntegrityProblems',k.integrity,'generationCostCents',CASE WHEN k.budget_rows>0 THEN k.settled_cents::text END,
   'quarantinedResults',k.quarantined,'subscriptionRestricted',d.status<>'active' OR d.subscription_status<>'subscribed') x
  FROM public.dealer_stores d
  JOIN public.mp_admin_rooftop_climate(NULL,NULL) c ON c.store_id=d.id AND c.tenant_id=d.tenant_id
  LEFT JOIN public.mp_media_rooftop_privilege v ON v.tenant_id=d.tenant_id AND v.store_id=d.id
  LEFT JOIN public.mp_media_rooftop_control r ON r.tenant_id=d.tenant_id AND r.store_id=d.id
  LEFT JOIN public.mp_dealer_media_preferences p ON p.tenant_id=d.tenant_id AND p.store_id=d.id
  CROSS JOIN LATERAL public.mp_admin_rooftop_counts(d.tenant_id,d.id) k
  CROSS JOIN LATERAL (SELECT coalesce(v.status='granted' AND g.enabled AND r.enabled AND d.status='active' AND d.subscription_status='subscribed',false) AS auth_ok) a
 ) s;
 RETURN jsonb_build_object('schemaVersion',1,'asOf',statement_timestamp(),'emergencyShutdown',y.emergency_shutdown,'publicationGate','closed',
  'statuses',jsonb_build_array('Configured','Authorized','Artwork approved','Ready','Delivering','Restricted','Failed','Unknown'),
  'rooftops',rows,
  'totals',jsonb_build_object(
   'missingImages',(SELECT sum((e->>'missingImages')::bigint) FROM jsonb_array_elements(rows) e),
   'failedAssignments',(SELECT sum((e->>'failedAssignments')::bigint) FROM jsonb_array_elements(rows) e),
   'rejectedAssets',(SELECT sum((e->>'rejectedAssets')::bigint) FROM jsonb_array_elements(rows) e),
   'storageIntegrityProblems',(SELECT sum((e->>'storageIntegrityProblems')::bigint) FROM jsonb_array_elements(rows) e),
   'generationCostCents',(SELECT sum((e->>'generationCostCents')::bigint)::text FROM jsonb_array_elements(rows) e WHERE e->>'generationCostCents' IS NOT NULL),
   'quarantinedResults',(SELECT sum((e->>'quarantinedResults')::bigint) FROM jsonb_array_elements(rows) e),
   'subscriptionRestrictions',(SELECT count(*) FROM jsonb_array_elements(rows) e WHERE (e->>'subscriptionRestricted')::boolean)));
END $$;

ALTER TABLE public.mp_media_platform_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_media_rooftop_privilege ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_media_admin_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_media_platform_policy,public.mp_media_rooftop_privilege,public.mp_media_admin_audit FROM public,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.mp_media_admin_audit_seq_seq FROM public,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION
 public.mp_media_admin_audit_append_only(),
 public.mp_admin_require_super(),
 public.mp_admin_activation_locked(text),
 public.mp_admin_check_reason(text),
 public.mp_admin_rooftop_flag_keys(),
 public.mp_admin_rooftop_flags(uuid,uuid),
 public.mp_rooftop_allowed_channels(uuid,uuid),
 public.mp_admin_zero_rooftop(uuid,uuid,text),
 public.mp_admin_rooftop_counts(uuid,uuid),
 public.mp_admin_set_platform_controls(bigint,jsonb,text),
 public.mp_admin_set_platform_policy(bigint,jsonb,text),
 public.mp_admin_emergency_shutdown(bigint,boolean,text,text),
 public.mp_admin_set_rooftop_privilege(uuid,uuid,bigint,text,text),
 public.mp_admin_set_rooftop_families(uuid,uuid,bigint,boolean,boolean,text),
 public.mp_admin_set_rooftop_controls(uuid,uuid,bigint,bigint,jsonb,text),
 public.mp_admin_command_center(),
 public.mp_admin_rooftops(),
 public.mp_admin_image_diagnostics()
 FROM public,anon,authenticated,service_role;
-- Each of these checks the caller itself (Super Admin).
GRANT EXECUTE ON FUNCTION
 public.mp_admin_set_platform_controls(bigint,jsonb,text),
 public.mp_admin_set_platform_policy(bigint,jsonb,text),
 public.mp_admin_emergency_shutdown(bigint,boolean,text,text),
 public.mp_admin_set_rooftop_privilege(uuid,uuid,bigint,text,text),
 public.mp_admin_set_rooftop_families(uuid,uuid,bigint,boolean,boolean,text),
 public.mp_admin_set_rooftop_controls(uuid,uuid,bigint,bigint,jsonb,text),
 public.mp_admin_command_center(),
 public.mp_admin_rooftops(),
 public.mp_admin_image_diagnostics()
 TO authenticated;
DO $sbx$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON public.mp_media_platform_policy,public.mp_media_rooftop_privilege,public.mp_media_admin_audit FROM sandbox_exec';
  EXECUTE 'REVOKE ALL ON SEQUENCE public.mp_media_admin_audit_seq_seq FROM sandbox_exec';
 END IF;
END $sbx$;

COMMIT;
NOTIFY pgrst, 'reload schema';
