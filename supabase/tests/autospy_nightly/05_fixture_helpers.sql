\set ON_ERROR_STOP 1
-- Synthetic fixture helpers, confined to this psql session's temporary schema.
CREATE FUNCTION pg_temp.nightly_ok(v boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF v IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',msg; END IF; RAISE NOTICE 'ok  %',msg; END $$;
CREATE FUNCTION pg_temp.nightly_rejects(command text,expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE command; RAISE EXCEPTION 'FAILED: expected %',expected;
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>expected THEN RAISE; END IF; END;
 RAISE NOTICE 'ok  rejects %',expected;
END $$;
CREATE FUNCTION pg_temp.nightly_setup() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
 INSERT INTO public.autospy_v2_license(provider,contract_ref,shared_cache_allowed,valid_until,retention_seconds)
 VALUES('marketcheck','SYNTHETIC_NIGHTLY_CONTRACT',true,clock_timestamp()+interval '2 days',86400)
 ON CONFLICT(provider) DO UPDATE SET contract_ref=excluded.contract_ref,shared_cache_allowed=true,
  valid_until=excluded.valid_until,retention_seconds=86400;
 INSERT INTO public.autospy_directory(id,provider,provider_dealer_id,name,franchises)
 SELECT 'nightly-synthetic-'||i,'marketcheck','NIGHTLY_SYNTHETIC_P'||i,'SYNTHETIC Chevrolet dealer '||i,ARRAY['CHEVROLET']
 FROM generate_series(1,5) i;
END $$;
CREATE FUNCTION pg_temp.nightly_watchlist(n integer) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE w uuid:=('71000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
 s uuid:=('72000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
 t uuid:='a0000000-0000-4000-8000-000000000001';
BEGIN
 INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES(s,t,'active');
 INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source)
 VALUES(t,s::text,'CHEVROLET','autospy','active',clock_timestamp()+interval '2 days','operator_pilot');
 INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES(w,t,s::text,'CHEVROLET','active');
 INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id,state)
 SELECT w,'nightly-synthetic-'||i,'pending' FROM generate_series(1,5) i;
 INSERT INTO public.autospy_v2_budget(tenant_id,rooftop_id,month_start,limit_microusd,enabled)
 VALUES(t,s::text,date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date,1000000,true);
 RETURN w;
END $$;
CREATE FUNCTION pg_temp.nightly_plan(n integer) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE fixture_watchlist uuid;
BEGIN
 fixture_watchlist:=pg_temp.nightly_watchlist(n);
 RETURN public.autospy_v2_nightly_plan_candidate(fixture_watchlist,'SYNTHETIC_NIGHTLY_CONTRACT',8,15,
 clock_timestamp()+interval '1 day','73000000-0000-4000-8000-000000000001','SYNTHETIC scratch plan'); END $$;
CREATE FUNCTION pg_temp.nightly_enable(p uuid) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.autospy_v2_nightly_enable_candidate(p,'73000000-0000-4000-8000-000000000001',
  'SYNTHETIC scratch enable','SYNTHETIC_ACCEPTANCE_NOT_PRODUCTION') $$;
CREATE FUNCTION pg_temp.nightly_stop(p uuid) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.autospy_v2_nightly_stop_candidate(p,'73000000-0000-4000-8000-000000000001','SYNTHETIC scratch stop') $$;
