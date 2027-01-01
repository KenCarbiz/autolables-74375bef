-- AutoSpy Hartford release verification. Read-only; selects no secret.
-- Run before install (baseline), after install and after deploy. Each row is
-- one check with what was found; "ok" must be true before the next step.
WITH checks AS (
  SELECT 'cycle store installed' AS check_name,
         to_regprocedure('public.autospy_rollout_cycle_claim(text,text,timestamptz,integer)') IS NOT NULL AS ok,
         'autospy_rollout_cycle_claim present' AS detail
  UNION ALL
  SELECT 'cycle store not callable by anon or authenticated',
         coalesce(NOT bool_or(has_function_privilege(r, p.oid, 'EXECUTE')), true),
         string_agg(DISTINCT r || ':' || p.proname, ', ') FILTER (WHERE has_function_privilege(r, p.oid, 'EXECUTE'))
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    CROSS JOIN unnest(ARRAY['anon', 'authenticated']) r
   WHERE n.nspname = 'public' AND p.proname LIKE 'autospy_rollout_cycle%' OR (n.nspname = 'public' AND p.proname LIKE 'autospy_rollout_snapshot%')
  UNION ALL
  SELECT 'cycle tables have RLS on',
         coalesce(bool_and(c.relrowsecurity), false),
         string_agg(c.relname || '=' || c.relrowsecurity, ', ')
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname IN ('autospy_rollout_cycle', 'autospy_rollout_cycle_step', 'autospy_rollout_snapshot')
  UNION ALL
  SELECT 'spend ledger installed',
         to_regprocedure('public.autospy_rollout_summary(timestamptz)') IS NOT NULL, 'autospy_rollout_summary present'
  UNION ALL
  SELECT 'syndication contract rate recorded',
         EXISTS (SELECT 1 FROM public.autospy_rollout_rate WHERE endpoint = '/v2/dealerships/inventory' AND basis = 'contract' AND max_units_per_request = 1),
         (SELECT microusd_per_unit::text || ' microusd per page' FROM public.autospy_rollout_rate WHERE endpoint = '/v2/dealerships/inventory')
  UNION ALL
  SELECT 'global release on', EXISTS (SELECT 1 FROM public.autospy_release_controls WHERE scope = 'global' AND enabled), NULL
  UNION ALL
  SELECT 'Harte tenant not stopped',
         NOT EXISTS (SELECT 1 FROM public.autospy_release_controls WHERE scope = 'tenant:3f0f97f5-4151-4e32-88ef-e2d6fc5a3142' AND enabled = false), NULL
  UNION ALL
  SELECT 'MarketCheck launch state (activation is an owner step)',
         (SELECT NOT emergency_stop FROM public.marketcheck_launch_control WHERE id = 1),
         (SELECT state || CASE WHEN baseline_non_syndication THEN ', syndication paused' ELSE '' END FROM public.marketcheck_launch_control WHERE id = 1)
  UNION ALL
  SELECT 'Hartford watchlist active with 5 competitors',
         (SELECT count(*) = 5 FROM public.autospy_watchlist_members m JOIN public.autospy_watchlists w ON w.id = m.watchlist_id
           WHERE w.rooftop_id = '45cdc1e0-7e88-4b44-9d07-27369d74ab21' AND w.status = 'active' AND m.state = 'active'),
         (SELECT count(*)::text || ' active members' FROM public.autospy_watchlist_members m JOIN public.autospy_watchlists w ON w.id = m.watchlist_id
           WHERE w.rooftop_id = '45cdc1e0-7e88-4b44-9d07-27369d74ab21' AND w.status = 'active' AND m.state = 'active')
  UNION ALL
  SELECT 'Hartford inventory feed trusted in the last 36 hours',
         (SELECT last_trusted_at > now() - interval '36 hours' FROM public.inventory_store_state WHERE store_id = '45cdc1e0-7e88-4b44-9d07-27369d74ab21'),
         (SELECT last_trusted_at::text FROM public.inventory_store_state WHERE store_id = '45cdc1e0-7e88-4b44-9d07-27369d74ab21')
  UNION ALL
  SELECT 'no cron job holds a literal secret',
         NOT EXISTS (SELECT 1 FROM cron.job WHERE command ~* '(''x-cron-secret''\s*,\s*''[^'']+''|"x-cron-secret":\s*"[^"]+")'),
         (SELECT count(*)::text || ' jobs with a literal' FROM cron.job WHERE command ~* '(''x-cron-secret''\s*,\s*''[^'']+''|"x-cron-secret":\s*"[^"]+")')
  UNION ALL
  SELECT 'daily cycle not scheduled yet (expected before activation)',
         NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'autospy-daily-cycle'), NULL
  UNION ALL
  SELECT 'no paid AutoSpy request since the pilot pause',
         NOT EXISTS (SELECT 1 FROM public.provider_call_events WHERE caller IN ('autospy-collect', 'autospy-cycle') AND outcome = 'ok' AND at > '2026-12-17'),
         (SELECT count(*)::text || ' answered calls since 17 Dec' FROM public.provider_call_events WHERE caller IN ('autospy-collect', 'autospy-cycle') AND outcome = 'ok' AND at > '2026-12-17')
)
SELECT check_name, ok, detail FROM checks;
