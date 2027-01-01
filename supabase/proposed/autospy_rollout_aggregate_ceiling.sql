-- PROPOSED ONLY. Hartford pilot aggregate spending protection approved by Ken
-- on 31 Dec 2026, issue #173 comment 8271776932. Requires existing migration
-- 20261229150000 and independent review. No deployment or activation here.
-- Preserve account-wide $150 combined / 3000 calls and every lower scope cap.
-- This is a conservative single-account pilot; multiple rooftops need an
-- explicitly approved allocation model before rollout. Do not auto-apply.
BEGIN;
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
  aggregate_used numeric;
  aggregate_limit constant bigint := 75000000;
  first_month timestamp;
  aggregate_scope text;
BEGIN
  -- One row lock serializes every reservation: two callers can never spend the same remaining dollar.
  SELECT * INTO c FROM public.autospy_rollout_controls WHERE id FOR UPDATE;
  have_controls := FOUND;
  now_at := clock_timestamp();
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

  -- Hartford pilot: an account-wide combined cap is deliberately stricter
  -- than a per-rooftop cap. Existing lower scope limits still apply.
  -- Unresolved exposures from earlier months remain counted until reconciled.
  IF refuse IS NULL THEN
    IF p_product IS DISTINCT FROM 'autospy' OR p_category IS NULL OR
       p_category NOT IN ('startup_enrichment','recurring_enrichment','syndication','discovery','listing_detail','history') THEN
      refuse := 'aggregate_scope_invalid';
    ELSIF p_category = 'startup_enrichment' THEN
      aggregate_scope := 'startup_lifetime';
      IF p_caller IS DISTINCT FROM 'autospy-enrich' OR p_endpoint NOT IN ('/v2/decode/car/neovin/specs','/v2/batch/neovin/decode/jobs') THEN
        refuse := 'startup_category_invalid';
      ELSE
        SELECT date_trunc('month', min(created_at) AT TIME ZONE 'UTC')
          INTO first_month FROM public.autospy_rollout_ledger WHERE state <> 'refused';
        IF first_month IS NOT NULL AND first_month <> date_trunc('month', now_at AT TIME ZONE 'UTC') THEN
          refuse := 'startup_window_closed';
        END IF;
        SELECT coalesce(sum(CASE WHEN state = 'settled' THEN coalesce(settled_microusd,reserved_microusd) ELSE reserved_microusd END),0)
          INTO aggregate_used FROM public.autospy_rollout_ledger
          WHERE category = 'startup_enrichment' AND state IN ('reserved','dispatched','billing_uncertain','settled');
      END IF;
    ELSE
      aggregate_scope := 'recurring_combined';
      SELECT coalesce(sum(CASE WHEN state = 'settled' THEN coalesce(settled_microusd,reserved_microusd) ELSE reserved_microusd END),0)
        INTO aggregate_used FROM public.autospy_rollout_ledger
        WHERE category <> 'startup_enrichment'
          AND (state IN ('reserved','dispatched','billing_uncertain') OR
               (state = 'settled' AND date_trunc('month', created_at AT TIME ZONE 'UTC') = date_trunc('month', now_at AT TIME ZONE 'UTC')));
    END IF;
    IF refuse IS NULL AND (aggregate_used IS NULL OR aggregate_used + amount > aggregate_limit) THEN
      refuse := aggregate_scope || '_ceiling';
    ELSIF refuse IS NULL AND p_priority = 'discretionary' AND (aggregate_used + amount) * 10 > aggregate_limit * 9 THEN
      refuse := 'critical_threshold_discretionary';
    END IF;
  END IF;

  IF refuse IS NOT NULL THEN
    INSERT INTO public.autospy_rollout_ledger (request_id, caller, environment, product, tenant_id, rooftop_id, endpoint, category, run_id, units, priority, state, reserved_microusd, reason)
    VALUES (p_request_id, coalesce(p_caller,'?'), coalesce(p_environment,'?'), coalesce(p_product,'?'), coalesce(p_tenant_id,'?'), coalesce(p_rooftop_id,'?'),
            coalesce(p_endpoint,'?'), CASE WHEN p_category IN ('startup_enrichment','recurring_enrichment','syndication','discovery','listing_detail','history') THEN p_category ELSE 'history' END,
            coalesce(p_run_id,'?'), greatest(coalesce(p_units,1),1), CASE WHEN p_priority IN ('essential','scheduled','discretionary') THEN p_priority ELSE 'discretionary' END, 'refused', 0, refuse);
    RETURN jsonb_build_object('granted', false, 'reason', refuse);
  END IF;

  INSERT INTO public.autospy_rollout_ledger (request_id, caller, environment, product, tenant_id, rooftop_id, endpoint, category, run_id, units, priority, state, reserved_microusd, created_at, updated_at)
  VALUES (p_request_id, p_caller, p_environment, p_product, p_tenant_id, p_rooftop_id, p_endpoint, p_category, p_run_id, p_units, p_priority, 'reserved', amount, now_at, now_at);

  FOR i IN 1 .. 4 LOOP
    IF (aggregate_used + amount) * 100 >= aggregate_limit * (ARRAY[50,75,90,100])[i] THEN
      PERFORM public.autospy_rollout_note('threshold:' || aggregate_scope || ':' || (ARRAY[50,75,90,100])[i] || ':' ||
        CASE WHEN aggregate_scope = 'startup_lifetime' THEN 'lifetime' ELSE to_char(now_at AT TIME ZONE 'UTC','YYYY-MM') END,
        'threshold', (ARRAY['info','warning','critical','critical'])[i], aggregate_scope,
        aggregate_scope || ' reached ' || (ARRAY[50,75,90,100])[i] || '% of its approved ceiling');
    END IF;
  END LOOP;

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


