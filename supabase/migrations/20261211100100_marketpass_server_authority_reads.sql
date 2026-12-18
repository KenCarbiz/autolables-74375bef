-- Authoritative server reads for the private MarketPASS media runtime (R5).
-- Candidate; disposable databases only until release is approved. Replay-safe.
--
-- The runtime (runtime-delivery-adapter.mjs, runtime-authority-adapters.mjs) only
-- defines ports. server-authority-ports.mjs composes them over a SQL executor
-- that calls the SECURITY DEFINER reads below, EXECUTE for service_role only:
--   mp_media_request_grant_current   readCurrentGrant (signed proof grant)
--   mp_media_delivery_evidence       readCurrentEvidence
--   mp_private_rendition_lookup_service   queryPrimary (the fenced lookup)
--   mp_media_billing_mapping         readVerifiedMapping
--   mp_media_billing_authority       readAuthorityRows
-- Billing comes from the shared-project state AutoCurb writes (app_entitlements,
-- the single writer) plus dealer_stores.subscription_status and the enabled
-- rooftop mapping. A missing, duplicate or ambiguous row returns no row.
--
-- Every expiry is capped at the 20-second boundary at or below now + 30 s, so the
-- gateway's two authorizations of one request see the same authority expiry; a
-- request whose reads straddle a boundary is refused and a retry succeeds.
-- No storage key, bucket, URL or credential is returned by anything here.
BEGIN;

DO $$ BEGIN
 IF to_regprocedure('public.mp_private_rendition_lookup_candidate(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text)') IS NULL
  OR to_regprocedure('public.mp_media_control_context_candidate(uuid,uuid,uuid,text)') IS NULL
  OR to_regprocedure('public.mp_rooftop_climate_revision(uuid,uuid,timestamptz)') IS NULL
  OR to_regprocedure('public.mp_rooftop_background_season_permitted(uuid,uuid,text,timestamptz)') IS NULL
  OR to_regclass('public.mp_autofilm_rooftop_stores') IS NULL OR to_regclass('public.app_entitlements') IS NULL THEN
  RAISE EXCEPTION 'requires the MarketPASS chain through 20261211100000';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mp_authority_cap() RETURNS timestamptz
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT to_timestamp(floor(extract(epoch FROM statement_timestamp()+interval '30 seconds')/20)*20) $$;
CREATE OR REPLACE FUNCTION public.mp_epoch_ms(p timestamptz) RETURNS bigint
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN p IS NOT NULL AND isfinite(p) THEN floor(extract(epoch FROM p)*1000)::bigint END $$;

-- 1. Signed media request grants ---------------------------------------------
-- The server-side record a signed proof names. Issued only by the owner (Super
-- Admin or customer-access wiring is a later, separately authorized step).
CREATE TABLE IF NOT EXISTS public.mp_media_request_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 issuer text NOT NULL CHECK (issuer='autolabels-server'),
 audience text NOT NULL CHECK (audience='autolabels-private-marketpass-media'),
 environment text NOT NULL CHECK (environment ~ '^[A-Za-z0-9_-]{1,128}$'),
 tenant_id uuid NOT NULL, store_id uuid NOT NULL, stay_id uuid NOT NULL, vin text NOT NULL,
 channel text NOT NULL CHECK (channel='marketpass'),
 profile text NOT NULL CHECK (profile IN ('wide-16x9','compact-4x3','landscape-4x3','landscape-3x2','square-1x1','ultrawide-3440x1440')),
 version_id uuid NOT NULL,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
 revision bigint NOT NULL DEFAULT 1 CHECK (revision>=1),
 expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY (stay_id,tenant_id,store_id,vin) REFERENCES public.mp_inventory_stays(id,tenant_id,store_id,vin) ON DELETE RESTRICT
);

CREATE OR REPLACE FUNCTION public.mp_media_request_grant_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'media request grants are never deleted' USING ERRCODE='42501'; END IF;
 IF (to_jsonb(NEW)-ARRAY['status','revision'])<>(to_jsonb(OLD)-ARRAY['status','revision']) THEN
  RAISE EXCEPTION 'media request grant identity is immutable' USING ERRCODE='42501';
 END IF;
 IF OLD.status='revoked' THEN RAISE EXCEPTION 'a revoked media request grant is terminal' USING ERRCODE='42501'; END IF;
 IF NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'media request grant revision must rise by one' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_media_request_grant_guard ON public.mp_media_request_grants;
