-- PROPOSED, NOT APPLIED. Durable storage for the AutoSpy daily cycle
-- (src/lib/autospy/rollout/orchestrator.ts rpcCycleStore): a lease per
-- rooftop/business date, one row per completed or failed step so a restart
-- resumes instead of repeating paid work, and immutable published snapshots.
-- Service role only. Creates no schedule and makes no provider call.

CREATE TABLE IF NOT EXISTS public.autospy_rollout_cycle (
  cycle_id text PRIMARY KEY CHECK (cycle_id ~ '^cycle:[^:]+:\d{4}-\d{2}-\d{2}$'),
  worker text,
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.autospy_rollout_cycle_step (
  cycle_id text NOT NULL REFERENCES public.autospy_rollout_cycle(cycle_id),
  step text NOT NULL CHECK (step IN ('preflight','collect','enrich','position','qa','publish','report')),
  status text NOT NULL CHECK (status IN ('done','failed')),
  output jsonb,
  error text CHECK (error IS NULL OR length(error) <= 500),
  attempts integer NOT NULL CHECK (attempts > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cycle_id, step)
);

CREATE TABLE IF NOT EXISTS public.autospy_rollout_snapshot (
  snapshot_id text PRIMARY KEY,
  cycle_id text NOT NULL REFERENCES public.autospy_rollout_cycle(cycle_id),
  rooftop_id text NOT NULL,
  business_date date NOT NULL,
  body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS autospy_rollout_snapshot_rooftop_idx ON public.autospy_rollout_snapshot (rooftop_id, business_date DESC);

ALTER TABLE public.autospy_rollout_cycle ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_rollout_cycle_step ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_rollout_snapshot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_rollout_cycle, public.autospy_rollout_cycle_step, public.autospy_rollout_snapshot FROM PUBLIC, anon, authenticated;

-- A published snapshot is evidence: it is never rewritten or removed.
CREATE OR REPLACE FUNCTION public.autospy_rollout_snapshot_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'autospy_rollout_snapshot is append-only' USING ERRCODE = 'P0001';
END $$;
DROP TRIGGER IF EXISTS autospy_rollout_snapshot_immutable ON public.autospy_rollout_snapshot;
CREATE TRIGGER autospy_rollout_snapshot_immutable BEFORE UPDATE OR DELETE ON public.autospy_rollout_snapshot
  FOR EACH ROW EXECUTE FUNCTION public.autospy_rollout_snapshot_immutable();

CREATE OR REPLACE FUNCTION public.autospy_rollout_cycle_claim(p_cycle_id text, p_worker text, p_now timestamptz, p_lease_ms integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_ok boolean;
BEGIN
  IF p_worker IS NULL OR length(p_worker) NOT BETWEEN 1 AND 120 OR p_lease_ms NOT BETWEEN 1000 AND 7200000 THEN
    RAISE EXCEPTION 'invalid_claim' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.autospy_rollout_cycle (cycle_id) VALUES (p_cycle_id) ON CONFLICT (cycle_id) DO NOTHING;
  UPDATE public.autospy_rollout_cycle
     SET worker = p_worker, lease_until = p_now + make_interval(secs => p_lease_ms / 1000.0), updated_at = now()
   WHERE cycle_id = p_cycle_id AND (worker IS NULL OR worker = p_worker OR lease_until IS NULL OR lease_until <= p_now)
  RETURNING true INTO v_ok;
  RETURN coalesce(v_ok, false);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_rollout_cycle_release(p_cycle_id text, p_worker text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE public.autospy_rollout_cycle SET worker = NULL, lease_until = NULL, updated_at = now()
   WHERE cycle_id = p_cycle_id AND worker = p_worker;
$$;

CREATE OR REPLACE FUNCTION public.autospy_rollout_cycle_get_step(p_cycle_id text, p_step text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('cycleId', cycle_id, 'step', step, 'status', status, 'output', output, 'error', error, 'attempts', attempts)
    FROM public.autospy_rollout_cycle_step WHERE cycle_id = p_cycle_id AND step = p_step;
$$;

-- A done step is final; a retry may only replace a failed one.
CREATE OR REPLACE FUNCTION public.autospy_rollout_cycle_put_step(p_cycle_id text, p_step text, p_status text, p_output jsonb, p_error text, p_attempts integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.autospy_rollout_cycle_step (cycle_id, step, status, output, error, attempts)
  VALUES (p_cycle_id, p_step, p_status, p_output, left(p_error, 500), p_attempts)
  ON CONFLICT (cycle_id, step) DO UPDATE
     SET status = EXCLUDED.status, output = EXCLUDED.output, error = EXCLUDED.error, attempts = EXCLUDED.attempts, updated_at = now()
   WHERE public.autospy_rollout_cycle_step.status = 'failed';
END $$;

CREATE OR REPLACE FUNCTION public.autospy_rollout_snapshot_put(p_snapshot_id text, p_cycle_id text, p_rooftop_id text, p_business_date date, p_body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb;
BEGIN
  INSERT INTO public.autospy_rollout_snapshot (snapshot_id, cycle_id, rooftop_id, business_date, body)
  VALUES (p_snapshot_id, p_cycle_id, p_rooftop_id, p_business_date, p_body) ON CONFLICT (snapshot_id) DO NOTHING;
  SELECT body INTO v FROM public.autospy_rollout_snapshot WHERE snapshot_id = p_snapshot_id;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_rollout_snapshot_get(p_snapshot_id text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT body FROM public.autospy_rollout_snapshot WHERE snapshot_id = p_snapshot_id;
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'autospy_rollout_cycle_claim(text,text,timestamptz,integer)', 'autospy_rollout_cycle_release(text,text)',
    'autospy_rollout_cycle_get_step(text,text)', 'autospy_rollout_cycle_put_step(text,text,text,jsonb,text,integer)',
    'autospy_rollout_snapshot_put(text,text,text,date,jsonb)', 'autospy_rollout_snapshot_get(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;
