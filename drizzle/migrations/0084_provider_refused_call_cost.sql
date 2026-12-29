-- A refused provider call is never sent and costs nothing. provider_call_admit
-- writes its planning price on the event before the account coordinator or the
-- gate itself can refuse, and provider_call_record only relabels the outcome,
-- so refused rows kept the price and read as spend. Zero it on every path that
-- marks a row budget_denied, and correct the rows already stored.
CREATE OR REPLACE FUNCTION public.provider_call_events_refused_cost()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.outcome = 'budget_denied' THEN
    NEW.estimated_cost_usd := 0;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.provider_call_events_refused_cost() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER provider_call_events_refused_cost
  BEFORE INSERT OR UPDATE OF outcome, estimated_cost_usd ON public.provider_call_events
  FOR EACH ROW EXECUTE FUNCTION public.provider_call_events_refused_cost();

UPDATE public.provider_call_events
   SET estimated_cost_usd = 0
 WHERE outcome = 'budget_denied' AND estimated_cost_usd IS DISTINCT FROM 0;
