-- Commercial competitor allowance is separate from paid access, provider batch
-- size, the certified operating maximum, rate evidence and budget. Existing
-- billing plans/territories are unchanged. No live activation or new billing.
CREATE TABLE IF NOT EXISTS public.autospy_competitor_tiers (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,47}$'),
  commercial_allowance integer NOT NULL CHECK (commercial_allowance > 0),
  enabled boolean NOT NULL DEFAULT false,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid,
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 1000),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.autospy_rooftop_competitor_capacity (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  rooftop_id text NOT NULL CHECK (length(rooftop_id) BETWEEN 1 AND 200 AND rooftop_id=trim(rooftop_id)),
  tier_code text NOT NULL REFERENCES public.autospy_competitor_tiers(code) ON DELETE RESTRICT,
  override_allowance integer CHECK (override_allowance > 0),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid NOT NULL,
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 1000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,rooftop_id)
);
ALTER TABLE public.autospy_competitor_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_rooftop_competitor_capacity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_competitor_tiers,public.autospy_rooftop_competitor_capacity FROM PUBLIC,anon,authenticated,service_role;
-- Initial commercial configurations, not subscriptions or payment grants.
INSERT INTO public.autospy_competitor_tiers(code,commercial_allowance,enabled,reason)
VALUES ('standard',5,true,'Approved initial allowance'),('expansion',10,true,'Approved first expansion allowance')
ON CONFLICT(code) DO NOTHING;

-- Operator configuration goes through versioned, audited service-only RPCs.
-- A future admin endpoint must authenticate the actual operator and never
-- pass through a browser-supplied actor. Version 0 means create only.
CREATE OR REPLACE FUNCTION public.autospy_set_competitor_tier(
 p_code text,p_allowance integer,p_enabled boolean,p_expected_version bigint,p_actor uuid,p_reason text
) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior public.autospy_competitor_tiers%ROWTYPE; nextrow public.autospy_competitor_tiers%ROWTYPE;
BEGIN
 IF p_code IS NULL OR p_code !~ '^[a-z][a-z0-9_]{1,47}$' OR p_allowance IS NULL OR p_allowance<=0 OR p_enabled IS NULL OR
    p_expected_version IS NULL OR p_expected_version<0 OR p_actor IS NULL OR coalesce(length(trim(p_reason)),0) NOT BETWEEN 1 AND 1000
 THEN RAISE EXCEPTION 'invalid_competitor_tier'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy:competitor-tier:'||p_code,0));
 SELECT * INTO prior FROM public.autospy_competitor_tiers WHERE code=p_code FOR UPDATE;
 IF coalesce(prior.version,0)<>p_expected_version THEN RAISE EXCEPTION 'competitor_capacity_version_conflict'; END IF;
 INSERT INTO public.autospy_competitor_tiers(code,commercial_allowance,enabled,updated_by,reason)
 VALUES(p_code,p_allowance,p_enabled,p_actor,trim(p_reason))
 ON CONFLICT(code) DO UPDATE SET commercial_allowance=excluded.commercial_allowance,enabled=excluded.enabled,
 version=public.autospy_competitor_tiers.version+1,updated_by=excluded.updated_by,reason=excluded.reason,updated_at=now()
 RETURNING * INTO nextrow;
 INSERT INTO public.autospy_audit(actor_id,actor_kind,action,subject,before,after)
 VALUES(p_actor,'operator','competitor_tier_configured',p_code,CASE WHEN prior.code IS NULL THEN NULL ELSE to_jsonb(prior) END,to_jsonb(nextrow));
 RETURN nextrow.version;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_set_rooftop_competitor_capacity(
 p_tenant uuid,p_rooftop text,p_tier text,p_override integer,p_expected_version bigint,p_actor uuid,p_reason text
) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior public.autospy_rooftop_competitor_capacity%ROWTYPE; nextrow public.autospy_rooftop_competitor_capacity%ROWTYPE;
BEGIN
 IF p_tenant IS NULL OR coalesce(length(p_rooftop),0) NOT BETWEEN 1 AND 200 OR p_rooftop<>trim(p_rooftop) OR
    p_tier IS NULL OR (p_override IS NOT NULL AND p_override<=0) OR p_expected_version IS NULL OR p_expected_version<0 OR
    p_actor IS NULL OR coalesce(length(trim(p_reason)),0) NOT BETWEEN 1 AND 1000
 THEN RAISE EXCEPTION 'invalid_rooftop_capacity'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy:competitor-rooftop:'||p_tenant::text||':'||p_rooftop,0));
 -- A configuration cannot manufacture a new rooftop or a paid entitlement.
 PERFORM 1 FROM public.autospy_entitlements e WHERE e.tenant_id=p_tenant AND e.rooftop_id=p_rooftop FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'rooftop_entitlement_missing'; END IF;
 PERFORM 1 FROM public.autospy_competitor_tiers t WHERE t.code=p_tier AND t.enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'competitor_tier_unavailable'; END IF;
 SELECT * INTO prior FROM public.autospy_rooftop_competitor_capacity WHERE tenant_id=p_tenant AND rooftop_id=p_rooftop FOR UPDATE;
 IF coalesce(prior.version,0)<>p_expected_version THEN RAISE EXCEPTION 'competitor_capacity_version_conflict'; END IF;
 INSERT INTO public.autospy_rooftop_competitor_capacity(tenant_id,rooftop_id,tier_code,override_allowance,updated_by,reason)
 VALUES(p_tenant,p_rooftop,p_tier,p_override,p_actor,trim(p_reason))
 ON CONFLICT(tenant_id,rooftop_id) DO UPDATE SET tier_code=excluded.tier_code,override_allowance=excluded.override_allowance,
 version=public.autospy_rooftop_competitor_capacity.version+1,updated_by=excluded.updated_by,reason=excluded.reason,updated_at=now()
 RETURNING * INTO nextrow;
 INSERT INTO public.autospy_audit(tenant_id,rooftop_id,actor_id,actor_kind,action,subject,before,after)
 VALUES(p_tenant,p_rooftop,p_actor,'operator','rooftop_competitor_capacity_configured',p_rooftop,
 CASE WHEN prior.tenant_id IS NULL THEN NULL ELSE to_jsonb(prior) END,to_jsonb(nextrow));
 RETURN nextrow.version;