-- Hosted default privileges have repeatedly granted sandbox_exec access to
-- newly created AutoSpy tables. RLS is not sufficient for a BYPASSRLS role.
-- This is an owner-only predicate, evaluated before each paid reservation
-- and dispatch. The separately approved scoped revoke script must clear all
-- effective privileges; this predicate never changes unrelated privileges.
CREATE OR REPLACE FUNCTION public.autospy_rollout_sandbox_isolated()
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $isolation$
DECLARE sandbox oid;
BEGIN
  SELECT oid INTO sandbox FROM pg_roles WHERE rolname='sandbox_exec';
  IF NOT FOUND THEN RETURN true; END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname LIKE 'autospy%'
    AND CASE WHEN c.relkind='S' THEN has_sequence_privilege(sandbox,c.oid,'USAGE,SELECT,UPDATE')
      WHEN c.relkind IN ('r','p','v','m','f') THEN
        has_table_privilege(sandbox,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege(sandbox,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
      ELSE false END
  ) THEN RETURN false; END IF;
  RETURN NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname LIKE 'autospy%'
      AND p.prorettype <> 'trigger'::regtype AND p.prorettype <> 'event_trigger'::regtype
      AND has_function_privilege(sandbox,p.oid,'EXECUTE')
  );
END $isolation$;
REVOKE ALL ON FUNCTION public.autospy_rollout_sandbox_isolated() FROM PUBLIC, anon, authenticated, service_role;

