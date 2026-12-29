-- Synthetic owner configuration for scratch databases only. Never run on a
-- hosted project: these are not approved rates or budgets.
UPDATE public.autospy_rollout_controls SET environment = 'sandbox', release_enabled = true, emergency_stop = false, changed_by = 'test' WHERE id;
DELETE FROM public.autospy_rollout_ledger;
DELETE FROM public.autospy_rollout_alert;
DELETE FROM public.autospy_rollout_ceiling;
DELETE FROM public.autospy_rollout_rate;
INSERT INTO public.autospy_rollout_rate VALUES
  ('/v2/dealerships/inventory', 1000000, 1, 'contract', 'SYN-CONTRACT-1', 'test', now()),
  ('/v2/decode/car/neovin/specs', 80000, 1, 'contract', 'SYN-CONTRACT-1', 'test', now()),
  ('/v2/batch/neovin/decode/jobs', 80000, 3000, 'contract', 'SYN-CONTRACT-1', 'test', now());
INSERT INTO public.autospy_rollout_ceiling (scope_kind, scope_key, period, cap_microusd, cap_count, budget_revision, approved_by, reason) VALUES
  ('account','*','month', 150000000, 3000, 'syn-r1', 'test', 'scratch'),
  ('account','*','day', 80000000, NULL, 'syn-r1', 'test', 'scratch'),
  ('product','autospy','month', 150000000, NULL, 'syn-r1', 'test', 'scratch'),
  ('rooftop','RT-0','month', 150000000, NULL, 'syn-r1', 'test', 'scratch'),
  ('category','syndication','month', 75000000, NULL, 'syn-r1', 'test', 'scratch'),
  ('category','startup_enrichment','month', 75000000, NULL, 'syn-r1', 'test', 'scratch'),
  ('category','recurring_enrichment','month', 75000000, NULL, 'syn-r1', 'test', 'scratch'),
  ('run','collection','run', 2000000, NULL, 'syn-r1', 'test', 'scratch'),
  ('run','enrichment','run', 75000000, NULL, 'syn-r1', 'test', 'scratch'),
  ('concurrent','*','open', 100000000, NULL, 'syn-r1', 'test', 'scratch'),
  ('syndication_pages','*','day', NULL, 2, 'syn-r1', 'test', 'scratch');