END $$;

-- The certified operating maximum is deliberately separate from the commercial
-- allowance. Raise it only with new certification and code review, not a sale.
-- A rooftop's distinct selected competitors are counted across ALL its OEM
-- watchlists, including paused selections; only explicit removal frees a slot.
CREATE OR REPLACE FUNCTION public.autospy_v2_competitor_capacity(p_tenant uuid,p_rooftop text,p_oem text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.autospy_competitor_tiers%ROWTYPE; c public.autospy_rooftop_competitor_capacity%ROWTYPE;
DECLARE allowance integer; effective integer; selected bigint;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.autospy_entitlements e WHERE e.tenant_id=p_tenant AND e.rooftop_id=p_rooftop AND e.oem=p_oem
 AND e.status='active' AND e.paid_through>now()) THEN RETURN NULL; END IF;
 SELECT * INTO c FROM public.autospy_rooftop_competitor_capacity WHERE tenant_id=p_tenant AND rooftop_id=p_rooftop;
 SELECT * INTO t FROM public.autospy_competitor_tiers WHERE code=coalesce(c.tier_code,'standard') AND enabled;
 IF NOT FOUND THEN RETURN NULL; END IF;
 allowance:=coalesce(c.override_allowance,t.commercial_allowance);
 effective:=least(allowance,10);
 SELECT count(DISTINCT m.dealer_id) INTO selected FROM public.autospy_watchlists w
 JOIN public.autospy_watchlist_members m ON m.watchlist_id=w.id
 WHERE w.tenant_id=p_tenant AND w.rooftop_id=p_rooftop AND m.state<>'removed';
 RETURN jsonb_build_object('tier',t.code,'commercialAllowance',allowance,'certifiedMaximum',10,
 'effectiveAllowance',effective,'selectedCount',selected,'remaining',greatest(effective-selected,0),'overLimit',selected>effective,
 'tierVersion',t.version,'rooftopVersion',coalesce(c.version,0));
END $$;
REVOKE ALL ON FUNCTION public.autospy_set_competitor_tier(text,integer,boolean,bigint,uuid,text),
 public.autospy_set_rooftop_competitor_capacity(uuid,text,text,integer,bigint,uuid,text),
 public.autospy_v2_competitor_capacity(uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_set_competitor_tier(text,integer,boolean,bigint,uuid,text),
 public.autospy_set_rooftop_competitor_capacity(uuid,text,text,integer,bigint,uuid,text),
 public.autospy_v2_competitor_capacity(uuid,text,text) TO service_role;

-- Existing V2 claim, reserve, history, persistence and current evidence all
-- call this scope. Fail closed if capacity is unavailable or exceeded.
-- Do not silently truncate a dealer's configured watchlist. Atomic selection
-- editing and legacy/API enforcement are a separate next bounded increment.
-- Service-only collection scope. No rates, licenses, release or cron activation.
CREATE OR REPLACE FUNCTION public.autospy_v2_collection_scope(p_contract text)
RETURNS TABLE(watchlist_id uuid,tenant_id uuid,rooftop_id text,dealer_id text,provider_dealer_id text,member_state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT w.id,w.tenant_id,w.rooftop_id,m.dealer_id,d.provider_dealer_id,m.state
 FROM public.autospy_watchlists w
 JOIN public.autospy_watchlist_members m ON m.watchlist_id=w.id
 JOIN public.autospy_directory d ON d.id=m.dealer_id
 JOIN public.autospy_entitlements e ON e.tenant_id=w.tenant_id AND e.rooftop_id=w.rooftop_id AND e.oem=w.oem
 WHERE w.status='active' AND m.state IN ('pending','active')
 AND d.provider='marketcheck' AND w.oem=ANY(d.franchises)
 AND e.status='active' AND e.paid_through>now()
 AND (public.autospy_v2_competitor_capacity(w.tenant_id,w.rooftop_id,w.oem)->>'overLimit')::boolean IS FALSE
 AND EXISTS(SELECT 1 FROM public.autospy_release_controls c WHERE c.scope='global' AND c.enabled)
 AND NOT EXISTS(SELECT 1 FROM public.autospy_release_controls c WHERE c.scope='tenant:'||w.tenant_id::text AND NOT c.enabled)
 AND EXISTS(SELECT 1 FROM public.autospy_v2_license l WHERE l.provider='marketcheck' AND l.contract_ref=p_contract AND l.shared_cache_allowed AND l.valid_until>now());
$$;


REVOKE ALL ON FUNCTION public.autospy_v2_collection_scope(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_v2_collection_scope(text) TO service_role;