-- Versioned runtime entry point. An old deployed collector must fail closed
-- after installation; a new collector must fail closed before installation.
-- Quiesce all collectors and reconcile legacy rows before the cutover.
CREATE OR REPLACE FUNCTION public.autospy_rollout_reserve_approved(
  p_request_id text, p_caller text, p_environment text, p_product text, p_tenant_id text, p_rooftop_id text,
  p_endpoint text, p_category text, p_run_id text, p_units integer, p_priority text, p_estimate_microusd bigint DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $approved$
BEGIN
  -- The only production transport certified by this candidate is inventory.
  -- Other paid endpoints require their own reviewed canonical request contract.
  IF p_environment = 'production' AND (
    p_category IS DISTINCT FROM 'syndication' OR p_endpoint IS DISTINCT FROM '/v2/dealerships/inventory'
    OR p_caller IS DISTINCT FROM 'autospy-collect' OR p_units IS DISTINCT FROM 1
    OR p_request_id IS NULL OR p_request_id !~ '^autospy:page:v1:[0-9a-f]{64}$') THEN
    RETURN jsonb_build_object('granted',false,'reason','approved_transport_required');
  END IF;
  -- Refuse same-day legacy traffic, rather than pay again using the new key.
  IF p_environment = 'production' THEN
    PERFORM id FROM public.autospy_rollout_controls WHERE id FOR UPDATE;
    IF NOT public.autospy_rollout_sandbox_isolated() THEN
      RETURN jsonb_build_object('granted',false,'reason','sandbox_isolation_failed');
    END IF;
    IF EXISTS (SELECT 1 FROM public.autospy_rollout_ledger
      WHERE environment='production' AND category='syndication' AND state <> 'refused'
      AND request_id !~ '^autospy:page:v1:[0-9a-f]{64}$'
      AND (created_at AT TIME ZONE 'UTC')::date = (clock_timestamp() AT TIME ZONE 'UTC')::date) THEN
      RETURN jsonb_build_object('granted',false,'reason','legacy_cutover_requires_reconciliation');
    END IF;
  END IF;
  RETURN public.autospy_rollout_reserve(p_request_id,p_caller,p_environment,p_product,p_tenant_id,p_rooftop_id,
    p_endpoint,p_category,p_run_id,p_units,p_priority,p_estimate_microusd);
END $approved$;

-- Fail closed at the final dispatch boundary if controls or rates changed.
CREATE OR REPLACE FUNCTION public.autospy_rollout_dispatch(p_request_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $dispatch$
DECLARE
  c public.autospy_rollout_controls;
  l public.autospy_rollout_ledger;
  r public.autospy_rollout_rate;
  refusal text;
  at_now timestamptz;
BEGIN
  SELECT * INTO c FROM public.autospy_rollout_controls WHERE id FOR UPDATE;
  IF NOT FOUND THEN refusal := 'gateway_missing_before_dispatch'; END IF;
  SELECT * INTO l FROM public.autospy_rollout_ledger WHERE request_id = p_request_id FOR UPDATE;
  IF NOT FOUND OR l.state <> 'reserved' THEN RETURN false; END IF;
  at_now := clock_timestamp();
  IF refusal IS NULL THEN
    IF c.emergency_stop THEN refusal := 'emergency_stop_before_dispatch';
    ELSIF NOT c.release_enabled THEN refusal := 'release_closed_before_dispatch';
    ELSIF l.environment IS DISTINCT FROM c.environment THEN refusal := 'environment_changed_before_dispatch';
    ELSIF l.environment = 'production' THEN
      IF NOT public.autospy_rollout_sandbox_isolated() THEN
        refusal := 'sandbox_isolation_failed_before_dispatch';
      ELSIF l.request_id !~ '^autospy:page:v1:[0-9a-f]{64}$'
         OR l.category <> 'syndication' OR l.endpoint <> '/v2/dealerships/inventory'
         OR l.caller <> 'autospy-collect' OR l.units <> 1 OR l.product <> 'autospy' THEN
        refusal := 'unapproved_transport_before_dispatch';
      ELSIF (l.created_at AT TIME ZONE 'UTC')::date <> (at_now AT TIME ZONE 'UTC')::date THEN
        refusal := 'expired_collection_day';
      ELSE
        SELECT * INTO r FROM public.autospy_rollout_rate WHERE endpoint = l.endpoint FOR SHARE;
        IF NOT FOUND OR r.basis <> 'contract' OR r.microusd_per_unit <= 0
           OR r.max_units_per_request < l.units OR r.microusd_per_unit::numeric * l.units > l.reserved_microusd THEN
          refusal := 'rate_changed_before_dispatch';
        END IF;
      END IF;
    END IF;
  END IF;
  IF refusal IS NOT NULL THEN
    UPDATE public.autospy_rollout_ledger SET state = 'released', reason = refusal, updated_at = at_now WHERE request_id = p_request_id;
    RETURN false;
  END IF;
  UPDATE public.autospy_rollout_ledger SET state = 'dispatched', updated_at = at_now WHERE request_id = p_request_id;
  RETURN true;
END $dispatch$;

REVOKE ALL ON FUNCTION public.autospy_rollout_dispatch(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_rollout_dispatch(text) TO service_role;
REVOKE ALL ON FUNCTION public.autospy_rollout_reserve(text,text,text,text,text,text,text,text,text,integer,text,bigint) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autospy_rollout_reserve_approved(text,text,text,text,text,text,text,text,text,integer,text,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_rollout_reserve_approved(text,text,text,text,text,text,text,text,text,integer,text,bigint) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