CREATE TRIGGER mp_media_request_grant_guard BEFORE UPDATE OR DELETE ON public.mp_media_request_grants
 FOR EACH ROW EXECUTE FUNCTION public.mp_media_request_grant_guard();

CREATE OR REPLACE FUNCTION public.mp_issue_media_request_grant(
 p_environment text,p_tenant uuid,p_store uuid,p_stay uuid,p_profile text,p_version uuid,p_expires timestamptz
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g uuid; v_vin text;
BEGIN
 IF p_expires IS NULL OR NOT isfinite(p_expires) OR p_expires<=clock_timestamp() OR p_expires>clock_timestamp()+interval '1 day' THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mp_media_delivery_heads h JOIN public.mp_inventory_stays s ON s.id=h.stay_id AND s.closed_at IS NULL
  WHERE h.tenant_id=p_tenant AND h.store_id=p_store AND h.stay_id=p_stay AND h.channel='marketpass' AND h.profile=p_profile AND h.version_id=p_version) THEN
  RETURN NULL;
 END IF;
 SELECT s.vin INTO v_vin FROM public.mp_inventory_stays s WHERE s.id=p_stay;
 INSERT INTO public.mp_media_request_grants(issuer,audience,environment,tenant_id,store_id,stay_id,vin,channel,profile,version_id,expires_at)
 VALUES('autolabels-server','autolabels-private-marketpass-media',p_environment,p_tenant,p_store,p_stay,v_vin,'marketpass',p_profile,p_version,p_expires)
 RETURNING id INTO g;
 RETURN g;
END $$;

CREATE OR REPLACE FUNCTION public.mp_revoke_media_request_grant(p_grant uuid,p_expected bigint) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r bigint;
BEGIN
 UPDATE public.mp_media_request_grants SET status='revoked',revision=revision+1
  WHERE id=p_grant AND revision=p_expected AND status='active' RETURNING revision INTO r;
 RETURN r;
END $$;

