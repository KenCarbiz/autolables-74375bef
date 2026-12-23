-- PROPOSED, NOT APPLIED. Instant VIN Super Admin controls.
--
-- Three functions for the platform-admin screen at /admin/instant-sticker:
--   instant_vin_admin_overview()      read: the authorization row, pull counts,
--                                     provider health, latency, rooftops and
--                                     the most recent pulls.
--   instant_vin_admin_update(patch)   write the authorization row from a
--                                     whitelisted, validated patch.
--   instant_vin_admin_set_rooftop()   write dealer_profiles.settings.instant_vin
--                                     for one tenant, leaving every other
--                                     settings key as it was.
--
-- Platform admins only: each function checks public.has_role for the caller
-- and refuses everyone else with 42501, so EXECUTE can go to authenticated.
-- Every write leaves one audit_log row with the values before and after.
--
-- Requires 0093 (instant_vin_authorization, instant_vin_pulls) and the pull
-- ledger v2 columns (proposed 20261223090000). Changes no table, no existing
-- function and no data; instant_vin_authorize_pull v1 is untouched.

DO $$
BEGIN
  IF to_regclass('public.instant_vin_authorization') IS NULL OR to_regclass('public.instant_vin_pulls') IS NULL THEN
    RAISE EXCEPTION 'instant_vin_admin_controls needs migration 0093 (instant_vin_authorization) first';
  END IF;
  IF (SELECT count(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'instant_vin_authorization'
         AND column_name IN ('emergency_stop', 'emergency_note', 'daily_pull_cap', 'per_tenant_daily_cap',
                             'duplicate_window_minutes', 'product_autolabels', 'product_autofilm', 'updated_by')) <> 8
     OR (SELECT count(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'instant_vin_pulls'
         AND column_name IN ('product', 'request_id', 'outcome', 'http_status', 'latency_ms', 'finished_at')) <> 6 THEN
    RAISE EXCEPTION 'instant_vin_admin_controls needs the pull ledger v2 columns (20261223090000) first';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.instant_vin_admin_overview()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_now timestamptz := now();
  -- The same windows instant_vin_authorize_pull counts against, so the numbers
  -- shown are the numbers enforced.
  v_month timestamptz := date_trunc('month', now());
  v_day timestamptz := date_trunc('day', now());
  v_auth jsonb;
  v_pulls jsonb;
  v_health jsonb;
  v_rooftops jsonb;
  v_rooftop_total integer;
  v_recent jsonb;
BEGIN
  IF v_uid IS NULL OR NOT COALESCE(public.has_role(v_uid, 'admin'::public.app_role), false) THEN
    RAISE EXCEPTION 'platform admin required' USING ERRCODE = '42501';
  END IF;

  SELECT to_jsonb(a) INTO v_auth FROM public.instant_vin_authorization a WHERE a.id = 1;

  SELECT jsonb_build_object(
           'month', count(*) FILTER (WHERE p.at >= v_month),
           'day', count(*) FILTER (WHERE p.at >= v_day),
           'month_by_product', jsonb_build_object(
             'autolabels', count(*) FILTER (WHERE p.at >= v_month AND (p.product = 'autolabels' OR (p.product IS NULL AND p.requested_via = 'member'))),
             'autofilm', count(*) FILTER (WHERE p.at >= v_month AND (p.product = 'autofilm' OR (p.product IS NULL AND p.requested_via = 'sister_app')))))
    INTO v_pulls
    FROM public.instant_vin_pulls p
   WHERE p.at >= v_month;

  -- A row with no outcome is either still running (under 120 s, the in_flight
  -- window of authorize_pull_v2) or was never finished: a v1 pull, a crash or
  -- a refusal after the ledger row. Both are shown, neither is called healthy.
  WITH w(label, since) AS (VALUES ('24h', v_now - interval '24 hours'), ('7d', v_now - interval '7 days'))
  SELECT jsonb_object_agg(w.label, jsonb_build_object(
           'since', w.since,
           'total', s.total,
           'finished', s.finished,
           'in_flight', s.in_flight,
           'unrecorded', s.unrecorded,
           'by_outcome', COALESCE(o.v, '{}'::jsonb),
           'by_http_status', COALESCE(h.v, '{}'::jsonb),
           'last_error_at', s.last_error_at,
           'last_ok_at', s.last_ok_at,
           'latency_ms', jsonb_build_object('samples', s.samples, 'p50', s.p50, 'p95', s.p95)))
    INTO v_health
    FROM w
    CROSS JOIN LATERAL (
      SELECT count(*)::integer AS total,
             (count(*) FILTER (WHERE p.outcome IS NOT NULL))::integer AS finished,
             (count(*) FILTER (WHERE p.outcome IS NULL AND p.at > v_now - interval '120 seconds'))::integer AS in_flight,
             (count(*) FILTER (WHERE p.outcome IS NULL AND p.at <= v_now - interval '120 seconds'))::integer AS unrecorded,
             max(p.at) FILTER (WHERE p.outcome IN ('rate_limited', 'timeout', 'error')) AS last_error_at,
             max(p.at) FILTER (WHERE p.outcome = 'ok') AS last_ok_at,
             count(p.latency_ms)::integer AS samples,
             round(percentile_cont(0.5) WITHIN GROUP (ORDER BY p.latency_ms))::integer AS p50,
             round(percentile_cont(0.95) WITHIN GROUP (ORDER BY p.latency_ms))::integer AS p95
        FROM public.instant_vin_pulls p
       WHERE p.at >= w.since) s
    CROSS JOIN LATERAL (
      SELECT jsonb_object_agg(x.k, x.n) AS v
        FROM (SELECT CASE WHEN p.outcome IS NOT NULL THEN p.outcome
                          WHEN p.at > v_now - interval '120 seconds' THEN 'in_flight'
                          ELSE 'unrecorded' END AS k,
                     count(*)::integer AS n
                FROM public.instant_vin_pulls p WHERE p.at >= w.since GROUP BY 1) x) o
    CROSS JOIN LATERAL (
      SELECT jsonb_object_agg(x.k, x.n) AS v
        FROM (SELECT COALESCE(p.http_status::text, 'none') AS k, count(*)::integer AS n
                FROM public.instant_vin_pulls p WHERE p.at >= w.since AND p.outcome IS NOT NULL GROUP BY 1) x) h;

  -- Rooftops: every tenant that has Instant VIN settings, an AutoLabels plan
  -- or a pull this month. "enabled" is strict JSON true, as the edge reads it.
  WITH counts AS (
    SELECT p.tenant_id,
           count(*)::integer AS month_pulls,
           (count(*) FILTER (WHERE p.at >= v_day))::integer AS day_pulls,
           max(p.at) AS last_pull_at
      FROM public.instant_vin_pulls p WHERE p.at >= v_month GROUP BY p.tenant_id
  ), cand AS (
    SELECT t.id, t.name, t.is_active, dp.settings -> 'instant_vin' AS iv,
           (SELECT e.status FROM public.app_entitlements e
             WHERE e.tenant_id = t.id AND e.app_slug = 'autolabels' LIMIT 1) AS autolabels_status,
           c.month_pulls, c.day_pulls, c.last_pull_at
      FROM public.tenants t
      LEFT JOIN public.dealer_profiles dp ON dp.tenant_id = t.id
      LEFT JOIN counts c ON c.tenant_id = t.id
     WHERE (dp.settings ? 'instant_vin')
        OR c.tenant_id IS NOT NULL
        OR EXISTS (SELECT 1 FROM public.app_entitlements e
                    WHERE e.tenant_id = t.id AND e.app_slug = 'autolabels' AND e.status IN ('active', 'trial'))
  ), shaped AS (
    SELECT jsonb_build_object(
             'tenant_id', r.id,
             'name', r.name,
             'is_active', r.is_active,
             'autolabels_status', r.autolabels_status,
             'settings_present', r.iv IS NOT NULL,
             'settings_valid', r.iv IS NULL OR jsonb_typeof(r.iv) = 'object',
             'enabled', COALESCE(r.iv -> 'enabled' = 'true'::jsonb, false),
             'automatic_miss', COALESCE(r.iv -> 'automatic_miss' = 'true'::jsonb, false),
             'autofilm', COALESCE(r.iv -> 'sister_apps' -> 'autofilm' = 'true'::jsonb, false),
             'month_pulls', COALESCE(r.month_pulls, 0),
             'day_pulls', COALESCE(r.day_pulls, 0),
             'last_pull_at', r.last_pull_at) AS j,
           COALESCE(r.iv -> 'enabled' = 'true'::jsonb, false) AS on_,
           COALESCE(r.month_pulls, 0) AS m,
           r.name AS n
      FROM cand r
  )
  SELECT COALESCE((SELECT jsonb_agg(x.j ORDER BY x.on_ DESC, x.m DESC, x.n)
                     FROM (SELECT * FROM shaped ORDER BY on_ DESC, m DESC, n LIMIT 500) x), '[]'::jsonb),
         (SELECT count(*)::integer FROM shaped)
    INTO v_rooftops, v_rooftop_total;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', p.id, 'at', p.at, 'tenant_id', p.tenant_id, 'tenant_name', t.name, 'vin', p.vin,
           'requested_via', p.requested_via, 'product', p.product, 'outcome', p.outcome,
           'http_status', p.http_status, 'latency_ms', p.latency_ms, 'finished_at', p.finished_at)
           ORDER BY p.id DESC), '[]'::jsonb)
    INTO v_recent
    FROM (SELECT * FROM public.instant_vin_pulls ORDER BY id DESC LIMIT 25) p
    LEFT JOIN public.tenants t ON t.id = p.tenant_id;

  RETURN jsonb_build_object(
    'schema', 1,
    'generated_at', v_now,
    'window', jsonb_build_object('timezone', current_setting('TimeZone'), 'month_start', v_month, 'day_start', v_day),
    'authorization', v_auth,
    'functions', jsonb_build_object(
      'authorize_pull_v1', to_regprocedure('public.instant_vin_authorize_pull(uuid,text,text)') IS NOT NULL,
      'authorize_pull_v2', to_regprocedure('public.instant_vin_authorize_pull_v2(uuid,text,text,text,uuid)') IS NOT NULL,
      'finish_pull', to_regprocedure('public.instant_vin_finish_pull(bigint,text,integer,integer)') IS NOT NULL),
    'limits', jsonb_build_object('max_cap', 100000, 'max_duplicate_window_minutes', 10080, 'note_min', 5, 'note_max', 500),
    'pulls', v_pulls,
    'health', v_health,
    'rooftops', v_rooftops,
    'rooftops_total', v_rooftop_total,
    'recent_pulls', v_recent);
