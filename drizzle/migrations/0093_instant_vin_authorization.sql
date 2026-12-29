CREATE TABLE IF NOT EXISTS public.instant_vin_authorization (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT false,
  monthly_pull_cap integer NOT NULL DEFAULT 0 CHECK (monthly_pull_cap >= 0),
  per_tenant_monthly_cap integer NOT NULL DEFAULT 0 CHECK (per_tenant_monthly_cap >= 0),
  note text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.instant_vin_authorization (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.instant_vin_pulls (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  vin text NOT NULL CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  requested_via text NOT NULL CHECK (requested_via IN ('member', 'sister_app')),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS instant_vin_pulls_at_idx ON public.instant_vin_pulls (at);
CREATE INDEX IF NOT EXISTS instant_vin_pulls_tenant_at_idx ON public.instant_vin_pulls (tenant_id, at);

ALTER TABLE public.instant_vin_authorization ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instant_vin_pulls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.instant_vin_authorization, public.instant_vin_pulls FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.instant_vin_authorization TO service_role;
GRANT SELECT, INSERT ON public.instant_vin_pulls TO service_role;

CREATE OR REPLACE FUNCTION public.instant_vin_authorize_pull(p_tenant_id uuid, p_vin text, p_via text)
RETURNS TABLE (authorized boolean, reason text, month_pulls integer, monthly_pull_cap integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a public.instant_vin_authorization%ROWTYPE; v_all integer; v_tenant integer; v_vin text := upper(trim(COALESCE(p_vin, '')));
BEGIN
  IF p_tenant_id IS NULL OR v_vin !~ '^[A-HJ-NPR-Z0-9]{17}$' OR p_via NOT IN ('member', 'sister_app') THEN
    RETURN QUERY SELECT false, 'invalid_request'::text, NULL::integer, NULL::integer; RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('instant_vin_authorize_pull'));
  SELECT * INTO a FROM public.instant_vin_authorization WHERE id = 1;
  IF NOT FOUND OR NOT a.enabled THEN
    RETURN QUERY SELECT false, 'not_authorized'::text, NULL::integer, COALESCE(a.monthly_pull_cap, 0); RETURN;
  END IF;
  SELECT count(*)::integer, (count(*) FILTER (WHERE tenant_id = p_tenant_id))::integer INTO v_all, v_tenant
    FROM public.instant_vin_pulls WHERE at >= date_trunc('month', now());
  IF v_all >= a.monthly_pull_cap THEN
    RETURN QUERY SELECT false, 'monthly_cap'::text, v_all, a.monthly_pull_cap; RETURN;
  END IF;
  IF v_tenant >= a.per_tenant_monthly_cap THEN
    RETURN QUERY SELECT false, 'tenant_monthly_cap'::text, v_all, a.monthly_pull_cap; RETURN;
  END IF;
  INSERT INTO public.instant_vin_pulls (tenant_id, vin, requested_via) VALUES (p_tenant_id, v_vin, p_via);
  RETURN QUERY SELECT true, NULL::text, v_all + 1, a.monthly_pull_cap;
END $$;
REVOKE ALL ON FUNCTION public.instant_vin_authorize_pull(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.instant_vin_authorize_pull(uuid, text, text) TO service_role;

UPDATE public.instant_vin_authorization
   SET monthly_pull_cap = 100, per_tenant_monthly_cap = 100,
       note = 'Owner decision 2026-12-22: 100 pulls a month for the Harte INFINITI pilot. Not enabled.', updated_at = now()
 WHERE id = 1 AND enabled = false;