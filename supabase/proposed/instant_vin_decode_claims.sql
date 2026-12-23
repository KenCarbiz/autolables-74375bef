-- PROPOSED, NOT APPLIED. Instant VIN phase 2: one paid decode per (tenant, VIN).
--
-- Live state read on 2026-12-22 (pg_catalog, read only): instant_vin_authorization
-- and instant_vin_pulls exist (drizzle 0093), the authorization row is enabled
-- with monthly_pull_cap = 100 and per_tenant_monthly_cap = 100 ("Harte INFINITI
-- pilot"), instant_vin_pulls holds 0 rows, and one tenant has
-- dealer_profiles.settings.instant_vin.enabled = true.
--
-- This ADDS, and changes nothing that exists:
--   instant_vin_tenant_authorization  which tenants may buy, their own caps, and
--                                     the AutoFilm rooftop a sister call must
--                                     come from (writable by service role only:
--                                     a tenant manager cannot self-activate);
--   instant_vin_claims                one row per decode attempt, written under a
--                                     lock BEFORE the provider is asked, then
--                                     settled with what happened;
--   instant_vin_claim_decode()        the atomic decision: authorized / in_flight
--                                     / recently_decoded / charge_uncertain / a
--                                     cap refusal. Idempotent on request_id;
--   instant_vin_settle_claim()        records the provider outcome;
--   instant_vin_request_metrics       latency per request, no vehicle data;
--   instant_vin_admin_summary()       System Controls read model;
--   an audit trigger on instant_vin_authorization.
-- Existing global caps in instant_vin_authorization still apply and are read
-- here; the live instant_vin_authorize_pull keeps working until the edge
-- function sees instant_vin_claim_decode exist (it then stops calling it).
-- Nothing here touches provider_call_* or the account coordinator; a claim
-- that is authorized is still subject to admitProviderCall.

ALTER TABLE public.instant_vin_authorization
  ADD COLUMN IF NOT EXISTS daily_pull_cap integer NOT NULL DEFAULT 0 CHECK (daily_pull_cap >= 0),
  ADD COLUMN IF NOT EXISTS reuse_window_seconds integer NOT NULL DEFAULT 1800 CHECK (reuse_window_seconds BETWEEN 0 AND 86400),
  ADD COLUMN IF NOT EXISTS pending_timeout_seconds integer NOT NULL DEFAULT 30 CHECK (pending_timeout_seconds BETWEEN 5 AND 600),
  ADD COLUMN IF NOT EXISTS updated_by text;
-- The per-tenant cap can never exceed the global cap.
ALTER TABLE public.instant_vin_authorization
  DROP CONSTRAINT IF EXISTS instant_vin_authorization_tenant_cap_le_global,
  ADD CONSTRAINT instant_vin_authorization_tenant_cap_le_global CHECK (per_tenant_monthly_cap <= monthly_pull_cap);

CREATE TABLE IF NOT EXISTS public.instant_vin_tenant_authorization (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE RESTRICT,
  enabled boolean NOT NULL DEFAULT false,
  monthly_cap integer NOT NULL DEFAULT 0 CHECK (monthly_cap >= 0),
  daily_cap integer NOT NULL DEFAULT 0 CHECK (daily_cap >= 0),
  per_employee_daily_cap integer NOT NULL DEFAULT 0 CHECK (per_employee_daily_cap >= 0),
  -- When set, a sister-app claim must name this AutoFilm rooftop as its actor.
  autofilm_rooftop_id uuid,
  note text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);

CREATE TABLE IF NOT EXISTS public.instant_vin_claims (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  vin text NOT NULL CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  requested_via text NOT NULL CHECK (requested_via IN ('member', 'sister_app')),
  request_id uuid,
  actor_rep_id uuid,
  actor_rooftop_id uuid,
  -- decision: what the gate answered. Only 'authorized' rows ever reach the provider.
  decision text NOT NULL CHECK (decision IN ('authorized', 'in_flight', 'recently_decoded', 'charge_uncertain',
    'not_authorized', 'tenant_not_authorized', 'rooftop_mismatch', 'daily_cap', 'monthly_cap', 'tenant_daily_cap',
    'tenant_monthly_cap', 'employee_daily_cap', 'invalid_request')),
  repurchase_confirmed boolean NOT NULL DEFAULT false,
  -- status: the provider outcome of an authorized claim. pending until settled.
  status text NOT NULL CHECK (status IN ('pending', 'succeeded', 'rejected', 'error', 'rate_limited', 'uncertain', 'not_sent', 'prevented')),
  http_status integer,
  latency_ms integer,
  provider_event_id bigint,
  at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz
);
CREATE INDEX IF NOT EXISTS instant_vin_claims_at_idx ON public.instant_vin_claims (at);
CREATE INDEX IF NOT EXISTS instant_vin_claims_tenant_vin_at_idx ON public.instant_vin_claims (tenant_id, vin, at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS instant_vin_claims_request_id_key ON public.instant_vin_claims (request_id) WHERE request_id IS NOT NULL;
-- Backstop for the lock: never two unsettled purchases of one VIN for one tenant.
CREATE UNIQUE INDEX IF NOT EXISTS instant_vin_claims_one_pending ON public.instant_vin_claims (tenant_id, vin) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS public.instant_vin_request_metrics (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  tenant_id uuid,
  want text NOT NULL CHECK (want IN ('preview', 'enrich', 'pdf')),
  state text NOT NULL,
  reason text,
  reused_session boolean NOT NULL DEFAULT false,
  decoded boolean NOT NULL DEFAULT false,
  total_ms integer NOT NULL CHECK (total_ms >= 0),
  decode_ms integer,
  enrich_ms integer,
  render_ms integer
);
CREATE INDEX IF NOT EXISTS instant_vin_request_metrics_at_idx ON public.instant_vin_request_metrics (at);

CREATE TABLE IF NOT EXISTS public.instant_vin_authorization_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  table_name text NOT NULL,
  row_key text NOT NULL,
  changed_by text,
  old_row jsonb,
  new_row jsonb
);

ALTER TABLE public.instant_vin_tenant_authorization ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instant_vin_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instant_vin_request_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instant_vin_authorization_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.instant_vin_tenant_authorization, public.instant_vin_claims, public.instant_vin_request_metrics,
  public.instant_vin_authorization_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.instant_vin_tenant_authorization TO service_role;
GRANT SELECT ON public.instant_vin_claims TO service_role;
GRANT SELECT, INSERT ON public.instant_vin_request_metrics TO service_role;
GRANT SELECT ON public.instant_vin_authorization_audit TO service_role;

CREATE OR REPLACE FUNCTION public.instant_vin_authorization_audit_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.instant_vin_authorization_audit (table_name, row_key, changed_by, old_row, new_row)
  VALUES (TG_TABLE_NAME, COALESCE((to_jsonb(NEW) ->> 'tenant_id'), (to_jsonb(NEW) ->> 'id'), (to_jsonb(OLD) ->> 'tenant_id'), (to_jsonb(OLD) ->> 'id')),
          COALESCE(NEW.updated_by, current_user), CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END, to_jsonb(NEW));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS instant_vin_authorization_audit ON public.instant_vin_authorization;
CREATE TRIGGER instant_vin_authorization_audit AFTER INSERT OR UPDATE ON public.instant_vin_authorization
  FOR EACH ROW EXECUTE FUNCTION public.instant_vin_authorization_audit_row();
DROP TRIGGER IF EXISTS instant_vin_tenant_authorization_audit ON public.instant_vin_tenant_authorization;
CREATE TRIGGER instant_vin_tenant_authorization_audit AFTER INSERT OR UPDATE ON public.instant_vin_tenant_authorization
  FOR EACH ROW EXECUTE FUNCTION public.instant_vin_authorization_audit_row();

CREATE OR REPLACE FUNCTION public.instant_vin_claim_decode(
  p_tenant_id uuid, p_vin text, p_via text, p_request_id uuid,
  p_actor_rep_id uuid, p_actor_rooftop_id uuid, p_confirm_repurchase boolean
) RETURNS TABLE (decision text, claim_id bigint, reason text, retry_after_ms integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  a public.instant_vin_authorization%ROWTYPE;
  t public.instant_vin_tenant_authorization%ROWTYPE;
  v_vin text := upper(trim(COALESCE(p_vin, '')));
  v_now timestamptz := now();
  v_month timestamptz := date_trunc('month', now(), 'UTC');
  v_day timestamptz := date_trunc('day', now(), 'UTC');
  v_prior public.instant_vin_claims%ROWTYPE;
  v_id bigint;
  v_all_m integer; v_all_d integer; v_t_m integer; v_t_d integer; v_e_d integer;
  v_decision text;
BEGIN
  IF p_tenant_id IS NULL OR v_vin !~ '^[A-HJ-NPR-Z0-9]{17}$' OR p_via IS NULL OR p_via NOT IN ('member', 'sister_app') THEN
    RETURN QUERY SELECT 'invalid_request'::text, NULL::bigint, 'invalid_request'::text, NULL::integer; RETURN;
  END IF;
  -- Two-int key: a namespace of its own, so no other advisory lock can collide with it.
  PERFORM pg_advisory_xact_lock(hashtext('instant_vin'), hashtext('claim_decode'));

  -- Idempotent: the same request id always gets the answer it got the first time.
  IF p_request_id IS NOT NULL THEN
    SELECT * INTO v_prior FROM public.instant_vin_claims c WHERE c.request_id = p_request_id;
    IF FOUND THEN
      IF v_prior.tenant_id <> p_tenant_id OR v_prior.vin <> v_vin THEN
        RETURN QUERY SELECT 'invalid_request'::text, NULL::bigint, 'request_id_reused'::text, NULL::integer; RETURN;
      END IF;
      RETURN QUERY SELECT CASE WHEN v_prior.decision = 'authorized' THEN 'in_flight' ELSE v_prior.decision END,
        NULL::bigint, 'duplicate_request'::text, 1500; RETURN;
    END IF;
  END IF;

  SELECT * INTO a FROM public.instant_vin_authorization WHERE id = 1;
  SELECT * INTO t FROM public.instant_vin_tenant_authorization WHERE tenant_id = p_tenant_id;

  -- A pending claim nobody settled within the timeout is treated as a possible charge.
  UPDATE public.instant_vin_claims SET status = 'uncertain', settled_at = v_now
   WHERE tenant_id = p_tenant_id AND vin = v_vin AND status = 'pending'
     AND at < v_now - make_interval(secs => COALESCE(a.pending_timeout_seconds, 30));

  SELECT * INTO v_prior FROM public.instant_vin_claims c
   WHERE c.tenant_id = p_tenant_id AND c.vin = v_vin AND c.decision = 'authorized'
   ORDER BY c.at DESC LIMIT 1;

  IF a.id IS NULL OR NOT a.enabled THEN v_decision := 'not_authorized';
  ELSIF t.tenant_id IS NULL OR NOT t.enabled THEN v_decision := 'tenant_not_authorized';
  ELSIF p_via = 'sister_app' AND t.autofilm_rooftop_id IS NOT NULL AND p_actor_rooftop_id IS DISTINCT FROM t.autofilm_rooftop_id THEN v_decision := 'rooftop_mismatch';
  ELSIF v_prior.id IS NOT NULL AND v_prior.status = 'pending' THEN v_decision := 'in_flight';
  ELSIF v_prior.id IS NOT NULL AND NOT COALESCE(p_confirm_repurchase, false)
        AND v_prior.at >= v_now - make_interval(secs => a.reuse_window_seconds)
        AND v_prior.status IN ('succeeded', 'uncertain') THEN
    v_decision := CASE WHEN v_prior.status = 'succeeded' THEN 'recently_decoded' ELSE 'charge_uncertain' END;
  END IF;

  IF v_decision IS NULL THEN
    -- Caps count every claim that reached, or may have reached, the provider.
    SELECT count(*) FILTER (WHERE c.at >= v_month)::integer,
           count(*) FILTER (WHERE c.at >= v_day)::integer,
           count(*) FILTER (WHERE c.at >= v_month AND c.tenant_id = p_tenant_id)::integer,
           count(*) FILTER (WHERE c.at >= v_day AND c.tenant_id = p_tenant_id)::integer,
           count(*) FILTER (WHERE c.at >= v_day AND c.tenant_id = p_tenant_id AND p_actor_rep_id IS NOT NULL AND c.actor_rep_id = p_actor_rep_id)::integer
      INTO v_all_m, v_all_d, v_t_m, v_t_d, v_e_d
      FROM public.instant_vin_claims c
     WHERE c.decision = 'authorized' AND c.status IN ('pending', 'succeeded', 'rejected', 'error', 'uncertain') AND c.at >= v_month;
    -- The live ledger of the per-pull gate counts too, so moving to claims does not reset the month.
    v_all_m := v_all_m + (SELECT count(*)::integer FROM public.instant_vin_pulls p WHERE p.at >= v_month);
    v_t_m := v_t_m + (SELECT count(*)::integer FROM public.instant_vin_pulls p WHERE p.at >= v_month AND p.tenant_id = p_tenant_id);
    IF v_all_d >= a.daily_pull_cap THEN v_decision := 'daily_cap';
    ELSIF v_all_m >= a.monthly_pull_cap THEN v_decision := 'monthly_cap';
    ELSIF v_t_m >= LEAST(t.monthly_cap, a.per_tenant_monthly_cap) THEN v_decision := 'tenant_monthly_cap';
    ELSIF v_t_d >= t.daily_cap THEN v_decision := 'tenant_daily_cap';
    ELSIF p_actor_rep_id IS NOT NULL AND t.per_employee_daily_cap > 0 AND v_e_d >= t.per_employee_daily_cap THEN v_decision := 'employee_daily_cap';
    ELSE v_decision := 'authorized';
    END IF;
  END IF;

  INSERT INTO public.instant_vin_claims (tenant_id, vin, requested_via, request_id, actor_rep_id, actor_rooftop_id, decision, repurchase_confirmed, status)
  VALUES (p_tenant_id, v_vin, p_via, p_request_id, p_actor_rep_id, p_actor_rooftop_id, v_decision, COALESCE(p_confirm_repurchase, false),
          CASE WHEN v_decision = 'authorized' THEN 'pending' ELSE 'prevented' END)
  RETURNING id INTO v_id;
  RETURN QUERY SELECT v_decision, CASE WHEN v_decision = 'authorized' THEN v_id ELSE NULL END, v_decision,
    CASE WHEN v_decision = 'in_flight' THEN 1500 ELSE NULL END;
END $$;

CREATE OR REPLACE FUNCTION public.instant_vin_settle_claim(
  p_claim_id bigint, p_outcome text, p_http_status integer, p_latency_ms integer, p_provider_event_id bigint
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_rows integer;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('succeeded', 'rejected', 'error', 'rate_limited', 'uncertain', 'not_sent') THEN RETURN false; END IF;
  -- Settles once: a late settlement never overwrites an outcome already recorded.
  UPDATE public.instant_vin_claims SET status = p_outcome, http_status = p_http_status, latency_ms = p_latency_ms,
         provider_event_id = p_provider_event_id, settled_at = now()
   WHERE id = p_claim_id AND decision = 'authorized' AND status = 'pending';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END $$;

CREATE OR REPLACE FUNCTION public.instant_vin_admin_summary(p_days integer DEFAULT 30) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH w AS (SELECT now() - make_interval(days => GREATEST(1, LEAST(COALESCE(p_days, 30), 366))) AS since),
  c AS (SELECT * FROM public.instant_vin_claims, w WHERE at >= w.since),
  m AS (SELECT * FROM public.instant_vin_request_metrics, w WHERE at >= w.since)
  SELECT jsonb_build_object(
    'authorization', (SELECT to_jsonb(x) FROM public.instant_vin_authorization x WHERE id = 1),
    'tenants', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.tenant_id), '[]'::jsonb) FROM public.instant_vin_tenant_authorization x),
    'claims_by_decision', (SELECT COALESCE(jsonb_object_agg(decision, n), '{}'::jsonb) FROM (SELECT decision, count(*) n FROM c GROUP BY decision) s),
    'claims_by_status', (SELECT COALESCE(jsonb_object_agg(status, n), '{}'::jsonb) FROM (SELECT status, count(*) n FROM c WHERE decision = 'authorized' GROUP BY status) s),
    'duplicates_prevented', (SELECT count(*) FROM c WHERE decision IN ('in_flight', 'recently_decoded', 'charge_uncertain')),
    'repurchases_confirmed', (SELECT count(*) FROM c WHERE decision = 'authorized' AND repurchase_confirmed),
    'session_reuses', (SELECT count(*) FROM m WHERE reused_session),
    'latency_ms', (SELECT jsonb_build_object(
        'n', count(*),
        'p50', percentile_cont(0.5) WITHIN GROUP (ORDER BY total_ms),
        'p95', percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms),
        'p99', percentile_cont(0.99) WITHIN GROUP (ORDER BY total_ms)) FROM m WHERE decoded),
    'reuse_latency_ms', (SELECT jsonb_build_object(
        'n', count(*),
        'p50', percentile_cont(0.5) WITHIN GROUP (ORDER BY total_ms),
        'p95', percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms)) FROM m WHERE reused_session),
    'legacy_pulls_this_month', (SELECT count(*) FROM public.instant_vin_pulls WHERE at >= date_trunc('month', now(), 'UTC'))
  );
$$;

REVOKE ALL ON FUNCTION public.instant_vin_claim_decode(uuid, text, text, uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.instant_vin_settle_claim(bigint, text, integer, integer, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.instant_vin_admin_summary(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.instant_vin_authorization_audit_row() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.instant_vin_claim_decode(uuid, text, text, uuid, uuid, uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.instant_vin_settle_claim(bigint, text, integer, integer, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.instant_vin_admin_summary(integer) TO service_role;