-- One row only when every claimed field matches an active, unexpired grant whose
-- stay is open and whose version is the current head; otherwise no row.
CREATE OR REPLACE FUNCTION public.mp_media_request_grant_current(
 p_grant uuid,p_issuer text,p_audience text,p_environment text,p_tenant uuid,p_store uuid,p_stay uuid,
 p_channel text,p_profile text,p_version uuid,p_access_revision text
) RETURNS TABLE(grant_id uuid,issuer text,audience text,environment text,tenant_id uuid,store_id uuid,stay_id uuid,
 channel text,profile text,version_id uuid,access_revision text,verified boolean,current boolean,expires_ms bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT g.id,g.issuer,g.audience,g.environment,g.tenant_id,g.store_id,g.stay_id,g.channel,g.profile,g.version_id,
  g.revision::text,true,true,public.mp_epoch_ms(least(g.expires_at,public.mp_authority_cap()))
 FROM public.mp_media_request_grants g
 JOIN public.mp_inventory_stays s ON s.id=g.stay_id AND s.tenant_id=g.tenant_id AND s.store_id=g.store_id AND s.closed_at IS NULL
 JOIN public.mp_media_delivery_heads h ON h.tenant_id=g.tenant_id AND h.store_id=g.store_id AND h.stay_id=g.stay_id
  AND h.channel=g.channel AND h.profile=g.profile AND h.version_id=g.version_id
 WHERE g.id=p_grant AND g.issuer=p_issuer AND g.audience=p_audience AND g.environment=p_environment
  AND g.tenant_id=p_tenant AND g.store_id=p_store AND g.stay_id=p_stay AND g.channel=p_channel AND g.profile=p_profile
  AND g.version_id=p_version AND g.revision::text=p_access_revision AND g.status='active'
  AND g.expires_at>statement_timestamp()
$$;

-- 2. Current delivery evidence -------------------------------------------------
-- Pins are derived from the primary records and re-verified by the fenced lookup,
-- whose row supplies every value the gateway later compares. Appearance follows
-- the exchange rule (one exterior appearance for factory and representative);
-- region requires a verified rooftop climate record whose derived season permits
-- the rendition's background season.
CREATE OR REPLACE FUNCTION public.mp_media_delivery_evidence(
 p_tenant uuid,p_store uuid,p_stay uuid,p_channel text,p_profile text,p_version uuid
) RETURNS TABLE(verified boolean,current boolean,placement_approved boolean,appearance_verified boolean,region_verified boolean,
 evidence_revision text,policy_revision text,settings_revision text,source_kind text,configuration_sha text,master_source_sha text,
 background_sha text,source_revision text,publication_revision text,media_revision text,custody_seq text,snapshot_revision text,
 snapshot_sha text,expires_ms bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog SET jit=off AS $$
DECLARE n integer; b record; l record; ln integer; v_now timestamptz:=statement_timestamp();
 v_climate text; v_appearance text; v_appear boolean; v_region boolean; v_cfg text;
BEGIN
 IF p_tenant IS NULL OR p_store IS NULL OR p_stay IS NULL OR p_version IS NULL OR p_channel IS DISTINCT FROM 'marketpass'
  OR p_profile IS NULL OR p_profile NOT IN ('wide-16x9','compact-4x3','landscape-4x3','landscape-3x2','square-1x1','ultrawide-3440x1440') THEN
  RETURN;
 END IF;
 SELECT count(*) INTO n FROM public.mp_media_delivery_heads h
  WHERE h.tenant_id=p_tenant AND h.store_id=p_store AND h.stay_id=p_stay AND h.channel=p_channel AND h.profile=p_profile;
 IF n<>1 THEN RETURN; END IF;
 SELECT v.policy_revision AS policy,r.sign_revision,r.identity_sha,m.source_kind AS kind,m.source_sha,m.exact_configuration_sha AS cfg,
  bg.object_sha AS bg_sha,bg.season AS bg_season,c.settings_revision AS settings
  INTO b
 FROM public.mp_media_delivery_heads h
 JOIN public.mp_media_delivery_versions v ON v.id=h.version_id AND v.revision=h.revision AND v.action IN ('assign','rollback')
 JOIN public.mp_inventory_stays s ON s.id=h.stay_id AND s.tenant_id=h.tenant_id AND s.store_id=h.store_id AND s.closed_at IS NULL
 JOIN public.mp_media_renditions r ON r.id=v.rendition_id AND r.tenant_id=h.tenant_id AND r.stay_id=h.stay_id
 JOIN public.mp_vehicle_masters m ON m.id=r.master_id AND m.tenant_id=r.tenant_id AND m.object_sha=r.master_sha
 JOIN public.mp_background_masters bg ON bg.id=r.background_id AND bg.tenant_id=r.tenant_id AND bg.object_sha=r.background_sha
 CROSS JOIN LATERAL public.mp_media_control_context_candidate(h.tenant_id,h.store_id,h.stay_id,p_channel) c
 WHERE h.tenant_id=p_tenant AND h.store_id=p_store AND h.stay_id=p_stay AND h.channel=p_channel AND h.profile=p_profile
  AND h.version_id=p_version;
 IF NOT FOUND THEN RETURN; END IF;
 v_cfg:=b.cfg;
 SELECT count(*) INTO ln FROM public.mp_private_rendition_lookup_candidate(p_tenant,p_store,p_stay,p_channel,p_profile,b.policy,
  b.settings,p_version,b.kind,v_cfg,b.source_sha,b.bg_sha);
 IF ln<>1 THEN RETURN; END IF;
 SELECT * INTO l FROM public.mp_private_rendition_lookup_candidate(p_tenant,p_store,p_stay,p_channel,p_profile,b.policy,
  b.settings,p_version,b.kind,v_cfg,b.source_sha,b.bg_sha);
 IF b.kind IN ('factory','representative') THEN
  SELECT CASE WHEN count(DISTINCT e.appearance_sha)=1 THEN min(e.appearance_sha) END INTO v_appearance
  FROM public.mp_appearance_evidence e
  WHERE e.tenant_id=p_tenant AND e.stay_id=p_stay AND e.source_revision=l.source_revision
   AND e.appearance_kind='exterior' AND e.full_configuration_sha=b.cfg;
  v_appear:=v_appearance IS NOT NULL;
 ELSE
  v_appear:=b.kind='actual-enhanced';
 END IF;
 v_climate:=public.mp_rooftop_climate_revision(p_tenant,p_store,v_now);
 v_region:=v_climate IS NOT NULL AND public.mp_rooftop_background_season_permitted(p_tenant,p_store,b.bg_season,v_now);
 RETURN QUERY SELECT true,v_appear AND v_region,true,v_appear,v_region,
  encode(sha256(convert_to(concat_ws('|','mp-delivery-evidence-v1',p_version::text,l.snapshot_revision::text,l.snapshot_sha,
   coalesce(v_climate,'no-climate'),b.bg_season,coalesce(v_appearance,'none'),b.sign_revision,b.identity_sha,l.settings_revision),'UTF8')),'hex'),
  l.policy_revision,l.settings_revision,b.kind,v_cfg,b.source_sha,b.bg_sha,l.source_revision,l.publication_revision,l.media_revision,
  l.custody_seq::text,l.snapshot_revision::text,l.snapshot_sha,public.mp_epoch_ms(least(l.eligible_until,public.mp_authority_cap()));
END $$;

-- 3. The fenced primary lookup for the server role -----------------------------
CREATE OR REPLACE FUNCTION public.mp_private_rendition_lookup_service(
 p_tenant uuid,p_store uuid,p_stay uuid,p_channel text,p_profile text,p_policy text,
 p_settings text,p_version uuid,p_kind text,p_configuration_sha text,p_master_source_sha text,p_background_sha text
) RETURNS TABLE(tenant_id uuid,store_id uuid,stay_id uuid,channel text,profile text,policy_revision text,
 snapshot_revision bigint,snapshot_sha text,version_id uuid,head_revision bigint,rendition_id uuid,object_sha text,
 mime_type text,byte_count bigint,width integer,height integer,eligible_until timestamptz,
 settings_revision text,source_revision text,publication_revision text,media_revision text,custody_seq bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET jit=off AS $$
 SELECT * FROM public.mp_private_rendition_lookup_candidate(p_tenant,p_store,p_stay,p_channel,p_profile,p_policy,
  p_settings,p_version,p_kind,p_configuration_sha,p_master_source_sha,p_background_sha)
 WHERE p_channel='marketpass'
$$;

-- 4. Billing --------------------------------------------------------------------
-- The rooftop mapping for a delivery scope: exactly one enabled rooftop mapping
-- for the store, the store owned by the tenant, and the version the current head
-- of an open stay of that store.
CREATE OR REPLACE FUNCTION public.mp_media_billing_mapping(
 p_tenant uuid,p_store uuid,p_stay uuid,p_channel text,p_profile text,p_version uuid
) RETURNS TABLE(upstream_tenant_id text,upstream_rooftop_id uuid,mapping_revision text,verified boolean,current boolean,expires_ms bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH m AS (SELECT x.autofilm_rooftop_id,x.revision FROM public.mp_autofilm_rooftop_stores x
  WHERE x.tenant_id=p_tenant AND x.store_id=p_store AND x.enabled)
 SELECT p_tenant::text,m.autofilm_rooftop_id,m.revision::text,true,true,public.mp_epoch_ms(public.mp_authority_cap())
 FROM m
 WHERE (SELECT count(*) FROM m)=1 AND p_channel='marketpass'
  AND EXISTS(SELECT 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=p_tenant)
  AND EXISTS(SELECT 1 FROM public.mp_media_delivery_heads h JOIN public.mp_inventory_stays s ON s.id=h.stay_id AND s.closed_at IS NULL
   WHERE h.tenant_id=p_tenant AND h.store_id=p_store AND h.stay_id=p_stay AND h.channel=p_channel AND h.profile=p_profile AND h.version_id=p_version)
$$;

-- Billing rows for a pinned (tenant, rooftop, app). Exactly one entitlement row
-- for (tenant, app) and exactly one enabled mapping, or no row. status is
-- 'active' only for an active, unexpired entitlement on an active, subscribed
-- store; otherwise the entitlement or store status is reported, never 'active'.
CREATE OR REPLACE FUNCTION public.mp_media_billing_authority(p_tenant text,p_rooftop uuid,p_app text)
RETURNS TABLE(authority text,verified boolean,current boolean,tenant_id text,rooftop_id uuid,app text,
 tenant_active boolean,rooftop_active boolean,status text,subscription_revision text,rooftop_grant_revision text,
 product_ids text[],current_period_end_ms bigint,grant_expires_ms bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_tenant uuid; v_now timestamptz:=statement_timestamp(); v_cap timestamptz:=public.mp_authority_cap();
 n_map integer; m record; d record; n_ent integer; e record; v_tenant_active boolean; v_rooftop_active boolean; v_status text; v_products text[];
BEGIN
 IF p_tenant IS NULL OR p_tenant!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR p_rooftop IS NULL OR p_app IS DISTINCT FROM 'autolabels' THEN
  RETURN;
 END IF;
 v_tenant:=p_tenant::uuid;
 SELECT count(*) INTO n_map FROM public.mp_autofilm_rooftop_stores x WHERE x.autofilm_rooftop_id=p_rooftop AND x.tenant_id=v_tenant AND x.enabled;
 IF n_map<>1 THEN RETURN; END IF;
 SELECT x.store_id,x.revision INTO m FROM public.mp_autofilm_rooftop_stores x WHERE x.autofilm_rooftop_id=p_rooftop AND x.tenant_id=v_tenant AND x.enabled;
 IF (SELECT count(*) FROM public.mp_autofilm_rooftop_stores x WHERE x.tenant_id=v_tenant AND x.store_id=m.store_id AND x.enabled)<>1 THEN RETURN; END IF;
 SELECT ds.status,ds.subscription_status INTO d FROM public.dealer_stores ds WHERE ds.id=m.store_id AND ds.tenant_id=v_tenant;
 IF NOT FOUND OR d.status IS NULL OR d.subscription_status IS NULL THEN RETURN; END IF;
 SELECT count(*) INTO n_ent FROM public.app_entitlements x WHERE x.tenant_id=v_tenant AND x.app_slug=p_app;
 IF n_ent<>1 THEN RETURN; END IF;
 SELECT x.id,x.status,x.plan_tier,x.expires_at INTO e FROM public.app_entitlements x WHERE x.tenant_id=v_tenant AND x.app_slug=p_app;
 IF e.status IS NULL THEN RETURN; END IF;
 v_tenant_active:=e.status='active' AND (e.expires_at IS NULL OR e.expires_at>v_now);
 v_rooftop_active:=d.status='active' AND d.subscription_status='subscribed';
 v_status:=CASE WHEN v_tenant_active AND v_rooftop_active THEN 'active'
  WHEN NOT v_tenant_active THEN CASE WHEN e.status='active' THEN 'expired' ELSE e.status END
  ELSE 'store-'||d.subscription_status END;
 SELECT coalesce(array_agg(DISTINCT x.app_slug ORDER BY x.app_slug),ARRAY[]::text[]) INTO v_products FROM public.app_entitlements x
  WHERE x.tenant_id=v_tenant AND x.status='active' AND (x.expires_at IS NULL OR x.expires_at>v_now);
 RETURN QUERY SELECT 'autocurb-billing-v1'::text,true,v_tenant_active AND v_rooftop_active,p_tenant,p_rooftop,p_app,
  v_tenant_active,v_rooftop_active,v_status,
  md5(concat_ws('|',e.id::text,e.status,e.plan_tier,coalesce(e.expires_at::text,'open'))),
  m.revision::text||'-'||md5(concat_ws('|',m.store_id::text,d.status,d.subscription_status)),
  v_products,
  public.mp_epoch_ms(least(coalesce(e.expires_at,'infinity'::timestamptz),v_cap)),
  public.mp_epoch_ms(v_cap);
END $$;

-- 5. Privileges -------------------------------------------------------------------
ALTER TABLE public.mp_media_request_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_media_request_grants FROM public,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION
 public.mp_authority_cap(),
 public.mp_epoch_ms(timestamptz),
 public.mp_media_request_grant_guard(),
 public.mp_issue_media_request_grant(text,uuid,uuid,uuid,text,uuid,timestamptz),
 public.mp_revoke_media_request_grant(uuid,bigint),
 public.mp_media_request_grant_current(uuid,text,text,text,uuid,uuid,uuid,text,text,uuid,text),
 public.mp_media_delivery_evidence(uuid,uuid,uuid,text,text,uuid),
 public.mp_private_rendition_lookup_service(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text),
 public.mp_media_billing_mapping(uuid,uuid,uuid,text,text,uuid),
 public.mp_media_billing_authority(text,uuid,text)
 FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION
 public.mp_media_request_grant_current(uuid,text,text,text,uuid,uuid,uuid,text,text,uuid,text),
 public.mp_media_delivery_evidence(uuid,uuid,uuid,text,text,uuid),
 public.mp_private_rendition_lookup_service(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text),
 public.mp_media_billing_mapping(uuid,uuid,uuid,text,text,uuid),
 public.mp_media_billing_authority(text,uuid,text)
 TO service_role;
DO $sbx$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON public.mp_media_request_grants FROM sandbox_exec';
 END IF;
END $sbx$;

COMMIT;
NOTIFY pgrst, 'reload schema';
