-- Destination runtime authority (follow-on to 20261211100100). Extends the
-- server-only authority reads from MarketPASS to the Inventory destination's
-- channels with the same fences: current head, fenced primary lookup, delivery
-- evidence, rooftop billing mapping and a signed-request grant per channel.
-- Customer Room has no runtime destination here: it stays held until its own
-- compositions, native geometry and layout are approved, so every read for it
-- returns no row and no grant can be issued for it.
-- No hosted application is implied; candidate for scratch certification only.
BEGIN;
CREATE OR REPLACE FUNCTION public.mp_runtime_destination(p_channel text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $$
 SELECT CASE p_channel
  WHEN 'marketpass' THEN 'marketpass'
  WHEN 'website-vdp' THEN 'inventory'
  WHEN 'website-srp' THEN 'inventory'
  WHEN 'inventory-feed' THEN 'inventory'
  WHEN 'my-domain-inventory' THEN 'inventory'
  ELSE NULL END
$$;
CREATE OR REPLACE FUNCTION public.mp_runtime_audience(p_channel text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $$
 SELECT CASE public.mp_runtime_destination(p_channel)
  WHEN 'marketpass' THEN 'autolabels-private-marketpass-media'
  WHEN 'inventory' THEN 'autolabels-private-inventory-media'
  ELSE NULL END
$$;

ALTER TABLE public.mp_media_request_grants DROP CONSTRAINT IF EXISTS mp_media_request_grants_channel_check;
ALTER TABLE public.mp_media_request_grants DROP CONSTRAINT IF EXISTS mp_media_request_grants_audience_check;
ALTER TABLE public.mp_media_request_grants DROP CONSTRAINT IF EXISTS mp_media_request_grants_destination_check;
ALTER TABLE public.mp_media_request_grants ADD CONSTRAINT mp_media_request_grants_destination_check
 CHECK (public.mp_runtime_destination(channel) IS NOT NULL AND audience=public.mp_runtime_audience(channel));

-- Grants for any runtime channel; MarketPASS keeps its original issuer.
CREATE OR REPLACE FUNCTION public.mp_issue_destination_request_grant(
 p_environment text,p_channel text,p_tenant uuid,p_store uuid,p_stay uuid,p_profile text,p_version uuid,p_expires timestamptz
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g uuid; v_vin text;
BEGIN
 IF public.mp_runtime_destination(p_channel) IS NULL THEN RETURN NULL; END IF;
 IF p_expires IS NULL OR NOT isfinite(p_expires) OR p_expires<=clock_timestamp() OR p_expires>clock_timestamp()+interval '1 day' THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mp_media_delivery_heads h JOIN public.mp_inventory_stays s ON s.id=h.stay_id AND s.closed_at IS NULL
  WHERE h.tenant_id=p_tenant AND h.store_id=p_store AND h.stay_id=p_stay AND h.channel=p_channel AND h.profile=p_profile AND h.version_id=p_version) THEN
  RETURN NULL;
 END IF;
 SELECT s.vin INTO v_vin FROM public.mp_inventory_stays s WHERE s.id=p_stay;
 INSERT INTO public.mp_media_request_grants(issuer,audience,environment,tenant_id,store_id,stay_id,vin,channel,profile,version_id,expires_at)
 VALUES('autolabels-server',public.mp_runtime_audience(p_channel),p_environment,p_tenant,p_store,p_stay,v_vin,p_channel,p_profile,p_version,p_expires)
 RETURNING id INTO g;
 RETURN g;
END $$;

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
 IF p_tenant IS NULL OR p_store IS NULL OR p_stay IS NULL OR p_version IS NULL OR public.mp_runtime_destination(p_channel) IS NULL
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
 WHERE public.mp_runtime_destination(p_channel) IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION public.mp_media_billing_mapping(
 p_tenant uuid,p_store uuid,p_stay uuid,p_channel text,p_profile text,p_version uuid
) RETURNS TABLE(upstream_tenant_id text,upstream_rooftop_id uuid,mapping_revision text,verified boolean,current boolean,expires_ms bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH m AS (SELECT x.autofilm_rooftop_id,x.revision FROM public.mp_autofilm_rooftop_stores x
  WHERE x.tenant_id=p_tenant AND x.store_id=p_store AND x.enabled)
 SELECT p_tenant::text,m.autofilm_rooftop_id,m.revision::text,true,true,public.mp_epoch_ms(public.mp_authority_cap())
 FROM m
 WHERE (SELECT count(*) FROM m)=1 AND public.mp_runtime_destination(p_channel) IS NOT NULL
  AND EXISTS(SELECT 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=p_tenant)
  AND EXISTS(SELECT 1 FROM public.mp_media_delivery_heads h JOIN public.mp_inventory_stays s ON s.id=h.stay_id AND s.closed_at IS NULL
   WHERE h.tenant_id=p_tenant AND h.store_id=p_store AND h.stay_id=p_stay AND h.channel=p_channel AND h.profile=p_profile AND h.version_id=p_version)
$$;


REVOKE ALL ON FUNCTION
 public.mp_runtime_destination(text),
 public.mp_runtime_audience(text),
 public.mp_issue_destination_request_grant(text,text,uuid,uuid,uuid,text,uuid,timestamptz),
 public.mp_media_delivery_evidence(uuid,uuid,uuid,text,text,uuid),
 public.mp_private_rendition_lookup_service(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text),
 public.mp_media_billing_mapping(uuid,uuid,uuid,text,text,uuid)
 FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION
 public.mp_media_delivery_evidence(uuid,uuid,uuid,text,text,uuid),
 public.mp_private_rendition_lookup_service(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text),
 public.mp_media_billing_mapping(uuid,uuid,uuid,text,text,uuid)
 TO service_role;
COMMIT;
NOTIFY pgrst, 'reload schema';
