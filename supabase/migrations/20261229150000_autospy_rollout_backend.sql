-- AutoSpy national rollout backend: shared VIN intelligence registry, VIN
-- enrichment claims, and the AutoSpy spend-ceiling ledger.
--
-- Promoted from supabase/proposed/autospy_rollout_backend.sql (PR #272).
-- Idempotent: safe to run twice. Installs with release off and no contract
-- rates, so every AutoSpy reservation is refused until the owner adds rates
-- and enables release. Nothing calls these functions yet.
--
-- The ledger here is the AutoSpy-specific hierarchy (product, rooftop,
-- category, endpoint, run, day, concurrent exposure). It sits UNDER the
-- existing account gate (provider_call_admit_v2 + provider_reserve and the
-- 3,000-call internal ceiling), which every MarketCheck call still passes.
-- Both must grant; a refusal by either means no dispatch.
--
-- Every table is service-only: RLS on, no policy for anon or authenticated,
-- and no grants to them. Functions are SECURITY DEFINER with a pinned
-- search_path and are executable by service_role only.

-- ---------------------------------------------------------------- registry
CREATE TABLE IF NOT EXISTS public.autospy_vin_registry (
  vin text PRIMARY KEY CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  model_year integer,
  make text,
  model text,
  trim_name text,
  oem_version text,
  body text,
  engine text,
  transmission text,
  drivetrain text,
  exterior_color text,
  interior_color text,
  standard_equipment text[],
  installed_equipment text[],
  option_codes text[],
  package_codes text[],
  factory_accessories text[],
  base_msrp_cents bigint CHECK (base_msrp_cents IS NULL OR base_msrp_cents > 0),
  option_msrp_cents bigint CHECK (option_msrp_cents IS NULL OR option_msrp_cents >= 0),
  destination_cents bigint CHECK (destination_cents IS NULL OR destination_cents >= 0),
  total_msrp_cents bigint CHECK (total_msrp_cents IS NULL OR total_msrp_cents > 0),
  field_sources jsonb NOT NULL DEFAULT '{}'::jsonb,
  decoder_revision text,
  conflicts text[] NOT NULL DEFAULT '{}',
  completeness text NOT NULL CHECK (completeness IN ('exact_build','model_comparison','insufficient')),
  verified_at timestamptz NOT NULL,
  retain_until timestamptz,
  reuse_scope text[] NOT NULL CHECK (reuse_scope <@ ARRAY['autospy','autolabels','marketpass','autofilm']::text[] AND cardinality(reuse_scope) > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.autospy_vin_registry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_vin_registry FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.autospy_vin_registry TO service_role;
CREATE INDEX IF NOT EXISTS autospy_vin_registry_model_idx ON public.autospy_vin_registry (upper(make), model_year, upper(model), upper(trim_name));

CREATE TABLE IF NOT EXISTS public.autospy_vin_enrichment_claim (
  vin text PRIMARY KEY CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  claim_id uuid NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
ALTER TABLE public.autospy_vin_enrichment_claim ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_vin_enrichment_claim FROM PUBLIC, anon, authenticated;

-- Claims the VINs that still need decoding. A VIN with a live claim, or with a
-- registry row sufficient for the purpose and inside retention, is skipped, so
-- concurrent planners never decode the same VIN twice. A price change, dealer
-- transfer or provider change is not an input.
CREATE OR REPLACE FUNCTION public.autospy_claim_vin_enrichment(p_vins text[], p_claim uuid, p_purpose text, p_ttl_seconds integer DEFAULT 3600)
RETURNS TABLE (vin text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_claim IS NULL OR p_purpose NOT IN ('model_comparison','exact_build') OR p_ttl_seconds NOT BETWEEN 60 AND 86400 OR cardinality(p_vins) > 3000 THEN
    RAISE EXCEPTION 'invalid_claim_request';
  END IF;
  DELETE FROM public.autospy_vin_enrichment_claim c WHERE c.expires_at <= now();
  RETURN QUERY
  WITH wanted AS (
    SELECT DISTINCT upper(v) AS vin FROM unnest(p_vins) v WHERE upper(v) ~ '^[A-HJ-NPR-Z0-9]{17}$'
  ), needed AS (
    SELECT w.vin FROM wanted w
    LEFT JOIN public.autospy_vin_registry r ON r.vin = w.vin AND (r.retain_until IS NULL OR r.retain_until > now())
    WHERE r.vin IS NULL
       OR (p_purpose = 'exact_build' AND r.completeness <> 'exact_build' AND cardinality(r.conflicts) = 0 AND upper(coalesce(r.make,'')) <> 'INFINITI')
       OR (p_purpose = 'exact_build' AND cardinality(r.conflicts) > 0)
       OR (p_purpose = 'model_comparison' AND r.completeness = 'insufficient')
  ), ins AS (
    INSERT INTO public.autospy_vin_enrichment_claim AS c (vin, claim_id, expires_at)
    SELECT n.vin, p_claim, now() + make_interval(secs => p_ttl_seconds) FROM needed n
    ON CONFLICT ON CONSTRAINT autospy_vin_enrichment_claim_pkey DO NOTHING
    RETURNING c.vin
  )
  SELECT ins.vin FROM ins ORDER BY 1;
END $$;

-- ------------------------------------------------------- spend ceilings
CREATE TABLE IF NOT EXISTS public.autospy_rollout_controls (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  environment text NOT NULL CHECK (environment IN ('local','ci','sandbox','production')),
  release_enabled boolean NOT NULL DEFAULT false,
  emergency_stop boolean NOT NULL DEFAULT false,
  changed_by text,
  changed_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.autospy_rollout_controls (id, environment, release_enabled, emergency_stop, changed_by)
VALUES (true, 'production', false, false, 'proposal_default') ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.autospy_rollout_rate (
  endpoint text PRIMARY KEY,
  microusd_per_unit bigint NOT NULL CHECK (microusd_per_unit >= 0),
  max_units_per_request integer NOT NULL CHECK (max_units_per_request BETWEEN 1 AND 3000),
  basis text NOT NULL CHECK (basis = 'contract'),
  contract_ref text NOT NULL CHECK (length(trim(contract_ref)) > 0),
  approved_by text NOT NULL CHECK (length(trim(approved_by)) > 0),
  approved_at timestamptz NOT NULL
);

-- scope_kind/scope_key: account/*, product/<product>, rooftop/<id>, category/<category>, endpoint/<path>.
-- Production allowances start absent (zero). A missing row refuses the request.
CREATE TABLE IF NOT EXISTS public.autospy_rollout_ceiling (
  scope_kind text NOT NULL CHECK (scope_kind IN ('account','product','rooftop','category','endpoint','run','concurrent','syndication_pages')),
  scope_key text NOT NULL,
  period text NOT NULL CHECK (period IN ('day','month','run','open')),
  cap_microusd bigint CHECK (cap_microusd IS NULL OR cap_microusd >= 0),
  cap_count integer CHECK (cap_count IS NULL OR cap_count >= 0),
  budget_revision text NOT NULL,
  approved_by text NOT NULL CHECK (length(trim(approved_by)) > 0),
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  approved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_kind, scope_key, period),
  CHECK (cap_microusd IS NOT NULL OR cap_count IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.autospy_rollout_ceiling_history (
  id bigserial PRIMARY KEY,
  scope_kind text NOT NULL, scope_key text NOT NULL, period text NOT NULL,
  old_cap_microusd bigint, new_cap_microusd bigint, old_cap_count integer, new_cap_count integer,
  budget_revision text NOT NULL, approved_by text NOT NULL, reason text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.autospy_rollout_ceiling_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.approved_by IS NOT DISTINCT FROM OLD.approved_by AND NEW.reason IS NOT DISTINCT FROM OLD.reason
     AND (NEW.cap_microusd IS DISTINCT FROM OLD.cap_microusd OR NEW.cap_count IS DISTINCT FROM OLD.cap_count) THEN
    RAISE EXCEPTION 'ceiling_change_needs_new_approval_and_reason';
  END IF;
  INSERT INTO public.autospy_rollout_ceiling_history (scope_kind, scope_key, period, old_cap_microusd, new_cap_microusd, old_cap_count, new_cap_count, budget_revision, approved_by, reason)
  VALUES (NEW.scope_kind, NEW.scope_key, NEW.period,
          CASE WHEN TG_OP = 'UPDATE' THEN OLD.cap_microusd END, NEW.cap_microusd,
          CASE WHEN TG_OP = 'UPDATE' THEN OLD.cap_count END, NEW.cap_count,
          NEW.budget_revision, NEW.approved_by, NEW.reason);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS autospy_rollout_ceiling_audit ON public.autospy_rollout_ceiling;
CREATE TRIGGER autospy_rollout_ceiling_audit AFTER INSERT OR UPDATE ON public.autospy_rollout_ceiling
  FOR EACH ROW EXECUTE FUNCTION public.autospy_rollout_ceiling_audit();

CREATE TABLE IF NOT EXISTS public.autospy_rollout_ledger (
  request_id text PRIMARY KEY CHECK (length(request_id) BETWEEN 4 AND 200),
  caller text NOT NULL,
  environment text NOT NULL,
  product text NOT NULL,
  tenant_id text NOT NULL,
  rooftop_id text NOT NULL,
  endpoint text NOT NULL,
  category text NOT NULL CHECK (category IN ('startup_enrichment','recurring_enrichment','syndication','discovery','listing_detail','history')),
  run_id text NOT NULL,
  units integer NOT NULL CHECK (units > 0),
  priority text NOT NULL CHECK (priority IN ('essential','scheduled','discretionary')),
  state text NOT NULL CHECK (state IN ('reserved','dispatched','settled','billing_uncertain','released','refused')),
  reserved_microusd bigint NOT NULL CHECK (reserved_microusd >= 0),
  settled_microusd bigint CHECK (settled_microusd IS NULL OR settled_microusd >= 0),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS autospy_rollout_ledger_month_idx ON public.autospy_rollout_ledger (date_trunc('month', created_at AT TIME ZONE 'UTC'), state);

CREATE TABLE IF NOT EXISTS public.autospy_rollout_alert (
  alert_key text PRIMARY KEY,
  kind text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('info','warning','critical')),
  scope text NOT NULL,
  message text NOT NULL,
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  occurrences integer NOT NULL DEFAULT 1,
  acknowledged_by text,
  acknowledged_at timestamptz
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['autospy_rollout_controls','autospy_rollout_rate','autospy_rollout_ceiling','autospy_rollout_ceiling_history','autospy_rollout_ledger','autospy_rollout_alert'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO service_role', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_rollout_note(p_key text, p_kind text, p_severity text, p_scope text, p_message text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO public.autospy_rollout_alert (alert_key, kind, severity, scope, message)
  VALUES (p_key, p_kind, p_severity, p_scope, p_message)
  ON CONFLICT (alert_key) DO UPDATE SET occurrences = autospy_rollout_alert.occurrences + 1, last_at = now();
$$;

-- Used exposure for one scope: settled amounts plus every open reservation
-- (reserved, dispatched, billing_uncertain) in the period.
CREATE OR REPLACE FUNCTION public.autospy_rollout_used(p_kind text, p_key text, p_period text, p_run text, p_at timestamptz)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(CASE WHEN l.state = 'settled' THEN coalesce(l.settled_microusd, l.reserved_microusd) ELSE l.reserved_microusd END), 0)::bigint
  FROM public.autospy_rollout_ledger l
  WHERE l.state IN ('reserved','dispatched','billing_uncertain','settled')
    AND (p_period <> 'month' OR date_trunc('month', l.created_at AT TIME ZONE 'UTC') = date_trunc('month', p_at AT TIME ZONE 'UTC'))
    AND (p_period <> 'day' OR (l.created_at AT TIME ZONE 'UTC')::date = (p_at AT TIME ZONE 'UTC')::date)
    AND (p_period <> 'run' OR l.run_id = p_run)
    AND (p_period <> 'open' OR l.state IN ('reserved','dispatched','billing_uncertain'))
    AND CASE p_kind WHEN 'product' THEN l.product = p_key WHEN 'rooftop' THEN l.rooftop_id = p_key
                    WHEN 'category' THEN l.category = p_key WHEN 'endpoint' THEN l.endpoint = p_key ELSE true END;
$$;

CREATE OR REPLACE FUNCTION public.autospy_rollout_reserve(
  p_request_id text, p_caller text, p_environment text, p_product text, p_tenant_id text, p_rooftop_id text,
  p_endpoint text, p_category text, p_run_id text, p_units integer, p_priority text, p_estimate_microusd bigint DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  c public.autospy_rollout_controls;
  r public.autospy_rollout_rate;
  prior public.autospy_rollout_ledger;
  amount bigint;
  cap record;
  used bigint;
  pages integer;
  calls integer;
  now_at timestamptz := now();
  checks text[][] := ARRAY[
    ARRAY['account','*','day'], ARRAY['account','*','month'], ARRAY['product', p_product, 'month'],
    ARRAY['rooftop', p_rooftop_id, 'month'], ARRAY['category', p_category, 'month'], ARRAY['endpoint', p_endpoint, 'month'],
    ARRAY['run', CASE WHEN p_category LIKE '%_enrichment' THEN 'enrichment' ELSE 'collection' END, 'run'], ARRAY['concurrent','*','open']];
  i integer;
  refuse text;
  have_controls boolean;
BEGIN
  -- One row lock serializes every reservation: two callers can never spend the same remaining dollar.
  SELECT * INTO c FROM public.autospy_rollout_controls WHERE id FOR UPDATE;
  have_controls := FOUND;
  SELECT * INTO prior FROM public.autospy_rollout_ledger WHERE request_id = p_request_id;
  IF FOUND AND prior.state <> 'refused' THEN
    PERFORM public.autospy_rollout_note('duplicate:' || p_request_id, 'duplicate_request', 'warning', p_caller, 'Duplicate reservation attempt');
    RETURN jsonb_build_object('granted', true, 'replay', true, 'state', prior.state, 'reserved_microusd', prior.reserved_microusd);
  END IF;
  IF FOUND THEN DELETE FROM public.autospy_rollout_ledger WHERE request_id = p_request_id; END IF;

  IF NOT have_controls THEN refuse := 'gateway_unconfigured';
  ELSIF p_environment IS DISTINCT FROM c.environment THEN
    refuse := 'environment_mismatch';
    PERFORM public.autospy_rollout_note('env:' || coalesce(p_environment,'?') || ':' || to_char(now_at,'YYYY-MM'), 'environment_mismatch', 'critical', p_caller, 'Caller environment does not match the gateway');
  ELSIF c.emergency_stop THEN refuse := 'emergency_stop';
  ELSIF NOT c.release_enabled THEN refuse := 'release_closed';
  ELSIF p_caller NOT IN ('autospy-collect','autospy-enrich') THEN refuse := 'caller_not_authorized';
  END IF;
  IF refuse IS NULL THEN
    SELECT * INTO r FROM public.autospy_rollout_rate WHERE endpoint = p_endpoint;
    IF NOT FOUND THEN
      refuse := 'unknown_rate';
      PERFORM public.autospy_rollout_note('endpoint:' || p_endpoint, 'unknown_rate_or_endpoint', 'critical', p_endpoint, 'No contract rate for endpoint');
    ELSIF p_units IS NULL OR p_units < 1 OR p_units > r.max_units_per_request THEN refuse := 'request_size';
    ELSIF p_estimate_microusd IS NULL OR p_estimate_microusd < 0 THEN refuse := 'invalid_estimate';
    END IF;
  END IF;
  IF refuse IS NULL THEN
    amount := greatest(r.microusd_per_unit * p_units, p_estimate_microusd);
    SELECT count(*) INTO calls FROM public.autospy_rollout_ledger
      WHERE state IN ('reserved','dispatched','billing_uncertain','settled') AND date_trunc('month', created_at AT TIME ZONE 'UTC') = date_trunc('month', now_at AT TIME ZONE 'UTC');
    SELECT * INTO cap FROM public.autospy_rollout_ceiling WHERE scope_kind = 'account' AND scope_key = '*' AND period = 'month';
    IF NOT FOUND OR cap.cap_count IS NULL THEN refuse := 'account_call_ceiling_unconfigured';
    ELSIF calls + 1 > cap.cap_count THEN refuse := 'account_call_ceiling';
    END IF;
  END IF;
  IF refuse IS NULL AND p_category = 'syndication' THEN
    SELECT count(*) INTO pages FROM public.autospy_rollout_ledger
      WHERE category = 'syndication' AND state IN ('reserved','dispatched','billing_uncertain','settled') AND (created_at AT TIME ZONE 'UTC')::date = (now_at AT TIME ZONE 'UTC')::date;
    SELECT * INTO cap FROM public.autospy_rollout_ceiling WHERE scope_kind = 'syndication_pages' AND scope_key = '*' AND period = 'day';
    IF NOT FOUND THEN refuse := 'page_ceiling_unconfigured';
    ELSIF pages + 1 > cap.cap_count THEN
      refuse := 'page_ceiling';
      PERFORM public.autospy_rollout_note('pages:' || (now_at AT TIME ZONE 'UTC')::date, 'abnormal_page_count', 'critical', 'syndication', 'Syndication page limit reached for the day');
    END IF;
  END IF;
  IF refuse IS NULL THEN
    FOR i IN 1 .. array_length(checks, 1) LOOP
      SELECT * INTO cap FROM public.autospy_rollout_ceiling WHERE scope_kind = checks[i][1] AND scope_key = checks[i][2] AND period = checks[i][3];
      IF NOT FOUND OR cap.cap_microusd IS NULL THEN
        -- An absent row means no allowance; only an endpoint row is optional.
        IF checks[i][1] = 'endpoint' THEN CONTINUE; END IF;
        refuse := checks[i][1] || '_ceiling_unconfigured';
        EXIT;
      END IF;
      used := CASE checks[i][1]
        WHEN 'run' THEN public.autospy_rollout_used('run', '*', 'run', p_run_id, now_at)
        WHEN 'concurrent' THEN public.autospy_rollout_used('account', '*', 'open', NULL, now_at)
        ELSE public.autospy_rollout_used(checks[i][1], checks[i][2], checks[i][3], NULL, now_at) END;
      IF used + amount > cap.cap_microusd THEN refuse := checks[i][1] || '_ceiling'; EXIT; END IF;
      IF p_priority = 'discretionary' AND checks[i][1] NOT IN ('run','concurrent') AND (used + amount) * 10 > cap.cap_microusd * 9 THEN
        refuse := 'critical_threshold_discretionary'; EXIT;
      END IF;
    END LOOP;
  END IF;

  IF refuse IS NOT NULL THEN
    INSERT INTO public.autospy_rollout_ledger (request_id, caller, environment, product, tenant_id, rooftop_id, endpoint, category, run_id, units, priority, state, reserved_microusd, reason)
    VALUES (p_request_id, coalesce(p_caller,'?'), coalesce(p_environment,'?'), coalesce(p_product,'?'), coalesce(p_tenant_id,'?'), coalesce(p_rooftop_id,'?'),
            coalesce(p_endpoint,'?'), CASE WHEN p_category IN ('startup_enrichment','recurring_enrichment','syndication','discovery','listing_detail','history') THEN p_category ELSE 'history' END,
            coalesce(p_run_id,'?'), greatest(coalesce(p_units,1),1), CASE WHEN p_priority IN ('essential','scheduled','discretionary') THEN p_priority ELSE 'discretionary' END, 'refused', 0, refuse);
    RETURN jsonb_build_object('granted', false, 'reason', refuse);
  END IF;

  INSERT INTO public.autospy_rollout_ledger (request_id, caller, environment, product, tenant_id, rooftop_id, endpoint, category, run_id, units, priority, state, reserved_microusd)
  VALUES (p_request_id, p_caller, p_environment, p_product, p_tenant_id, p_rooftop_id, p_endpoint, p_category, p_run_id, p_units, p_priority, 'reserved', amount);

  FOR cap IN SELECT * FROM public.autospy_rollout_ceiling WHERE period = 'month' AND cap_microusd > 0
             AND ((scope_kind = 'account') OR (scope_kind = 'product' AND scope_key = p_product) OR (scope_kind = 'rooftop' AND scope_key = p_rooftop_id) OR (scope_kind = 'category' AND scope_key = p_category)) LOOP
    used := public.autospy_rollout_used(cap.scope_kind, cap.scope_key, 'month', NULL, now_at);
    FOR i IN 1 .. 4 LOOP
      IF used * 100 >= cap.cap_microusd * (ARRAY[50,75,90,100])[i] THEN
        PERFORM public.autospy_rollout_note('threshold:' || cap.scope_kind || ':' || cap.scope_key || ':' || (ARRAY[50,75,90,100])[i] || ':' || to_char(now_at,'YYYY-MM'),
          'threshold', (ARRAY['info','warning','critical','critical'])[i], cap.scope_kind || ':' || cap.scope_key,
          cap.scope_kind || ' ' || cap.scope_key || ' reached ' || (ARRAY[50,75,90,100])[i] || '% of its ceiling');
      END IF;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('granted', true, 'replay', false, 'state', 'reserved', 'reserved_microusd', amount);
END $$;

-- Re-checks the stop and release state immediately before dispatch.
CREATE OR REPLACE FUNCTION public.autospy_rollout_dispatch(p_request_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c public.autospy_rollout_controls;
BEGIN
  SELECT * INTO c FROM public.autospy_rollout_controls WHERE id FOR SHARE;
  IF c.emergency_stop OR NOT c.release_enabled THEN
    UPDATE public.autospy_rollout_ledger SET state = 'released', reason = CASE WHEN c.emergency_stop THEN 'emergency_stop_before_dispatch' ELSE 'release_closed_before_dispatch' END, updated_at = now()
     WHERE request_id = p_request_id AND state = 'reserved';
    RETURN false;
  END IF;
  UPDATE public.autospy_rollout_ledger SET state = 'dispatched', updated_at = now() WHERE request_id = p_request_id AND state = 'reserved';
  RETURN FOUND;
END $$;

-- answered: the provider replied and the charge is known; no_answer: timeout or
-- unknown outcome (stays billing_uncertain); never_sent: released before dispatch.
CREATE OR REPLACE FUNCTION public.autospy_rollout_settle(p_request_id text, p_outcome text, p_charged_microusd bigint DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE l public.autospy_rollout_ledger;
BEGIN
  SELECT * INTO l FROM public.autospy_rollout_ledger WHERE request_id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_outcome = 'never_sent' AND l.state = 'reserved' THEN
    UPDATE public.autospy_rollout_ledger SET state = 'released', updated_at = now() WHERE request_id = p_request_id; RETURN 'released';
  END IF;
  IF l.state <> 'dispatched' THEN RETURN l.state; END IF;
  IF p_outcome = 'no_answer' THEN
    UPDATE public.autospy_rollout_ledger SET state = 'billing_uncertain', updated_at = now() WHERE request_id = p_request_id;
    PERFORM public.autospy_rollout_note('uncertain:' || p_request_id, 'billing_uncertain', 'warning', l.caller, 'Billing uncertain');
    RETURN 'billing_uncertain';
  END IF;
  IF p_outcome <> 'answered' OR p_charged_microusd IS NULL OR p_charged_microusd < 0 THEN RAISE EXCEPTION 'invalid_settlement'; END IF;
  UPDATE public.autospy_rollout_ledger SET state = 'settled', settled_microusd = p_charged_microusd, updated_at = now() WHERE request_id = p_request_id;
  IF p_charged_microusd > l.reserved_microusd THEN
    PERFORM public.autospy_rollout_note('variance:' || p_request_id, 'invoice_variance', 'critical', l.endpoint, 'Charge above reservation');
  END IF;
  RETURN 'settled';
END $$;

CREATE OR REPLACE FUNCTION public.autospy_rollout_reconcile(p_request_id text, p_charged_microusd bigint, p_evidence_ref text, p_actor text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF coalesce(trim(p_evidence_ref),'') = '' OR coalesce(trim(p_actor),'') = '' OR p_charged_microusd IS NULL OR p_charged_microusd < 0 THEN RETURN false; END IF;
  UPDATE public.autospy_rollout_ledger SET state = 'settled', settled_microusd = p_charged_microusd, reason = 'reconciled:' || p_evidence_ref || ':' || p_actor, updated_at = now()
   WHERE request_id = p_request_id AND state = 'billing_uncertain';
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_rollout_emergency_stop(p_actor text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE public.autospy_rollout_controls SET emergency_stop = true, changed_by = p_actor, changed_at = now() WHERE id;
  PERFORM public.autospy_rollout_note('stop:' || to_char(now(),'YYYY-MM-DD"T"HH24:MI:SS'), 'emergency_shutdown', 'critical', 'global', 'Emergency shutdown engaged by ' || coalesce(p_actor,'?'));
END $$;

-- Super Admin read: month-to-date and open exposure without dispatching anything.
CREATE OR REPLACE FUNCTION public.autospy_rollout_summary(p_at timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'environment', (SELECT environment FROM public.autospy_rollout_controls WHERE id),
    'release_enabled', (SELECT release_enabled FROM public.autospy_rollout_controls WHERE id),
    'emergency_stop', (SELECT emergency_stop FROM public.autospy_rollout_controls WHERE id),
    'month_requests', (SELECT count(*) FROM public.autospy_rollout_ledger WHERE state IN ('reserved','dispatched','billing_uncertain','settled') AND date_trunc('month', created_at AT TIME ZONE 'UTC') = date_trunc('month', p_at AT TIME ZONE 'UTC')),
    'month_microusd', public.autospy_rollout_used('account','*','month',NULL,p_at),
    'today_microusd', public.autospy_rollout_used('account','*','day',NULL,p_at),
    'reserved_microusd', (SELECT coalesce(sum(reserved_microusd),0) FROM public.autospy_rollout_ledger WHERE state IN ('reserved','dispatched')),
    'uncertain_microusd', (SELECT coalesce(sum(reserved_microusd),0) FROM public.autospy_rollout_ledger WHERE state = 'billing_uncertain'),
    'refused', (SELECT count(*) FROM public.autospy_rollout_ledger WHERE state = 'refused' AND date_trunc('month', created_at AT TIME ZONE 'UTC') = date_trunc('month', p_at AT TIME ZONE 'UTC')),
    'by_category', (SELECT coalesce(jsonb_object_agg(category, s), '{}'::jsonb) FROM (SELECT category, sum(coalesce(settled_microusd, reserved_microusd)) s FROM public.autospy_rollout_ledger WHERE state IN ('reserved','dispatched','billing_uncertain','settled') AND date_trunc('month', created_at AT TIME ZONE 'UTC') = date_trunc('month', p_at AT TIME ZONE 'UTC') GROUP BY category) x),
    'open_alerts', (SELECT count(*) FROM public.autospy_rollout_alert WHERE acknowledged_at IS NULL));
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'autospy_claim_vin_enrichment(text[],uuid,text,integer)', 'autospy_rollout_ceiling_audit()', 'autospy_rollout_note(text,text,text,text,text)',
    'autospy_rollout_used(text,text,text,text,timestamptz)', 'autospy_rollout_reserve(text,text,text,text,text,text,text,text,text,integer,text,bigint)',
    'autospy_rollout_dispatch(text)', 'autospy_rollout_settle(text,text,bigint)', 'autospy_rollout_reconcile(text,bigint,text,text)',
    'autospy_rollout_emergency_stop(text)', 'autospy_rollout_summary(timestamptz)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

-- Ceilings approved by Ken on 29 December 2026 (16:30Z). Other scopes stay
-- unconfigured, which refuses, until approved.
INSERT INTO public.autospy_rollout_ceiling (scope_kind, scope_key, period, cap_microusd, cap_count, budget_revision, approved_by, reason) VALUES
  ('account', '*', 'month', 150000000, 3000, 'pilot-2026-12-29', 'Ken', 'Approved 29 Dec 2026: $150 per month combined; 3,000 calls per month unchanged'),
  ('category', 'startup_enrichment', 'month', 75000000, NULL, 'pilot-2026-12-29', 'Ken', 'Approved 29 Dec 2026: $75 startup'),
  ('category', 'recurring_enrichment', 'month', 75000000, NULL, 'pilot-2026-12-29', 'Ken', 'Approved 29 Dec 2026: $75 recurring')
ON CONFLICT (scope_kind, scope_key, period) DO NOTHING;

NOTIFY pgrst, 'reload schema';
