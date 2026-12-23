-- PROPOSED, NOT APPLIED. Instant VIN pull ledger v2 (Phase 2 cost controls).
--
-- Builds on migration 0093, which is applied and enabled in production
-- (instant_vin_authorization, instant_vin_pulls, instant_vin_authorize_pull).
-- Version 1 is left exactly as it is: the edge function calls v2 and falls
-- back to v1 while v2 is absent, so this can land before or after the
-- function and nothing breaks in between.
--
-- What it adds:
--   - on the one authorization row: an emergency stop that refuses every pull
--     whatever else is set, optional daily caps (all rooftops and per
--     rooftop; NULL means no daily cap), a duplicate window, and a switch per
--     product (AutoLabels, AutoFilm);
--   - on each pull: the product, the caller's request id, the provider's
--     outcome, HTTP status, latency and finish time;
--   - instant_vin_authorize_pull_v2: the same global advisory lock as v1, so
--     v1 and v2 callers serialize against each other, and refusals checked in
--     this order: invalid_request, emergency_stop, not_authorized,
--     product_disabled, in_flight, duplicate_recent_pull, daily_cap,
--     tenant_daily_cap, monthly_cap, tenant_monthly_cap. Every recorded row
--     counts toward the caps whatever its outcome;
--   - instant_vin_finish_pull: records the provider's answer on a pull once.
--
-- The one behaviour change once applied: a VIN decoded for a rooftop within
-- duplicate_window_minutes (default 60) is not bought again for that rooftop;
-- the caller is told when to retry. 0 turns the window off. Every other
-- default keeps today's limits (no daily cap, both products on, not stopped).
--
-- Both functions are SECURITY DEFINER with a pinned search_path and are
-- executable by service_role only. No other table, function or budget is
-- touched. Rollback: 20261223090000_instant_vin_pull_ledger_v2.rollback.sql
-- (run the Super Admin controls' rollback first if that is applied: it reads
-- these columns).

ALTER TABLE public.instant_vin_authorization
  ADD COLUMN IF NOT EXISTS emergency_stop boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS emergency_note text,
  ADD COLUMN IF NOT EXISTS daily_pull_cap integer NULL CHECK (daily_pull_cap IS NULL OR daily_pull_cap >= 0),
  ADD COLUMN IF NOT EXISTS per_tenant_daily_cap integer NULL CHECK (per_tenant_daily_cap IS NULL OR per_tenant_daily_cap >= 0),
  ADD COLUMN IF NOT EXISTS duplicate_window_minutes integer NOT NULL DEFAULT 60 CHECK (duplicate_window_minutes BETWEEN 0 AND 10080),
  ADD COLUMN IF NOT EXISTS product_autolabels boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS product_autofilm boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS updated_by uuid;

