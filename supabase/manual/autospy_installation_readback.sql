-- Read-only Hartford installation gate. No credentials or SQL bodies returned.
-- This is a database readback, not a deployment or activation certificate.
WITH p AS (
 SELECT to_regprocedure('public.autospy_rollout_reserve_approved(text,text,text,text,text,text,text,text,text,integer,text,bigint)') AS approved,
 to_regprocedure('public.autospy_rollout_reserve(text,text,text,text,text,text,text,text,text,integer,text,bigint)') AS legacy,
 to_regprocedure('public.autospy_rollout_dispatch(text)') AS dispatch,
 to_regprocedure('public.autospy_rollout_cycle_claim(text,text,timestamptz,integer)') AS cycle,
 to_regprocedure('public.cron_secret_header()') AS vault
), checks AS (
 SELECT 'install' AS stage,'approved financial gateway installed and service-only' AS check_name,
 coalesce(approved IS NOT NULL AND has_function_privilege('service_role',approved,'EXECUTE') AND NOT has_function_privilege('anon',approved,'EXECUTE') AND NOT has_function_privilege('authenticated',approved,'EXECUTE'),false) AS ok FROM p
 UNION ALL SELECT 'install','legacy service reservation revoked',coalesce(legacy IS NOT NULL AND NOT has_function_privilege('service_role',legacy,'EXECUTE'),false) FROM p
 UNION ALL SELECT 'install','dispatch service-only',coalesce(dispatch IS NOT NULL AND has_function_privilege('service_role',dispatch,'EXECUTE') AND NOT has_function_privilege('anon',dispatch,'EXECUTE') AND NOT has_function_privilege('authenticated',dispatch,'EXECUTE'),false) FROM p
 UNION ALL SELECT 'install','cycle claim installed and service-only',coalesce(cycle IS NOT NULL AND has_function_privilege('service_role',cycle,'EXECUTE') AND NOT has_function_privilege('anon',cycle,'EXECUTE') AND NOT has_function_privilege('authenticated',cycle,'EXECUTE'),false) FROM p
 UNION ALL SELECT 'install','all three cycle tables exist and use RLS',count(*)=3 AND coalesce(bool_and(c.relrowsecurity),false) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('autospy_rollout_cycle','autospy_rollout_cycle_step','autospy_rollout_snapshot') AND c.relkind='r'
 UNION ALL SELECT 'install','vault cron header installed',vault IS NOT NULL FROM p
 UNION ALL SELECT 'hold','no active AutoSpy cron schedule',NOT EXISTS(SELECT 1 FROM cron.job WHERE active AND jobname ILIKE '%autospy%')
 UNION ALL SELECT 'hold','no open or uncertain rollout reservations',NOT EXISTS(SELECT 1 FROM public.autospy_rollout_ledger WHERE state IN ('reserved','dispatched','billing_uncertain'))
 UNION ALL SELECT 'hold','MarketCheck launch still not ready',EXISTS(SELECT 1 FROM public.marketcheck_launch_control WHERE id=1 AND state='not_ready')
 UNION ALL SELECT 'activation','current contract license and positive page rate agree',EXISTS(SELECT 1 FROM public.autospy_v2_license l JOIN public.autospy_rollout_rate r ON r.contract_ref=l.contract_ref WHERE l.provider='marketcheck' AND l.shared_cache_allowed AND l.valid_until>now() AND l.retention_seconds>0 AND r.endpoint='/v2/dealerships/inventory' AND r.basis='contract' AND r.microusd_per_unit>0 AND r.max_units_per_request=1)
)
SELECT stage,check_name,ok FROM checks ORDER BY stage,check_name;
