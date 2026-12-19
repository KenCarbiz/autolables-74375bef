\set ON_ERROR_STOP on
CREATE TABLE public.provider_call_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, provider text NOT NULL, product text, caller text,
  outcome text NOT NULL, estimated_cost_usd numeric, http_status integer, note text, at timestamptz NOT NULL DEFAULT now());
INSERT INTO public.provider_call_events(provider,product,caller,outcome,estimated_cost_usd)
VALUES ('marketcheck','dealer_inventory_syndication','autospy-collect','budget_denied',1),
       ('marketcheck','dealer_inventory_syndication','autospy-collect','ok',1),
       ('firecrawl','scrape','crawl','budget_denied',0.01);
\i supabase/proposed/provider_refused_call_cost.sql
DO $$ BEGIN
  IF (SELECT sum(estimated_cost_usd) FROM public.provider_call_events WHERE outcome='budget_denied') <> 0 THEN RAISE EXCEPTION 'stored refusals still carry cost'; END IF;
  IF (SELECT estimated_cost_usd FROM public.provider_call_events WHERE outcome='ok') <> 1 THEN RAISE EXCEPTION 'a sent call lost its cost'; END IF;
  -- Gate refusal on insert.
  INSERT INTO public.provider_call_events(provider,product,caller,outcome,estimated_cost_usd) VALUES ('marketcheck','x','y','budget_denied',1);
  IF (SELECT estimated_cost_usd FROM public.provider_call_events ORDER BY id DESC LIMIT 1) <> 0 THEN RAISE EXCEPTION 'insert refusal kept cost'; END IF;
  -- Admitted, then refused by the account coordinator (provider_call_record).
  INSERT INTO public.provider_call_events(provider,product,caller,outcome,estimated_cost_usd) VALUES ('marketcheck','x','y','admitted',1);
  UPDATE public.provider_call_events SET outcome='budget_denied' WHERE id=(SELECT max(id) FROM public.provider_call_events);
  IF (SELECT estimated_cost_usd FROM public.provider_call_events ORDER BY id DESC LIMIT 1) <> 0 THEN RAISE EXCEPTION 'relabelled refusal kept cost'; END IF;
  -- Admitted then sent keeps its estimate.
  INSERT INTO public.provider_call_events(provider,product,caller,outcome,estimated_cost_usd) VALUES ('marketcheck','x','y','admitted',1);
  UPDATE public.provider_call_events SET outcome='ok', http_status=200 WHERE id=(SELECT max(id) FROM public.provider_call_events);
  IF (SELECT estimated_cost_usd FROM public.provider_call_events ORDER BY id DESC LIMIT 1) <> 1 THEN RAISE EXCEPTION 'sent call lost cost'; END IF;
  IF has_function_privilege('authenticated','public.provider_call_events_refused_cost()','EXECUTE') THEN RAISE EXCEPTION 'trigger fn exposed'; END IF;
END $$;
-- Replay is safe.
\i supabase/proposed/provider_refused_call_cost.sql
SELECT 'PASS refused provider calls report zero cost (6 checks, replay safe)';