ALTER TABLE public.instant_vin_pulls
  ADD COLUMN IF NOT EXISTS product text CHECK (product IN ('autolabels', 'autofilm')),
  ADD COLUMN IF NOT EXISTS request_id uuid,
  ADD COLUMN IF NOT EXISTS outcome text CHECK (outcome IN ('ok', 'unsupported', 'rate_limited', 'timeout', 'error')),
  ADD COLUMN IF NOT EXISTS http_status integer,
  ADD COLUMN IF NOT EXISTS latency_ms integer,
  ADD COLUMN IF NOT EXISTS finished_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS instant_vin_pulls_request_id_key ON public.instant_vin_pulls (request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS instant_vin_pulls_tenant_vin_at_idx ON public.instant_vin_pulls (tenant_id, vin, at DESC);

CREATE OR REPLACE FUNCTION public.instant_vin_authorize_pull_v2(p_tenant_id uuid, p_vin text, p_via text, p_product text, p_request_id uuid)
RETURNS TABLE (
  authorized boolean, reason text, pull_id bigint, month_pulls integer, monthly_pull_cap integer,
  day_pulls integer, daily_pull_cap integer, retry_after_seconds integer
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  a public.instant_vin_authorization%ROWTYPE;
  v_vin text := upper(trim(COALESCE(p_vin, '')));
  v_month timestamptz := date_trunc('month', now());
  v_day timestamptz := date_trunc('day', now());
  v_month_all integer; v_month_tenant integer; v_day_all integer; v_day_tenant integer;
  v_last timestamptz; v_id bigint;
BEGIN
  IF p_tenant_id IS NULL OR p_request_id IS NULL OR v_vin !~ '^[A-HJ-NPR-Z0-9]{17}$'
     OR p_via IS NULL OR p_via NOT IN ('member', 'sister_app')
     OR p_product IS NULL OR p_product NOT IN ('autolabels', 'autofilm') THEN
    RETURN QUERY SELECT false, 'invalid_request'::text, NULL::bigint, NULL::integer, NULL::integer, NULL::integer, NULL::integer, NULL::integer;
    RETURN;
  END IF;
  -- The same key as v1: one queue for every pull, whichever version asks.
  PERFORM pg_advisory_xact_lock(hashtext('instant_vin_authorize_pull'));
  IF EXISTS (SELECT 1 FROM public.instant_vin_pulls WHERE request_id = p_request_id) THEN
    RETURN QUERY SELECT false, 'invalid_request'::text, NULL::bigint, NULL::integer, NULL::integer, NULL::integer, NULL::integer, NULL::integer;
    RETURN;
  END IF;

  SELECT * INTO a FROM public.instant_vin_authorization WHERE id = 1;
  IF FOUND AND a.emergency_stop THEN
    RETURN QUERY SELECT false, 'emergency_stop'::text, NULL::bigint, NULL::integer, a.monthly_pull_cap, NULL::integer, a.daily_pull_cap, NULL::integer;
    RETURN;
  END IF;
  IF NOT FOUND OR NOT a.enabled THEN
    RETURN QUERY SELECT false, 'not_authorized'::text, NULL::bigint, NULL::integer, COALESCE(a.monthly_pull_cap, 0), NULL::integer, a.daily_pull_cap, NULL::integer;
    RETURN;
  END IF;
  IF (p_product = 'autolabels' AND NOT a.product_autolabels) OR (p_product = 'autofilm' AND NOT a.product_autofilm) THEN
    RETURN QUERY SELECT false, 'product_disabled'::text, NULL::bigint, NULL::integer, a.monthly_pull_cap, NULL::integer, a.daily_pull_cap, NULL::integer;
    RETURN;
  END IF;

  -- A pull with no outcome yet is another isolate's decode still running. A v1
  -- row never gets an outcome, so it reads as in flight for its first 120 s only.
  SELECT max(p.at) INTO v_last FROM public.instant_vin_pulls p
   WHERE p.tenant_id = p_tenant_id AND p.vin = v_vin AND p.outcome IS NULL AND p.at > now() - interval '120 seconds';
  IF v_last IS NOT NULL THEN
    RETURN QUERY SELECT false, 'in_flight'::text, NULL::bigint, NULL::integer, a.monthly_pull_cap, NULL::integer, a.daily_pull_cap,
      GREATEST(1, ceil(extract(epoch FROM (v_last + interval '120 seconds' - now())))::integer);
    RETURN;
  END IF;
  IF a.duplicate_window_minutes > 0 THEN
    SELECT max(p.at) INTO v_last FROM public.instant_vin_pulls p
     WHERE p.tenant_id = p_tenant_id AND p.vin = v_vin AND p.outcome = 'ok'
       AND p.at > now() - make_interval(mins => a.duplicate_window_minutes);
    IF v_last IS NOT NULL THEN
      RETURN QUERY SELECT false, 'duplicate_recent_pull'::text, NULL::bigint, NULL::integer, a.monthly_pull_cap, NULL::integer, a.daily_pull_cap,
        GREATEST(1, ceil(extract(epoch FROM (v_last + make_interval(mins => a.duplicate_window_minutes) - now())))::integer);
      RETURN;
    END IF;
  END IF;

  SELECT count(*)::integer,
         (count(*) FILTER (WHERE p.tenant_id = p_tenant_id))::integer,
         (count(*) FILTER (WHERE p.at >= v_day))::integer,
         (count(*) FILTER (WHERE p.at >= v_day AND p.tenant_id = p_tenant_id))::integer
    INTO v_month_all, v_month_tenant, v_day_all, v_day_tenant
    FROM public.instant_vin_pulls p WHERE p.at >= v_month;
  IF a.daily_pull_cap IS NOT NULL AND v_day_all >= a.daily_pull_cap THEN
    RETURN QUERY SELECT false, 'daily_cap'::text, NULL::bigint, v_month_all, a.monthly_pull_cap, v_day_all, a.daily_pull_cap, NULL::integer;
    RETURN;
  END IF;
  IF a.per_tenant_daily_cap IS NOT NULL AND v_day_tenant >= a.per_tenant_daily_cap THEN
    RETURN QUERY SELECT false, 'tenant_daily_cap'::text, NULL::bigint, v_month_all, a.monthly_pull_cap, v_day_all, a.daily_pull_cap, NULL::integer;
    RETURN;
  END IF;
  IF v_month_all >= a.monthly_pull_cap THEN
    RETURN QUERY SELECT false, 'monthly_cap'::text, NULL::bigint, v_month_all, a.monthly_pull_cap, v_day_all, a.daily_pull_cap, NULL::integer;
    RETURN;
  END IF;
  IF v_month_tenant >= a.per_tenant_monthly_cap THEN
    RETURN QUERY SELECT false, 'tenant_monthly_cap'::text, NULL::bigint, v_month_all, a.monthly_pull_cap, v_day_all, a.daily_pull_cap, NULL::integer;
    RETURN;
  END IF;

  INSERT INTO public.instant_vin_pulls (tenant_id, vin, requested_via, product, request_id)
  VALUES (p_tenant_id, v_vin, p_via, p_product, p_request_id)
  RETURNING id INTO v_id;
  RETURN QUERY SELECT true, NULL::text, v_id, v_month_all + 1, a.monthly_pull_cap, v_day_all + 1, a.daily_pull_cap, NULL::integer;
END $$;
REVOKE ALL ON FUNCTION public.instant_vin_authorize_pull_v2(uuid, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.instant_vin_authorize_pull_v2(uuid, text, text, text, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.instant_vin_finish_pull(p_pull_id bigint, p_outcome text, p_http_status integer, p_latency_ms integer)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_pull_id IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('ok', 'unsupported', 'rate_limited', 'timeout', 'error') THEN
    RETURN false;
  END IF;
  UPDATE public.instant_vin_pulls
     SET outcome = p_outcome, http_status = p_http_status,
         latency_ms = CASE WHEN p_latency_ms >= 0 THEN p_latency_ms END, finished_at = now()
   WHERE id = p_pull_id AND outcome IS NULL;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.instant_vin_finish_pull(bigint, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.instant_vin_finish_pull(bigint, text, integer, integer) TO service_role;
