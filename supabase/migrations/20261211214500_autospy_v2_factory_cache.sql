-- Candidate V2 storage. Existing autospy_observations already stores shared
-- competitor listings; do not create a parallel inventory warehouse.
-- No license is seeded. All access is server-only. No production activation.
CREATE TABLE IF NOT EXISTS public.autospy_v2_license (
  provider text PRIMARY KEY CHECK (provider = 'marketcheck'),
  contract_ref text NOT NULL CHECK (length(trim(contract_ref)) > 0),
  shared_cache_allowed boolean NOT NULL DEFAULT false,
  valid_until timestamptz NOT NULL,
  retention_seconds integer NOT NULL CHECK (retention_seconds > 0)
);
CREATE TABLE IF NOT EXISTS public.autospy_v2_factory_cache (
  provider text NOT NULL REFERENCES public.autospy_v2_license(provider) ON DELETE CASCADE,
  vin text NOT NULL CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  contract_ref text NOT NULL,
  decoder_revision text NOT NULL CHECK (length(trim(decoder_revision)) > 0),
  version text NOT NULL CHECK (length(trim(version)) > 0),
  build_code text NOT NULL CHECK (length(trim(build_code)) > 0),
  option_codes text[] NOT NULL,
  verified_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > verified_at),
  PRIMARY KEY(provider,vin,decoder_revision)
);
CREATE INDEX IF NOT EXISTS autospy_v2_factory_expiry_idx ON public.autospy_v2_factory_cache(expires_at);
ALTER TABLE public.autospy_v2_license ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_v2_factory_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_v2_license, public.autospy_v2_factory_cache FROM PUBLIC, anon, authenticated;
-- Only trusted server code may use these functions after verifying entitlement
-- and the selected competitor scope. Direct client access is prohibited.
CREATE OR REPLACE FUNCTION public.autospy_v2_cache_get(p_vin text,p_revision text)
RETURNS SETOF public.autospy_v2_factory_cache
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT c.* FROM public.autospy_v2_factory_cache c
 JOIN public.autospy_v2_license l USING(provider)
 WHERE c.vin=p_vin AND c.decoder_revision=p_revision
 AND l.shared_cache_allowed AND l.valid_until > now()
 AND c.contract_ref=l.contract_ref AND c.expires_at > now()
 AND c.verified_at <= now()
 AND c.verified_at + make_interval(secs=>l.retention_seconds) > now();
$$;
CREATE OR REPLACE FUNCTION public.autospy_v2_cache_put(p_vin text,p_revision text,p_version text,p_build text,p_options text[])
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE l public.autospy_v2_license%ROWTYPE;
BEGIN
 SELECT * INTO l FROM public.autospy_v2_license WHERE provider='marketcheck' FOR SHARE;
 IF NOT FOUND OR NOT l.shared_cache_allowed OR l.valid_until <= now() THEN RETURN false; END IF;
 IF p_options IS NULL OR EXISTS (SELECT 1 FROM unnest(p_options) o WHERE o IS NULL OR trim(o)='') THEN RETURN false; END IF;
 INSERT INTO public.autospy_v2_factory_cache(provider,vin,contract_ref,decoder_revision,version,build_code,option_codes,verified_at,expires_at)
 VALUES(l.provider,p_vin,l.contract_ref,p_revision,p_version,p_build,p_options,now(),least(l.valid_until,now()+make_interval(secs=>l.retention_seconds)))
 ON CONFLICT(provider,vin,decoder_revision) DO UPDATE SET
 contract_ref=excluded.contract_ref, version=excluded.version, build_code=excluded.build_code,
 option_codes=excluded.option_codes, verified_at=excluded.verified_at, expires_at=excluded.expires_at;
 RETURN true;
END;
$$;
CREATE OR REPLACE FUNCTION public.autospy_v2_cache_purge()
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n bigint;
BEGIN
 DELETE FROM public.autospy_v2_factory_cache c USING public.autospy_v2_license l
 WHERE c.provider=l.provider AND (NOT l.shared_cache_allowed OR l.valid_until<=now()
 OR c.contract_ref<>l.contract_ref OR c.expires_at<=now()
 OR c.verified_at+make_interval(secs=>l.retention_seconds)<=now());
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.autospy_v2_cache_get(text,text),public.autospy_v2_cache_put(text,text,text,text,text[]),public.autospy_v2_cache_purge() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_v2_cache_get(text,text),public.autospy_v2_cache_put(text,text,text,text,text[]),public.autospy_v2_cache_purge() TO service_role;