END $$;

CREATE OR REPLACE FUNCTION public.instant_vin_admin_update(p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  c_max constant integer := 100000;
  c_note_min constant integer := 5;
  c_note_max constant integer := 500;
  v_keys text[];
  v_bad text[];
  v_key text;
  v_val jsonb;
  v_num numeric;
  v_rec record;
  v_text text;
  v_reason text;
  v_before public.instant_vin_authorization%ROWTYPE;
  v_after public.instant_vin_authorization%ROWTYPE;
  v_before_j jsonb;
  v_after_j jsonb;
  v_changed text[];
  v_action text;
  v_caps_touched boolean;
BEGIN
  IF v_uid IS NULL OR NOT COALESCE(public.has_role(v_uid, 'admin'::public.app_role), false) THEN
    RAISE EXCEPTION 'platform admin required' USING ERRCODE = '42501';
  END IF;
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'invalid_patch' USING ERRCODE = '22023', DETAIL = 'the patch must be a JSON object';
  END IF;

  SELECT COALESCE(array_agg(k ORDER BY k), ARRAY[]::text[]) INTO v_keys FROM jsonb_object_keys(p_patch) AS t(k);
  SELECT array_agg(k ORDER BY k) INTO v_bad FROM unnest(v_keys) AS t(k)
   WHERE NOT k = ANY (ARRAY['enabled', 'monthly_pull_cap', 'per_tenant_monthly_cap', 'daily_pull_cap', 'per_tenant_daily_cap',
                            'duplicate_window_minutes', 'product_autolabels', 'product_autofilm', 'emergency_stop',
                            'emergency_note', 'note', 'reason']);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'unknown_key' USING ERRCODE = '22023', DETAIL = array_to_string(v_bad, ',');
  END IF;
  FOREACH v_key IN ARRAY ARRAY['enabled', 'product_autolabels', 'product_autofilm', 'emergency_stop'] LOOP
    IF p_patch ? v_key AND jsonb_typeof(p_patch -> v_key) <> 'boolean' THEN
      RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = v_key || ' must be true or false';
    END IF;
  END LOOP;

  IF p_patch ? 'emergency_note' AND p_patch -> 'emergency_stop' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'emergency_note_requires_stop' USING ERRCODE = '22023',
      DETAIL = 'an emergency note is written only together with emergency_stop true';
  END IF;
  IF NOT (v_keys && ARRAY['enabled', 'monthly_pull_cap', 'per_tenant_monthly_cap', 'daily_pull_cap', 'per_tenant_daily_cap',
                         'duplicate_window_minutes', 'product_autolabels', 'product_autofilm', 'emergency_stop', 'note']) THEN
    RAISE EXCEPTION 'invalid_patch' USING ERRCODE = '22023', DETAIL = 'nothing to change';
  END IF;

  FOR v_rec IN
    SELECT * FROM (VALUES
      ('monthly_pull_cap', false, 0, c_max),
      ('per_tenant_monthly_cap', false, 0, c_max),
      ('daily_pull_cap', true, 0, c_max),
      ('per_tenant_daily_cap', true, 0, c_max),
      ('duplicate_window_minutes', false, 0, 10080)
    ) AS x(k, nullable, lo, hi)
  LOOP
    IF p_patch ? v_rec.k THEN
      v_val := p_patch -> v_rec.k;
      IF jsonb_typeof(v_val) = 'null' THEN
        IF NOT v_rec.nullable THEN
          RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = v_rec.k || ' cannot be empty';
        END IF;
      ELSIF jsonb_typeof(v_val) <> 'number' THEN
        RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = v_rec.k || ' must be a whole number';
      ELSE
        v_num := (p_patch ->> v_rec.k)::numeric;
        IF v_num <> trunc(v_num) OR v_num < v_rec.lo OR v_num > v_rec.hi THEN
          RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023',
            DETAIL = format('%s must be a whole number from %s to %s', v_rec.k, v_rec.lo, v_rec.hi);
        END IF;
      END IF;
    END IF;
  END LOOP;

  FOREACH v_key IN ARRAY ARRAY['note', 'emergency_note', 'reason'] LOOP
    IF p_patch ? v_key AND jsonb_typeof(p_patch -> v_key) NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = v_key || ' must be text';
    END IF;
    IF length(btrim(COALESCE(p_patch ->> v_key, ''))) > c_note_max THEN
      RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = format('%s is longer than %s characters', v_key, c_note_max);
    END IF;
  END LOOP;
  v_reason := NULLIF(btrim(COALESCE(p_patch ->> 'reason', '')), '');

  -- Taken in the same order as instant_vin_authorize_pull, so once this
  -- returns no pull can be authorized against the row as it was before.
  PERFORM pg_advisory_xact_lock(hashtext('instant_vin_authorize_pull'));
  INSERT INTO public.instant_vin_authorization (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
  SELECT * INTO v_before FROM public.instant_vin_authorization WHERE id = 1 FOR UPDATE;
  v_after := v_before;

  -- The stop also turns pull authorization off: v1, which the edge still
  -- falls back to when v2 is missing, reads only enabled. Releasing the stop
  -- leaves pull authorization off until it is turned on deliberately.
  IF p_patch -> 'emergency_stop' = 'true'::jsonb THEN
    v_text := NULLIF(btrim(COALESCE(p_patch ->> 'emergency_note', '')), '');
    IF v_text IS NULL OR length(v_text) < c_note_min THEN
      RAISE EXCEPTION 'emergency_note_required' USING ERRCODE = '22023',
        DETAIL = format('say why pulls are being stopped, at least %s characters', c_note_min);
    END IF;
    IF p_patch -> 'enabled' = 'true'::jsonb THEN
      RAISE EXCEPTION 'invalid_patch' USING ERRCODE = '22023',
        DETAIL = 'an emergency stop turns pull authorization off; it cannot be turned on in the same change';
    END IF;
    v_after.emergency_stop := true;
    v_after.emergency_note := v_text;
    v_after.enabled := false;
  ELSE
    IF p_patch -> 'emergency_stop' = 'false'::jsonb AND v_before.emergency_stop THEN
      IF v_reason IS NULL OR length(v_reason) < c_note_min THEN
        RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023',
          DETAIL = format('say why the emergency stop is being released, at least %s characters', c_note_min);
      END IF;
      v_after.emergency_stop := false;
      v_after.emergency_note := NULL;
    END IF;
    IF p_patch ? 'enabled' THEN
      v_after.enabled := (p_patch ->> 'enabled')::boolean;
      IF v_after.enabled AND v_after.emergency_stop THEN
        RAISE EXCEPTION 'emergency_stop_engaged' USING ERRCODE = '22023',
          DETAIL = 'release the emergency stop before turning pull authorization on';
      END IF;
      IF v_after.enabled IS DISTINCT FROM v_before.enabled AND (v_reason IS NULL OR length(v_reason) < c_note_min) THEN
        RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023',
          DETAIL = format('say why pull authorization is being turned %s, at least %s characters',
                          CASE WHEN v_after.enabled THEN 'on' ELSE 'off' END, c_note_min);
      END IF;
    END IF;
  END IF;
  IF p_patch ? 'product_autolabels' THEN v_after.product_autolabels := (p_patch ->> 'product_autolabels')::boolean; END IF;
  IF p_patch ? 'product_autofilm' THEN v_after.product_autofilm := (p_patch ->> 'product_autofilm')::boolean; END IF;
  IF p_patch ? 'monthly_pull_cap' THEN v_after.monthly_pull_cap := (p_patch ->> 'monthly_pull_cap')::numeric::integer; END IF;
  IF p_patch ? 'per_tenant_monthly_cap' THEN v_after.per_tenant_monthly_cap := (p_patch ->> 'per_tenant_monthly_cap')::numeric::integer; END IF;
  IF p_patch ? 'daily_pull_cap' THEN v_after.daily_pull_cap := (p_patch ->> 'daily_pull_cap')::numeric::integer; END IF;
  IF p_patch ? 'per_tenant_daily_cap' THEN v_after.per_tenant_daily_cap := (p_patch ->> 'per_tenant_daily_cap')::numeric::integer; END IF;
  IF p_patch ? 'duplicate_window_minutes' THEN v_after.duplicate_window_minutes := (p_patch ->> 'duplicate_window_minutes')::numeric::integer; END IF;
  IF p_patch ? 'note' THEN v_after.note := NULLIF(btrim(COALESCE(p_patch ->> 'note', '')), ''); END IF;

  -- Budgets are checked against each other only when this patch moves one,
  -- so an emergency stop is never refused over an unrelated old value.
  v_caps_touched := v_keys && ARRAY['monthly_pull_cap', 'per_tenant_monthly_cap', 'daily_pull_cap', 'per_tenant_daily_cap'];
  IF v_caps_touched THEN
    IF v_after.per_tenant_monthly_cap > v_after.monthly_pull_cap THEN
      RAISE EXCEPTION 'invalid_caps' USING ERRCODE = '22023', DETAIL = 'the per-rooftop monthly cap is above the monthly cap';
    END IF;
    IF v_after.daily_pull_cap IS NOT NULL AND v_after.daily_pull_cap > v_after.monthly_pull_cap THEN
      RAISE EXCEPTION 'invalid_caps' USING ERRCODE = '22023', DETAIL = 'the daily cap is above the monthly cap';
    END IF;
    IF v_after.per_tenant_daily_cap IS NOT NULL AND v_after.per_tenant_daily_cap > v_after.per_tenant_monthly_cap THEN
      RAISE EXCEPTION 'invalid_caps' USING ERRCODE = '22023', DETAIL = 'the per-rooftop daily cap is above the per-rooftop monthly cap';
    END IF;
    IF v_after.per_tenant_daily_cap IS NOT NULL AND v_after.daily_pull_cap IS NOT NULL AND v_after.per_tenant_daily_cap > v_after.daily_pull_cap THEN
      RAISE EXCEPTION 'invalid_caps' USING ERRCODE = '22023', DETAIL = 'the per-rooftop daily cap is above the daily cap';
    END IF;
  END IF;

  v_before_j := to_jsonb(v_before);
  v_after_j := to_jsonb(v_after);
  SELECT array_agg(k ORDER BY k) INTO v_changed
    FROM jsonb_object_keys(v_after_j) AS t(k)
   WHERE k NOT IN ('updated_at', 'updated_by') AND v_after_j -> k IS DISTINCT FROM v_before_j -> k;

  IF v_changed IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'changed', '[]'::jsonb, 'authorization', v_before_j);
  END IF;

  UPDATE public.instant_vin_authorization SET
    enabled = v_after.enabled,
    monthly_pull_cap = v_after.monthly_pull_cap,
    per_tenant_monthly_cap = v_after.per_tenant_monthly_cap,
    daily_pull_cap = v_after.daily_pull_cap,
    per_tenant_daily_cap = v_after.per_tenant_daily_cap,
    duplicate_window_minutes = v_after.duplicate_window_minutes,
    product_autolabels = v_after.product_autolabels,
    product_autofilm = v_after.product_autofilm,
    emergency_stop = v_after.emergency_stop,
    emergency_note = v_after.emergency_note,
    note = v_after.note,
    updated_at = now(),
    updated_by = v_uid
  WHERE id = 1
  RETURNING to_jsonb(instant_vin_authorization.*) INTO v_after_j;

  v_action := CASE
    WHEN v_after.emergency_stop AND NOT v_before.emergency_stop THEN 'instant_vin_emergency_stop_engaged'
    WHEN v_before.emergency_stop AND NOT v_after.emergency_stop THEN 'instant_vin_emergency_stop_released'
    ELSE 'instant_vin_authorization_changed' END;

  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES (v_action, 'instant_vin_authorization', '1', NULL, v_uid,
          jsonb_build_object(
            'changed', to_jsonb(v_changed),
            'before', (SELECT jsonb_object_agg(k, v_before_j -> k) FROM unnest(v_changed) AS k),
            'after', (SELECT jsonb_object_agg(k, v_after_j -> k) FROM unnest(v_changed) AS k),
            'reason', v_reason));

  RETURN jsonb_build_object('ok', true, 'changed', to_jsonb(v_changed), 'authorization', v_after_j);
END $$;

CREATE OR REPLACE FUNCTION public.instant_vin_admin_set_rooftop(
  p_tenant_id uuid, p_enabled boolean, p_automatic_miss boolean, p_autofilm boolean)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_before jsonb;
  v_after jsonb;
  v_apps jsonb;
BEGIN
  IF v_uid IS NULL OR NOT COALESCE(public.has_role(v_uid, 'admin'::public.app_role), false) THEN
    RAISE EXCEPTION 'platform admin required' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'invalid_tenant' USING ERRCODE = '22023', DETAIL = 'a tenant id is required';
  END IF;
  IF p_enabled IS NULL AND p_automatic_miss IS NULL AND p_autofilm IS NULL THEN
    RAISE EXCEPTION 'invalid_patch' USING ERRCODE = '22023', DETAIL = 'nothing to change';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenants WHERE id = p_tenant_id) THEN
    RAISE EXCEPTION 'unknown_tenant' USING ERRCODE = '22023', DETAIL = p_tenant_id::text;
  END IF;

  INSERT INTO public.dealer_profiles (tenant_id, settings, updated_by)
  VALUES (p_tenant_id, '{}'::jsonb, v_uid)
  ON CONFLICT (tenant_id) DO NOTHING;
  SELECT dp.settings -> 'instant_vin' INTO v_before
    FROM public.dealer_profiles dp WHERE dp.tenant_id = p_tenant_id FOR UPDATE;

  -- Unknown keys inside instant_vin and inside sister_apps are kept. The two
  -- switches the edge reads are always written as JSON booleans; a value the
  -- edge would not read as true (a string, a number) is written as false.
  v_after := CASE WHEN jsonb_typeof(v_before) = 'object' THEN v_before ELSE '{}'::jsonb END;
  v_after := v_after || jsonb_build_object(
    'enabled', COALESCE(p_enabled, v_after -> 'enabled' = 'true'::jsonb, false),
    'automatic_miss', COALESCE(p_automatic_miss, v_after -> 'automatic_miss' = 'true'::jsonb, false));
  IF p_autofilm IS NOT NULL THEN
    v_apps := CASE WHEN jsonb_typeof(v_after -> 'sister_apps') = 'object' THEN v_after -> 'sister_apps' ELSE '{}'::jsonb END;
    v_after := v_after || jsonb_build_object('sister_apps', v_apps || jsonb_build_object('autofilm', p_autofilm));
  END IF;

  IF v_after IS NOT DISTINCT FROM v_before THEN
    RETURN jsonb_build_object('ok', true, 'changed', false, 'tenant_id', p_tenant_id, 'instant_vin', v_after);
  END IF;

  UPDATE public.dealer_profiles
     SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{instant_vin}', v_after, true),
         updated_by = v_uid
   WHERE tenant_id = p_tenant_id;

  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES ('instant_vin_rooftop_changed', 'tenant', p_tenant_id::text, p_tenant_id::text, v_uid,
          jsonb_build_object('key', 'instant_vin', 'before', v_before, 'after', v_after));

  RETURN jsonb_build_object('ok', true, 'changed', true, 'tenant_id', p_tenant_id, 'instant_vin', v_after, 'before', v_before);
END $$;

REVOKE ALL ON FUNCTION public.instant_vin_admin_overview() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.instant_vin_admin_update(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.instant_vin_admin_set_rooftop(uuid, boolean, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.instant_vin_admin_overview() TO authenticated;
GRANT EXECUTE ON FUNCTION public.instant_vin_admin_update(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.instant_vin_admin_set_rooftop(uuid, boolean, boolean, boolean) TO authenticated;

COMMENT ON FUNCTION public.instant_vin_admin_overview() IS
  'Platform admins only. Instant VIN authorization row, pull counts against the enforced month and day windows, provider health and latency for 24 h and 7 d, rooftops and the 25 most recent pulls.';
COMMENT ON FUNCTION public.instant_vin_admin_update(jsonb) IS
  'Platform admins only. Patches instant_vin_authorization from whitelisted keys; an emergency stop needs a note and also turns pull authorization off, releasing it or switching pull authorization needs a reason. Audited.';
COMMENT ON FUNCTION public.instant_vin_admin_set_rooftop(uuid, boolean, boolean, boolean) IS
  'Platform admins only. Writes dealer_profiles.settings.instant_vin for one tenant; a null argument keeps the current value and every other settings key is kept. Audited.';
