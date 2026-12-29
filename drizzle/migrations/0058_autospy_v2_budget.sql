-- Candidate spend ledger. Integer microdollars preserve fractional-cent fees.
-- No budgets seeded; reservations require an active signed license and budget.
CREATE TABLE IF NOT EXISTS public.autospy_v2_budget (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
 rooftop_id text NOT NULL CHECK (trim(rooftop_id)<>''),
 month_start date NOT NULL CHECK (extract(day from month_start)=1),
 limit_microusd bigint NOT NULL CHECK (limit_microusd>=0),
 reserved_microusd bigint NOT NULL DEFAULT 0 CHECK (reserved_microusd>=0),
 enabled boolean NOT NULL DEFAULT false,
 PRIMARY KEY(tenant_id,rooftop_id,month_start)
);
CREATE TABLE IF NOT EXISTS public.autospy_v2_usage (
 request_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 rooftop_id text NOT NULL,
 month_start date NOT NULL,
 operation text NOT NULL CHECK(operation IN ('inventory_page','enhanced_decode','listing_check')),
 reserved_microusd bigint NOT NULL CHECK(reserved_microusd>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,rooftop_id,month_start) REFERENCES public.autospy_v2_budget(tenant_id,rooftop_id,month_start) ON DELETE RESTRICT
);
ALTER TABLE public.autospy_v2_budget ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_v2_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_v2_budget,public.autospy_v2_usage FROM PUBLIC,anon,authenticated;
-- One request ID can be authorized only once. A retry needs a new reservation.
-- Keep reservations charged conservatively until vendor reconciliation.
CREATE OR REPLACE FUNCTION public.autospy_v2_reserve(p_request uuid,p_tenant uuid,p_rooftop text,p_operation text,p_cost bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m date := date_trunc('month',now() AT TIME ZONE 'UTC')::date;
DECLARE b public.autospy_v2_budget%ROWTYPE;
BEGIN
 IF p_request IS NULL OR p_cost IS NULL OR p_cost<=0 OR p_operation IS NULL OR p_operation NOT IN ('inventory_page','enhanced_decode','listing_check') THEN RETURN false; END IF;
 PERFORM 1 FROM public.autospy_v2_license WHERE provider='marketcheck' AND valid_until>now() FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO b FROM public.autospy_v2_budget WHERE tenant_id=p_tenant AND rooftop_id=p_rooftop AND month_start=m FOR UPDATE;
 IF NOT FOUND OR NOT b.enabled OR p_cost>b.limit_microusd-b.reserved_microusd THEN RETURN false; END IF;
 INSERT INTO public.autospy_v2_usage(request_id,tenant_id,rooftop_id,month_start,operation,reserved_microusd)
 VALUES(p_request,p_tenant,p_rooftop,m,p_operation,p_cost) ON CONFLICT(request_id) DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE public.autospy_v2_budget SET reserved_microusd=reserved_microusd+p_cost WHERE tenant_id=p_tenant AND rooftop_id=p_rooftop AND month_start=m;
 RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.autospy_v2_reserve(uuid,uuid,text,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_v2_reserve(uuid,uuid,text,text,bigint) TO service_role;
