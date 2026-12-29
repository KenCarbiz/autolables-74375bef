-- DRAFT, not applied. Makes a resent dwell batch apply once, and stops a bare VIN from choosing a rooftop.
--
-- 1. record_passport_engagement gains an optional _request_key. The key and the seconds commit in one
--    transaction (a function body is one), so a reply lost after a kept write, resent with the same key,
--    adds nothing the second time. A call without a key behaves as before.
-- 2. Vehicle resolution: a slug names one listing. A VIN is accepted only when exactly one listing carries
--    it; the same VIN in two rooftops is "ambiguous" and nothing is written.
-- The old three-argument function is dropped first: two overloads would make a three-argument RPC
-- call ambiguous for PostgREST.

CREATE TABLE IF NOT EXISTS public.passport_engagement_applied (
  session_id  text NOT NULL,
  request_key text NOT NULL,
  applied_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, request_key)
);
ALTER TABLE public.passport_engagement_applied ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.passport_engagement_applied TO service_role;
CREATE INDEX IF NOT EXISTS idx_passport_engagement_applied_at ON public.passport_engagement_applied (applied_at);

DROP FUNCTION IF EXISTS public.record_passport_engagement(text, text, jsonb);

CREATE OR REPLACE FUNCTION public.record_passport_engagement(_slug text, _session text, _modules jsonb, _request_key text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_vin text; v_tenant uuid; v_slug text; k text; v_sec integer; n integer := 0; v_hits integer; v_fresh integer;
BEGIN
  IF coalesce(btrim(_session),'') = '' OR _modules IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_input');
  END IF;

  SELECT vin, tenant_id, slug INTO v_vin, v_tenant, v_slug
    FROM public.vehicle_listings WHERE slug = _slug LIMIT 1;
  IF v_vin IS NULL THEN
    SELECT count(DISTINCT (tenant_id, coalesce(store_id::text, ''))) INTO v_hits
      FROM public.vehicle_listings WHERE vin = upper(_slug);
    IF v_hits > 1 THEN RETURN jsonb_build_object('ok', false, 'reason', 'ambiguous'); END IF;
    SELECT vin, tenant_id, slug INTO v_vin, v_tenant, v_slug
      FROM public.vehicle_listings WHERE vin = upper(_slug) LIMIT 1;
  END IF;
  IF v_vin IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;

  IF _request_key IS NOT NULL THEN
    INSERT INTO public.passport_engagement_applied (session_id, request_key)
    VALUES (btrim(_session), left(_request_key, 100)) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_fresh = ROW_COUNT;
    IF v_fresh = 0 THEN RETURN jsonb_build_object('ok', true, 'duplicate', true); END IF;
  END IF;

  FOR k, v_sec IN SELECT key, LEAST(GREATEST((value)::int, 0), 1800) FROM jsonb_each_text(_modules) LOOP
    IF v_sec <= 0 THEN CONTINUE; END IF;
    INSERT INTO public.passport_engagement (tenant_id, vin, slug, session_id, module, seconds)
    VALUES (v_tenant, v_vin, v_slug, btrim(_session), k, v_sec)
    ON CONFLICT (session_id, vin, module)
    DO UPDATE SET seconds = public.passport_engagement.seconds + EXCLUDED.seconds, last_at = now();
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'modules', n);
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_passport_engagement(text, text, jsonb, text) TO anon, authenticated;
