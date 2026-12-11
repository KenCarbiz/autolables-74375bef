-- Shared request reservations: all sponsoring budgets change in one transaction.
-- No release, license, rate or budget is seeded by this migration.
CREATE TABLE IF NOT EXISTS public.autospy_v2_shared_request (
 request_id uuid PRIMARY KEY,
 operation text NOT NULL CHECK(operation IN ('inventory_page','enhanced_decode','listing_check')),
 total_microusd bigint NOT NULL CHECK(total_microusd>0),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.autospy_v2_shared_allocation (
 request_id uuid NOT NULL REFERENCES public.autospy_v2_shared_request(request_id) ON DELETE RESTRICT,
 tenant_id uuid NOT NULL,
 rooftop_id text NOT NULL,
 month_start date NOT NULL,
 reserved_microusd bigint NOT NULL CHECK(reserved_microusd>0),
 PRIMARY KEY(request_id,tenant_id,rooftop_id),
 FOREIGN KEY(tenant_id,rooftop_id,month_start) REFERENCES public.autospy_v2_budget(tenant_id,rooftop_id,month_start) ON DELETE RESTRICT
);
ALTER TABLE public.autospy_v2_shared_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_v2_shared_allocation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_v2_shared_request,public.autospy_v2_shared_allocation FROM PUBLIC,anon,authenticated;

-- Caller must derive sponsors from authorized watchlists and provider scope,
-- verify the provider contract and use the certified rate. This is not a public RPC.
CREATE OR REPLACE FUNCTION public.autospy_v2_reserve_shared(p_request uuid,p_operation text,p_total bigint,p_sponsors jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m date := date_trunc('month',now() AT TIME ZONE 'UTC')::date;
DECLARE n integer; i integer:=0; part bigint; s record; b public.autospy_v2_budget%ROWTYPE;
BEGIN
 IF p_request IS NULL OR p_total IS NULL OR p_total<=0 OR p_operation IS NULL OR p_operation NOT IN ('inventory_page','enhanced_decode','listing_check') THEN RETURN false; END IF;
 IF jsonb_typeof(p_sponsors) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 n:=jsonb_array_length(p_sponsors);
 IF n<1 OR n>1000 OR p_total<n THEN RETURN false; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_sponsors) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR coalesce(x->>'tenantId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR coalesce(length(trim(x->>'rooftopId')),0) NOT BETWEEN 1 AND 200) THEN RETURN false; END IF;
 IF (SELECT count(DISTINCT ( (x->>'tenantId')::uuid,x->>'rooftopId')) FROM jsonb_array_elements(p_sponsors) x)<>n THEN RETURN false; END IF;
 PERFORM 1 FROM public.autospy_v2_license WHERE provider='marketcheck' AND shared_cache_allowed AND valid_until>now() FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM public.autospy_release_controls WHERE scope='global' AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 -- Serialize duplicate shared request IDs, including concurrent replays.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 IF EXISTS(SELECT 1 FROM public.autospy_v2_shared_request WHERE request_id=p_request) THEN RETURN false; END IF;
 -- First pass: lock every budget in a stable order, validate each sponsor.
 FOR s IN SELECT (x->>'tenantId')::uuid AS tenant_id,x->>'rooftopId' AS rooftop_id FROM jsonb_array_elements(p_sponsors) x ORDER BY (x->>'tenantId')::uuid, (x->>'rooftopId') COLLATE "C" LOOP
   part:=p_total/n+CASE WHEN i<p_total%n THEN 1 ELSE 0 END; i:=i+1;
   IF EXISTS(SELECT 1 FROM public.autospy_release_controls WHERE scope='tenant:'||s.tenant_id::text AND NOT enabled) THEN RETURN false; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.autospy_entitlements e JOIN public.autospy_watchlists w ON w.tenant_id=e.tenant_id AND w.rooftop_id=e.rooftop_id AND w.oem=e.oem WHERE e.tenant_id=s.tenant_id AND e.rooftop_id=s.rooftop_id AND e.status='active' AND e.paid_through>now() AND w.status='active') THEN RETURN false; END IF;
   SELECT * INTO b FROM public.autospy_v2_budget WHERE tenant_id=s.tenant_id AND rooftop_id=s.rooftop_id AND month_start=m FOR UPDATE;
   IF NOT FOUND OR NOT b.enabled OR part>b.limit_microusd-b.reserved_microusd THEN RETURN false; END IF;
 END LOOP;
 INSERT INTO public.autospy_v2_shared_request(request_id,operation,total_microusd) VALUES(p_request,p_operation,p_total);
 i:=0;
 FOR s IN SELECT (x->>'tenantId')::uuid AS tenant_id,x->>'rooftopId' AS rooftop_id FROM jsonb_array_elements(p_sponsors) x ORDER BY (x->>'tenantId')::uuid, (x->>'rooftopId') COLLATE "C" LOOP
   part:=p_total/n+CASE WHEN i<p_total%n THEN 1 ELSE 0 END; i:=i+1;
   INSERT INTO public.autospy_v2_shared_allocation VALUES(p_request,s.tenant_id,s.rooftop_id,m,part);
   UPDATE public.autospy_v2_budget SET reserved_microusd=reserved_microusd+part WHERE tenant_id=s.tenant_id AND rooftop_id=s.rooftop_id AND month_start=m;
 END LOOP;
 RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.autospy_v2_reserve_shared(uuid,text,bigint,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_v2_reserve_shared(uuid,text,bigint,jsonb) TO service_role;
