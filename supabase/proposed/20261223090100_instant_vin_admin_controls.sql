-- PROPOSED, NOT APPLIED. Instant VIN Super Admin controls on the claim ledger.
--
-- Functions for the platform-admin screen at /admin/instant-sticker:
--   instant_vin_admin_overview()               read: the authorization row,
--       every rooftop's ledger row beside its dealer_profiles switches, every
--       store of each rooftop group with its activation, caps and spend,
--       spend against every cap, decisions and outcomes for today and the
--       month, latency, provider health, approvals and the most recent claims.
--   instant_vin_admin_update(patch)            master switch, caps, reuse
--       window, pending timeout, product switches, emergency stop and release.
--   instant_vin_admin_set_rooftop(tenant, patch)  one rooftop, atomically: its
--       instant_vin_tenant_authorization row AND
--       dealer_profiles.settings.instant_vin (written through jsonb_set on that
--       key only), so the switches the edge reads and the ledger agree.
--   instant_vin_admin_set_store(tenant, store, enabled, monthly cap, daily
--       cap, AutoFilm, note)  one store (dealer_stores row), atomically: its
--       instant_vin_store_authorization row AND
--       dealer_profiles.settings.instant_vin.stores, the list of the tenant's
--       enabled stores the edge reads before the ledger (jsonb_set on that key
--       only).
--   instant_vin_admin_approve_pull(tenant, vin, minutes, note)  a one-time,
--       time-limited approval for a rooftop in approval_required mode.
--   instant_vin_admin_revoke_approval(id, reason)
--   instant_vin_admin_reconcile(apply)          dry run by default.
--
-- Platform admins only: each function checks public.has_role for the caller
-- and refuses everyone else with 42501, so EXECUTE goes to authenticated.
-- Every write leaves one audit_log row with the values before and after. The
-- writes take the advisory lock instant_vin_claim_decode and the live
-- instant_vin_authorize_pull take, so a stop or a rooftop change and a claim in
-- progress serialize: once the stop returns, no claim is authorized against the
-- row as it was.
--
-- Apply after instant_vin_decode_claims.sql. Changes no table it does not
-- create (instant_vin_admin_write_marks) and no existing function.
-- Rollback: 20261223090100_instant_vin_admin_controls.rollback.sql.

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.instant_vin_claim_decode(uuid,text,text,uuid,uuid,uuid,boolean,uuid)') IS NULL
     OR to_regclass('public.instant_vin_tenant_authorization') IS NULL
     OR to_regclass('public.instant_vin_store_authorization') IS NULL
     OR to_regclass('public.instant_vin_pull_approvals') IS NULL
     OR to_regprocedure('public.instant_vin_claim_is_spend(text,text)') IS NULL THEN
    RAISE EXCEPTION 'instant_vin_admin_controls needs instant_vin_decode_claims.sql applied first';
  END IF;
  IF (SELECT count(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'instant_vin_authorization'
         AND column_name IN ('emergency_stop', 'emergency_note', 'emergency_at', 'daily_pull_cap', 'reuse_window_seconds',
                             'pending_timeout_seconds', 'product_autolabels', 'product_autofilm', 'updated_by')) <> 9
     OR (SELECT count(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'instant_vin_tenant_authorization'
         AND column_name IN ('autofilm_enabled', 'approval_mode')) <> 2
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'instant_vin_claims' AND column_name = 'store_id') THEN
    RAISE EXCEPTION 'instant_vin_admin_controls needs the current instant_vin_decode_claims.sql columns';
  END IF;
END $$;

-- The earlier draft's signature.
DROP FUNCTION IF EXISTS public.instant_vin_admin_set_rooftop(uuid, boolean, boolean, boolean);

-- Proof, for the settings guard (20261223090200), that a dealer_profiles write
-- comes from instant_vin_admin_set_rooftop or instant_vin_admin_set_store: a
-- row for the current transaction
-- that only the function owner can write. A session setting alone could be set
-- by anyone.
CREATE TABLE IF NOT EXISTS public.instant_vin_admin_write_marks (
  txid bigint PRIMARY KEY,
  rpc text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.instant_vin_admin_write_marks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.instant_vin_admin_write_marks FROM PUBLIC, anon, authenticated, service_role;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
    EXECUTE 'REVOKE ALL ON public.instant_vin_admin_write_marks FROM sandbox_exec';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.instant_vin_require_platform_admin() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL OR NOT COALESCE(public.has_role(v_uid, 'admin'::public.app_role), false) THEN
    RAISE EXCEPTION 'platform admin required' USING ERRCODE = '42501';
  END IF;
  RETURN v_uid;
END $$;

-- Spend rows in a window, each pull once: claims that reached or may have
-- reached the provider, and live-ledger pulls no claim wrote.
CREATE OR REPLACE FUNCTION public.instant_vin_spend(p_from timestamptz, p_to timestamptz)
RETURNS TABLE (ledger text, tenant_id uuid, requested_via text, at timestamptz, actor_rep_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT 'claims'::text, c.tenant_id, c.requested_via, c.at, c.actor_rep_id
    FROM public.instant_vin_claims c
   WHERE c.at >= p_from AND c.at < p_to AND public.instant_vin_claim_is_spend(c.decision, c.status)
  UNION ALL
  SELECT 'legacy'::text, p.tenant_id, p.requested_via, p.at, NULL::uuid
    FROM public.instant_vin_pulls p
   WHERE p.at >= p_from AND p.at < p_to
     AND NOT EXISTS (SELECT 1 FROM public.instant_vin_claims lc WHERE lc.legacy_pull_id = p.id)
$$;

CREATE OR REPLACE FUNCTION public.instant_vin_admin_audit(p_action text, p_entity_type text, p_entity_id text, p_store_id text, p_uid uuid, p_details jsonb)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES (p_action, p_entity_type, p_entity_id, p_store_id,
          (SELECT u.id FROM auth.users u WHERE u.id = p_uid), p_details)
$$;

CREATE OR REPLACE FUNCTION public.instant_vin_admin_overview()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := public.instant_vin_require_platform_admin();
  v_now timestamptz := now();
  -- The windows instant_vin_claim_decode counts against, so the numbers shown are the numbers enforced.
  v_month timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_next_month timestamptz := (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC';
  v_day timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_next_day timestamptz := (date_trunc('day', now() AT TIME ZONE 'UTC') + interval '1 day') AT TIME ZONE 'UTC';
  a public.instant_vin_authorization%ROWTYPE;
  v_spend jsonb;
  v_decisions jsonb;
  v_latency jsonb;
  v_provider jsonb := jsonb_build_object('available', false);
  v_rooftops jsonb;
  v_rooftop_total integer;
  v_approvals jsonb;
  v_requests jsonb;
  v_recent jsonb;
  v_stale integer;
BEGIN
  SELECT * INTO a FROM public.instant_vin_authorization WHERE id = 1;

  WITH s AS (SELECT * FROM public.instant_vin_spend(v_month, v_next_month))
  SELECT jsonb_build_object(
    'month', jsonb_build_object(
      'claims', count(*) FILTER (WHERE s.ledger = 'claims'),
      'legacy', count(*) FILTER (WHERE s.ledger = 'legacy'),
      'total', count(*),
      'cap', a.monthly_pull_cap,
      'per_tenant_cap', a.per_tenant_monthly_cap,
      'by_product', jsonb_build_object(
        'autolabels', count(*) FILTER (WHERE s.requested_via = 'member'),
        'autofilm', count(*) FILTER (WHERE s.requested_via = 'sister_app'))),
    'day', jsonb_build_object(
      'claims', count(*) FILTER (WHERE s.ledger = 'claims' AND s.at >= v_day AND s.at < v_next_day),
      'legacy', count(*) FILTER (WHERE s.ledger = 'legacy' AND s.at >= v_day AND s.at < v_next_day),
      'total', count(*) FILTER (WHERE s.at >= v_day AND s.at < v_next_day),
      'cap', a.daily_pull_cap))
    INTO v_spend FROM s;

  SELECT jsonb_build_object(
    'today', COALESCE((SELECT jsonb_object_agg(x.decision, x.n) FROM (SELECT c.decision, count(*) AS n FROM public.instant_vin_claims c
                        WHERE c.at >= v_day AND c.at < v_next_day GROUP BY 1) x), '{}'::jsonb),
    'month', COALESCE((SELECT jsonb_object_agg(x.decision, x.n) FROM (SELECT c.decision, count(*) AS n FROM public.instant_vin_claims c
                        WHERE c.at >= v_month AND c.at < v_next_month GROUP BY 1) x), '{}'::jsonb),
    'status_today', COALESCE((SELECT jsonb_object_agg(x.status, x.n) FROM (SELECT c.status, count(*) AS n FROM public.instant_vin_claims c
                        WHERE c.decision = 'authorized' AND c.at >= v_day AND c.at < v_next_day GROUP BY 1) x), '{}'::jsonb),
    'status_month', COALESCE((SELECT jsonb_object_agg(x.status, x.n) FROM (SELECT c.status, count(*) AS n FROM public.instant_vin_claims c
                        WHERE c.decision = 'authorized' AND c.at >= v_month AND c.at < v_next_month GROUP BY 1) x), '{}'::jsonb))
    INTO v_decisions;

  WITH w(label, since) AS (VALUES ('24h', v_now - interval '24 hours'), ('7d', v_now - interval '7 days'))
  SELECT jsonb_object_agg(w.label, jsonb_build_object(
    'since', w.since,
    'requests', (SELECT jsonb_build_object('n', count(*), 'p50', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY m.total_ms))::integer,
                                           'p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY m.total_ms))::integer)
                   FROM public.instant_vin_request_metrics m WHERE m.at >= w.since),
    'decoded', (SELECT jsonb_build_object('n', count(*), 'p50', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY m.total_ms))::integer,
                                          'p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY m.total_ms))::integer)
                  FROM public.instant_vin_request_metrics m WHERE m.at >= w.since AND m.decoded),
    'reused', (SELECT jsonb_build_object('n', count(*), 'p50', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY m.total_ms))::integer,
                                         'p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY m.total_ms))::integer)
                 FROM public.instant_vin_request_metrics m WHERE m.at >= w.since AND m.reused_session),
    'provider', (SELECT jsonb_build_object('n', count(*), 'p50', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY c.latency_ms))::integer,
                                           'p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY c.latency_ms))::integer)
                   FROM public.instant_vin_claims c
                  WHERE c.at >= w.since AND c.decision = 'authorized' AND c.settled_by = 'provider'
                    AND c.status <> 'not_sent' AND c.latency_ms IS NOT NULL)))
    INTO v_latency FROM w;

  -- Provider health, read only, from the shared MarketCheck call ledger.
  IF to_regclass('public.provider_call_events') IS NOT NULL THEN
    WITH w(label, since) AS (VALUES ('24h', v_now - interval '24 hours'), ('7d', v_now - interval '7 days'))
    SELECT jsonb_build_object('available', true) || jsonb_object_agg(w.label, (
      SELECT jsonb_build_object(
        'since', w.since,
        'total', count(*),
        'ok', count(*) FILTER (WHERE e.outcome IN ('ok', 'no_result')),
        'errors', count(*) FILTER (WHERE e.outcome IN ('refused_quota', 'refused_rate', 'refused_auth', 'provider_error', 'transport_error')),
        'refused', count(*) FILTER (WHERE e.outcome = 'budget_denied'),
        'unrecorded', count(*) FILTER (WHERE e.outcome = 'admitted'),
        'by_outcome', COALESCE((SELECT jsonb_object_agg(x.outcome, x.n) FROM (
            SELECT e2.outcome, count(*) AS n FROM public.provider_call_events e2
             WHERE e2.provider = 'marketcheck' AND e2.caller = 'instant-vin' AND e2.at >= w.since GROUP BY 1) x), '{}'::jsonb),
        'last_ok_at', max(e.at) FILTER (WHERE e.outcome IN ('ok', 'no_result')),
        'last_error_at', max(e.at) FILTER (WHERE e.outcome IN ('refused_quota', 'refused_rate', 'refused_auth', 'provider_error', 'transport_error')))
        FROM public.provider_call_events e
       WHERE e.provider = 'marketcheck' AND e.caller = 'instant-vin' AND e.at >= w.since))
      INTO v_provider FROM w;
    IF to_regclass('public.provider_call_budgets') IS NOT NULL THEN
      v_provider := v_provider || jsonb_build_object('account', (
        SELECT jsonb_build_object('monthly_call_cap', b.monthly_call_cap, 'enabled', b.enabled,
                 'month_calls', (SELECT count(*) FROM public.provider_call_events e
                                  WHERE e.provider = 'marketcheck' AND e.at >= v_month AND e.outcome NOT IN ('budget_denied', 'admitted')))
          FROM public.provider_call_budgets b WHERE b.provider = 'marketcheck'));
    END IF;
  END IF;

  -- Rooftops: every tenant with a ledger row, Instant VIN settings, an
  -- AutoLabels plan, or a claim or pull in the last 30 days.
  WITH sp AS (SELECT * FROM public.instant_vin_spend(v_month, v_next_month)),
  per AS (
    SELECT sp.tenant_id, count(*)::integer AS month_spend,
           (count(*) FILTER (WHERE sp.at >= v_day AND sp.at < v_next_day))::integer AS day_spend,
           max(sp.at) AS last_spend_at
      FROM sp GROUP BY sp.tenant_id
  ), emp AS (
    SELECT x.tenant_id, max(x.n)::integer AS employee_max_day
      FROM (SELECT sp.tenant_id, sp.actor_rep_id, count(*) AS n FROM sp
             WHERE sp.at >= v_day AND sp.at < v_next_day AND sp.actor_rep_id IS NOT NULL GROUP BY 1, 2) x
     GROUP BY x.tenant_id
  ), lastc AS (
    SELECT DISTINCT ON (c.tenant_id) c.tenant_id, c.decision, c.at
      FROM public.instant_vin_claims c WHERE c.at >= v_now - interval '30 days'
     ORDER BY c.tenant_id, c.id DESC
  ), appr AS (
    SELECT ap.tenant_id, count(*)::integer AS open_approvals FROM public.instant_vin_pull_approvals ap
     WHERE ap.consumed_at IS NULL AND ap.revoked_at IS NULL AND ap.expires_at > v_now GROUP BY 1
  ), waiting AS (
    SELECT c.tenant_id, count(DISTINCT c.vin)::integer AS awaiting FROM public.instant_vin_claims c
     WHERE c.decision = 'approval_required' AND c.at >= v_now - interval '24 hours'
       AND NOT EXISTS (SELECT 1 FROM public.instant_vin_claims c2
                        WHERE c2.tenant_id = c.tenant_id AND c2.vin = c.vin AND c2.decision = 'authorized' AND c2.id > c.id)
     GROUP BY 1
  ), sst AS (
    SELECT c.store_id,
           (count(*) FILTER (WHERE c.at >= v_month AND c.at < v_next_month))::integer AS month_spend,
           (count(*) FILTER (WHERE c.at >= v_day AND c.at < v_next_day))::integer AS day_spend,
           max(c.at) AS last_at
      FROM public.instant_vin_claims c
     WHERE c.store_id IS NOT NULL AND c.decision = 'authorized' AND c.at >= v_month AND c.at < v_next_month
       AND public.instant_vin_claim_is_spend(c.decision, c.status)
     GROUP BY c.store_id
  ), stores AS (
    -- Every store of the tenant, the ledger row beside the list the edge reads
    -- (listed NULL: settings.instant_vin.stores is absent, which lets every
    -- active store of an enabled tenant through before the ledger).
    SELECT x.tenant_id,
           jsonb_agg(jsonb_build_object(
             'store_id', x.id, 'name', x.display_name, 'status', x.status,
             'ledger', x.ledger, 'listed', x.listed,
             'in_sync', COALESCE(x.listed, x.status = 'active') = COALESCE((x.ledger ->> 'enabled')::boolean, false),
             'spend', jsonb_build_object('month', x.month_spend, 'day', x.day_spend, 'last_at', x.last_at,
                                         'month_cap', (x.ledger ->> 'monthly_cap')::integer, 'day_cap', (x.ledger ->> 'daily_cap')::integer))
             ORDER BY (x.status = 'active') DESC, lower(x.display_name), x.id) AS stores,
           (count(*) FILTER (WHERE x.status = 'active'))::integer AS active_stores,
           (count(*) FILTER (WHERE x.status = 'active' AND COALESCE((x.ledger ->> 'enabled')::boolean, false)))::integer AS enabled_stores
      FROM (
        SELECT ds.id, ds.tenant_id, ds.display_name, ds.status,
               CASE WHEN sa.store_id IS NOT NULL THEN jsonb_build_object(
                 'enabled', sa.enabled, 'monthly_cap', sa.monthly_cap, 'daily_cap', sa.daily_cap,
                 'autofilm_enabled', sa.autofilm_enabled, 'note', sa.note, 'updated_at', sa.updated_at, 'updated_by', sa.updated_by) END AS ledger,
               CASE WHEN jsonb_typeof(dp.settings) = 'object' AND jsonb_typeof(dp.settings -> 'instant_vin') = 'object'
                         AND (dp.settings -> 'instant_vin') ? 'stores' THEN
                 jsonb_typeof(dp.settings -> 'instant_vin' -> 'stores') = 'array'
                 AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(dp.settings -> 'instant_vin' -> 'stores') e WHERE lower(btrim(e)) = ds.id::text)
               END AS listed,
               COALESCE(sst.month_spend, 0) AS month_spend, COALESCE(sst.day_spend, 0) AS day_spend, sst.last_at
          FROM public.dealer_stores ds
          LEFT JOIN public.instant_vin_store_authorization sa ON sa.store_id = ds.id AND sa.tenant_id = ds.tenant_id
          LEFT JOIN public.dealer_profiles dp ON dp.tenant_id = ds.tenant_id
          LEFT JOIN sst ON sst.store_id = ds.id) x
     GROUP BY x.tenant_id
  ), cand AS (
    SELECT t.id, t.name, t.is_active,
           CASE WHEN jsonb_typeof(dp.settings) = 'object' THEN dp.settings -> 'instant_vin' END AS iv,
           ta.tenant_id IS NOT NULL AS has_ledger, ta.enabled AS l_enabled, ta.monthly_cap, ta.daily_cap, ta.per_employee_daily_cap,
           ta.autofilm_enabled, ta.autofilm_rooftop_id, ta.approval_mode, ta.note AS l_note, ta.updated_at AS l_updated_at, ta.updated_by AS l_updated_by,
           (SELECT e.status FROM public.app_entitlements e WHERE e.tenant_id = t.id AND e.app_slug = 'autolabels' LIMIT 1) AS autolabels_status,
           COALESCE(per.month_spend, 0) AS month_spend, COALESCE(per.day_spend, 0) AS day_spend, per.last_spend_at,
           COALESCE(emp.employee_max_day, 0) AS employee_max_day,
           lastc.decision AS last_decision, lastc.at AS last_claim_at,
           COALESCE(appr.open_approvals, 0) AS open_approvals, COALESCE(waiting.awaiting, 0) AS awaiting,
           COALESCE(stores.stores, '[]'::jsonb) AS store_rows, COALESCE(stores.active_stores, 0) AS active_stores,
           COALESCE(stores.enabled_stores, 0) AS enabled_stores
      FROM public.tenants t
      LEFT JOIN public.dealer_profiles dp ON dp.tenant_id = t.id
      LEFT JOIN public.instant_vin_tenant_authorization ta ON ta.tenant_id = t.id
      LEFT JOIN per ON per.tenant_id = t.id
      LEFT JOIN emp ON emp.tenant_id = t.id
      LEFT JOIN lastc ON lastc.tenant_id = t.id
      LEFT JOIN appr ON appr.tenant_id = t.id
      LEFT JOIN waiting ON waiting.tenant_id = t.id
      LEFT JOIN stores ON stores.tenant_id = t.id
     WHERE ta.tenant_id IS NOT NULL
        OR EXISTS (SELECT 1 FROM public.instant_vin_store_authorization sx WHERE sx.tenant_id = t.id)
        OR dp.settings ? 'instant_vin'
        OR per.tenant_id IS NOT NULL
        OR lastc.tenant_id IS NOT NULL
        OR EXISTS (SELECT 1 FROM public.app_entitlements e WHERE e.tenant_id = t.id AND e.app_slug = 'autolabels' AND e.status IN ('active', 'trial'))
  ), shaped AS (
    SELECT r.*,
           -- The switches the edge reads: strict JSON true.
           COALESCE(r.iv -> 'enabled' = 'true'::jsonb, false) AS s_enabled,
           COALESCE(r.iv -> 'automatic_miss' = 'true'::jsonb, false) AS s_automatic_miss,
           COALESCE(r.iv -> 'sister_apps' -> 'autofilm' = 'true'::jsonb, false) AS s_autofilm
      FROM cand r
  ), out AS (
    SELECT jsonb_build_object(
             'tenant_id', r.id,
             'name', r.name,
             'is_active', r.is_active,
             'autolabels_status', r.autolabels_status,
             'ledger', CASE WHEN r.has_ledger THEN jsonb_build_object(
                 'enabled', r.l_enabled, 'monthly_cap', r.monthly_cap, 'daily_cap', r.daily_cap,
                 'per_employee_daily_cap', r.per_employee_daily_cap, 'autofilm_enabled', r.autofilm_enabled,
                 'autofilm_rooftop_id', r.autofilm_rooftop_id, 'approval_mode', r.approval_mode,
                 'note', r.l_note, 'updated_at', r.l_updated_at, 'updated_by', r.l_updated_by) END,
             'settings', jsonb_build_object(
                 'present', r.iv IS NOT NULL, 'valid', r.iv IS NULL OR jsonb_typeof(r.iv) = 'object',
                 'enabled', r.s_enabled, 'automatic_miss', r.s_automatic_miss, 'autofilm', r.s_autofilm),
             'in_sync', COALESCE(r.l_enabled, false) = r.s_enabled AND COALESCE(r.autofilm_enabled, false) = r.s_autofilm,
             'spend', jsonb_build_object(
                 'month', r.month_spend, 'day', r.day_spend, 'employee_max_day', r.employee_max_day,
                 'month_cap', CASE WHEN r.has_ledger THEN LEAST(r.monthly_cap, a.per_tenant_monthly_cap) END,
                 'day_cap', r.daily_cap, 'employee_day_cap', r.per_employee_daily_cap, 'last_at', r.last_spend_at),
             'last_claim', CASE WHEN r.last_claim_at IS NULL THEN NULL ELSE jsonb_build_object('at', r.last_claim_at, 'decision', r.last_decision) END,
             'open_approvals', r.open_approvals,
             'awaiting_approval', r.awaiting,
             -- A tenant with more than one active store must name one (store_id) on every request.
             'stores', r.store_rows,
             'active_stores', r.active_stores,
             'enabled_stores', r.enabled_stores,
             'store_required', r.active_stores > 1,
             'store_list', CASE WHEN jsonb_typeof(r.iv) = 'object' AND r.iv ? 'stores' THEN
                 jsonb_build_object('present', true, 'valid', jsonb_typeof(r.iv -> 'stores') = 'array')
               ELSE jsonb_build_object('present', false, 'valid', true) END) AS j,
           COALESCE(r.l_enabled, false) AS on_, r.month_spend AS m, r.name AS n
      FROM shaped r
  )
  SELECT COALESCE((SELECT jsonb_agg(x.j ORDER BY x.on_ DESC, x.m DESC, x.n)
                     FROM (SELECT * FROM out ORDER BY on_ DESC, m DESC, n LIMIT 500) x), '[]'::jsonb),
         (SELECT count(*)::integer FROM out)
    INTO v_rooftops, v_rooftop_total;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', ap.id, 'tenant_id', ap.tenant_id, 'tenant_name', t.name, 'vin', ap.vin,
           'granted_by', ap.granted_by, 'granted_at', ap.granted_at, 'expires_at', ap.expires_at, 'note', ap.note,
           'consumed_at', ap.consumed_at, 'consumed_claim_id', ap.consumed_claim_id, 'revoked_at', ap.revoked_at,
           'state', CASE WHEN ap.consumed_at IS NOT NULL THEN 'consumed' WHEN ap.revoked_at IS NOT NULL THEN 'revoked'
                         WHEN ap.expires_at <= v_now THEN 'expired' ELSE 'open' END)
           ORDER BY ap.id DESC), '[]'::jsonb)
    INTO v_approvals
    FROM (SELECT * FROM public.instant_vin_pull_approvals x
           WHERE (x.consumed_at IS NULL AND x.revoked_at IS NULL AND x.expires_at > v_now)
              OR GREATEST(x.granted_at, x.consumed_at, x.revoked_at, LEAST(x.expires_at, v_now)) >= v_now - interval '24 hours'
           ORDER BY x.id DESC LIMIT 50) ap
    LEFT JOIN public.tenants t ON t.id = ap.tenant_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'tenant_id', q.tenant_id, 'tenant_name', t.name, 'vin', q.vin, 'attempts', q.attempts, 'last_at', q.last_at,
           'open_approval', EXISTS (SELECT 1 FROM public.instant_vin_pull_approvals ap WHERE ap.tenant_id = q.tenant_id AND ap.vin = q.vin
                                     AND ap.consumed_at IS NULL AND ap.revoked_at IS NULL AND ap.expires_at > v_now))
           ORDER BY q.last_at DESC), '[]'::jsonb)
    INTO v_requests
    FROM (SELECT c.tenant_id, c.vin, count(*)::integer AS attempts, max(c.at) AS last_at FROM public.instant_vin_claims c
           WHERE c.decision = 'approval_required' AND c.at >= v_now - interval '24 hours'
             AND NOT EXISTS (SELECT 1 FROM public.instant_vin_claims c2
                              WHERE c2.tenant_id = c.tenant_id AND c2.vin = c.vin AND c2.decision = 'authorized' AND c2.id > c.id)
           GROUP BY 1, 2 ORDER BY max(c.at) DESC LIMIT 50) q
    LEFT JOIN public.tenants t ON t.id = q.tenant_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', c.id, 'at', c.at, 'tenant_id', c.tenant_id, 'tenant_name', t.name, 'vin', c.vin,
           'requested_via', c.requested_via, 'decision', c.decision, 'status', c.status, 'repurchase_confirmed', c.repurchase_confirmed,
           'http_status', c.http_status, 'latency_ms', c.latency_ms, 'settled_at', c.settled_at, 'settled_by', c.settled_by)
           ORDER BY c.id DESC), '[]'::jsonb)
    INTO v_recent
    FROM (SELECT * FROM public.instant_vin_claims ORDER BY id DESC LIMIT 25) c
    LEFT JOIN public.tenants t ON t.id = c.tenant_id;

  SELECT count(*)::integer INTO v_stale FROM public.instant_vin_claims c
   WHERE c.status = 'pending' AND c.at < v_now - make_interval(secs => COALESCE(a.pending_timeout_seconds, 30));

  RETURN jsonb_build_object(
    'schema', 2,
    'generated_at', v_now,
    'window', jsonb_build_object('timezone', 'UTC', 'session_timezone', current_setting('TimeZone'),
                                 'month_start', v_month, 'day_start', v_day, 'next_month_start', v_next_month, 'next_day_start', v_next_day),
    'authorization', to_jsonb(a),
    'functions', jsonb_build_object(
      'claim_decode', to_regprocedure('public.instant_vin_claim_decode(uuid,text,text,uuid,uuid,uuid,boolean,uuid)') IS NOT NULL,
      'settle_claim', to_regprocedure('public.instant_vin_settle_claim(bigint,text,integer,integer,bigint)') IS NOT NULL,
      'authorize_pull_v1', to_regprocedure('public.instant_vin_authorize_pull(uuid,text,text)') IS NOT NULL,
      'admin_summary', to_regprocedure('public.instant_vin_admin_summary(integer)') IS NOT NULL,
      'settings_guard', to_regprocedure('public.dealer_profiles_instant_vin_guard()') IS NOT NULL),
    'limits', jsonb_build_object('max_cap', 100000, 'reuse_window_max_seconds', 86400, 'pending_timeout_min_seconds', 5,
                                 'pending_timeout_max_seconds', 600, 'approval_max_minutes', 1440, 'note_min', 5, 'note_max', 500),
    'spend', v_spend,
    'decisions', v_decisions,
    'latency', v_latency,
    'provider', v_provider,
    'rooftops', v_rooftops,
    'rooftops_total', v_rooftop_total,
    'approvals', v_approvals,
    'approval_requests', v_requests,
    'recent_claims', v_recent,
    'stale_pending', v_stale);
END $$;

CREATE OR REPLACE FUNCTION public.instant_vin_admin_update(p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := public.instant_vin_require_platform_admin();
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
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'invalid_patch' USING ERRCODE = '22023', DETAIL = 'the patch must be a JSON object';
  END IF;

  SELECT COALESCE(array_agg(k ORDER BY k), ARRAY[]::text[]) INTO v_keys FROM jsonb_object_keys(p_patch) AS t(k);
  SELECT array_agg(k ORDER BY k) INTO v_bad FROM unnest(v_keys) AS t(k)
   WHERE NOT k = ANY (ARRAY['enabled', 'monthly_pull_cap', 'per_tenant_monthly_cap', 'daily_pull_cap', 'reuse_window_seconds',
                            'pending_timeout_seconds', 'product_autolabels', 'product_autofilm', 'emergency_stop',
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
  IF NOT (v_keys && ARRAY['enabled', 'monthly_pull_cap', 'per_tenant_monthly_cap', 'daily_pull_cap', 'reuse_window_seconds',
                         'pending_timeout_seconds', 'product_autolabels', 'product_autofilm', 'emergency_stop', 'note']) THEN
    RAISE EXCEPTION 'invalid_patch' USING ERRCODE = '22023', DETAIL = 'nothing to change';
  END IF;

  FOR v_rec IN
    SELECT * FROM (VALUES
      ('monthly_pull_cap', 0, c_max),
      ('per_tenant_monthly_cap', 0, c_max),
      ('daily_pull_cap', 0, c_max),
      ('reuse_window_seconds', 0, 86400),
      ('pending_timeout_seconds', 5, 600)
    ) AS x(k, lo, hi)
  LOOP
    IF p_patch ? v_rec.k THEN
      v_val := p_patch -> v_rec.k;
      IF jsonb_typeof(v_val) <> 'number' THEN
        RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = v_rec.k || ' must be a whole number';
      END IF;
      v_num := (p_patch ->> v_rec.k)::numeric;
      IF v_num <> trunc(v_num) OR v_num < v_rec.lo OR v_num > v_rec.hi THEN
        RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023',
          DETAIL = format('%s must be a whole number from %s to %s', v_rec.k, v_rec.lo, v_rec.hi);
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

  -- The claim lock: once this returns, no claim is authorized against the row as it was.
  PERFORM pg_advisory_xact_lock(hashtext('instant_vin_authorize_pull'));
  INSERT INTO public.instant_vin_authorization (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
  SELECT * INTO v_before FROM public.instant_vin_authorization WHERE id = 1 FOR UPDATE;
  v_after := v_before;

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
      -- Releasing leaves pull authorization off; turning it on is its own, separately audited change.
      IF p_patch -> 'enabled' = 'true'::jsonb THEN
        RAISE EXCEPTION 'invalid_patch' USING ERRCODE = '22023',
          DETAIL = 'release the emergency stop first, then turn pull authorization on';
      END IF;
      v_after.emergency_stop := false;
      v_after.emergency_note := NULL;
      v_after.emergency_at := NULL;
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
  IF p_patch ? 'reuse_window_seconds' THEN v_after.reuse_window_seconds := (p_patch ->> 'reuse_window_seconds')::numeric::integer; END IF;
  IF p_patch ? 'pending_timeout_seconds' THEN v_after.pending_timeout_seconds := (p_patch ->> 'pending_timeout_seconds')::numeric::integer; END IF;
  IF p_patch ? 'note' THEN v_after.note := NULLIF(btrim(COALESCE(p_patch ->> 'note', '')), ''); END IF;

  -- Budgets are checked against each other only when this patch moves one,
  -- so an emergency stop is never refused over an unrelated old value.
  IF v_keys && ARRAY['monthly_pull_cap', 'per_tenant_monthly_cap', 'daily_pull_cap'] THEN
    IF v_after.per_tenant_monthly_cap > v_after.monthly_pull_cap THEN
      RAISE EXCEPTION 'invalid_caps' USING ERRCODE = '22023', DETAIL = 'the per-rooftop monthly cap is above the monthly cap';
    END IF;
    IF v_after.daily_pull_cap > v_after.monthly_pull_cap THEN
      RAISE EXCEPTION 'invalid_caps' USING ERRCODE = '22023', DETAIL = 'the daily cap is above the monthly cap';
    END IF;
  END IF;

  v_before_j := to_jsonb(v_before);
  v_after_j := to_jsonb(v_after);
  SELECT array_agg(k ORDER BY k) INTO v_changed
    FROM jsonb_object_keys(v_after_j) AS t(k)
   WHERE k NOT IN ('updated_at', 'updated_by', 'emergency_at') AND v_after_j -> k IS DISTINCT FROM v_before_j -> k;

  IF v_changed IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'changed', '[]'::jsonb, 'authorization', v_before_j);
  END IF;

  UPDATE public.instant_vin_authorization SET
    enabled = v_after.enabled,
    monthly_pull_cap = v_after.monthly_pull_cap,
    per_tenant_monthly_cap = v_after.per_tenant_monthly_cap,
    daily_pull_cap = v_after.daily_pull_cap,
    reuse_window_seconds = v_after.reuse_window_seconds,
    pending_timeout_seconds = v_after.pending_timeout_seconds,
    product_autolabels = v_after.product_autolabels,
    product_autofilm = v_after.product_autofilm,
    emergency_stop = v_after.emergency_stop,
    emergency_note = v_after.emergency_note,
    emergency_at = v_after.emergency_at,
    note = v_after.note,
    updated_at = now(),
    updated_by = v_uid::text
  WHERE id = 1
  RETURNING to_jsonb(instant_vin_authorization.*) INTO v_after_j;

  v_action := CASE
    WHEN v_after.emergency_stop AND NOT v_before.emergency_stop THEN 'instant_vin_emergency_stop_engaged'
    WHEN v_before.emergency_stop AND NOT v_after.emergency_stop THEN 'instant_vin_emergency_stop_released'
    ELSE 'instant_vin_authorization_changed' END;

  PERFORM public.instant_vin_admin_audit(v_action, 'instant_vin_authorization', '1', NULL, v_uid,
    jsonb_build_object(
      'changed', to_jsonb(v_changed),
      'before', (SELECT jsonb_object_agg(k, v_before_j -> k) FROM unnest(v_changed) AS k),
      'after', (SELECT jsonb_object_agg(k, v_after_j -> k) FROM unnest(v_changed) AS k),
      'reason', v_reason));

  RETURN jsonb_build_object('ok', true, 'changed', to_jsonb(v_changed), 'authorization', v_after_j);
END $$;

CREATE OR REPLACE FUNCTION public.instant_vin_admin_set_rooftop(p_tenant_id uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := public.instant_vin_require_platform_admin();
  c_max constant integer := 100000;
  c_note_min constant integer := 5;
  c_note_max constant integer := 500;
  v_keys text[];
  v_bad text[];
  v_key text;
  v_val jsonb;
  v_num numeric;
  v_reason text;
  v_l_before public.instant_vin_tenant_authorization%ROWTYPE;
  v_l_after public.instant_vin_tenant_authorization%ROWTYPE;
  v_had_ledger boolean;
  v_had_profile boolean;
  v_settings jsonb;
  v_iv_before jsonb;
  v_iv_after jsonb;
  v_apps jsonb;
  v_lb jsonb;
  v_la jsonb;
  v_changed text[];
  v_iv_changed boolean;
BEGIN
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'invalid_tenant' USING ERRCODE = '22023', DETAIL = 'a tenant id is required';
  END IF;
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'invalid_patch' USING ERRCODE = '22023', DETAIL = 'the patch must be a JSON object';
  END IF;
  SELECT COALESCE(array_agg(k ORDER BY k), ARRAY[]::text[]) INTO v_keys FROM jsonb_object_keys(p_patch) AS t(k);
  SELECT array_agg(k ORDER BY k) INTO v_bad FROM unnest(v_keys) AS t(k)
   WHERE NOT k = ANY (ARRAY['enabled', 'automatic_miss', 'autofilm', 'autofilm_rooftop_id', 'monthly_cap', 'daily_cap',
                            'per_employee_daily_cap', 'approval_mode', 'note', 'reason']);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'unknown_key' USING ERRCODE = '22023', DETAIL = array_to_string(v_bad, ',');
  END IF;
  IF NOT (v_keys && ARRAY['enabled', 'automatic_miss', 'autofilm', 'autofilm_rooftop_id', 'monthly_cap', 'daily_cap',
                         'per_employee_daily_cap', 'approval_mode', 'note']) THEN
    RAISE EXCEPTION 'invalid_patch' USING ERRCODE = '22023', DETAIL = 'nothing to change';
  END IF;
  FOREACH v_key IN ARRAY ARRAY['enabled', 'automatic_miss', 'autofilm'] LOOP
    IF p_patch ? v_key AND jsonb_typeof(p_patch -> v_key) <> 'boolean' THEN
      RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = v_key || ' must be true or false';
    END IF;
  END LOOP;
  FOREACH v_key IN ARRAY ARRAY['monthly_cap', 'daily_cap', 'per_employee_daily_cap'] LOOP
    IF p_patch ? v_key THEN
      v_val := p_patch -> v_key;
      IF jsonb_typeof(v_val) <> 'number' THEN
        RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = v_key || ' must be a whole number';
      END IF;
      v_num := (p_patch ->> v_key)::numeric;
      IF v_num <> trunc(v_num) OR v_num < 0 OR v_num > c_max THEN
        RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = format('%s must be a whole number from 0 to %s', v_key, c_max);
      END IF;
    END IF;
  END LOOP;
  IF p_patch ? 'autofilm_rooftop_id' AND NOT (jsonb_typeof(p_patch -> 'autofilm_rooftop_id') = 'null'
     OR (jsonb_typeof(p_patch -> 'autofilm_rooftop_id') = 'string'
         AND (p_patch ->> 'autofilm_rooftop_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')) THEN
    RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = 'autofilm_rooftop_id must be an AutoFilm rooftop id (uuid) or null';
  END IF;
  IF p_patch ? 'approval_mode' AND (jsonb_typeof(p_patch -> 'approval_mode') <> 'string'
     OR (p_patch ->> 'approval_mode') NOT IN ('automatic', 'approval_required')) THEN
    RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = 'approval_mode must be automatic or approval_required';
  END IF;
  FOREACH v_key IN ARRAY ARRAY['note', 'reason'] LOOP
    IF p_patch ? v_key AND jsonb_typeof(p_patch -> v_key) NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = v_key || ' must be text';
    END IF;
    IF length(btrim(COALESCE(p_patch ->> v_key, ''))) > c_note_max THEN
      RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = format('%s is longer than %s characters', v_key, c_note_max);
    END IF;
  END LOOP;
  v_reason := NULLIF(btrim(COALESCE(p_patch ->> 'reason', '')), '');
  IF NOT EXISTS (SELECT 1 FROM public.tenants WHERE id = p_tenant_id) THEN
    RAISE EXCEPTION 'unknown_tenant' USING ERRCODE = '22023', DETAIL = p_tenant_id::text;
  END IF;

  -- The claim lock: a rooftop switched off here admits no claim once this returns.
  PERFORM pg_advisory_xact_lock(hashtext('instant_vin_authorize_pull'));

  SELECT * INTO v_l_before FROM public.instant_vin_tenant_authorization WHERE tenant_id = p_tenant_id FOR UPDATE;
  v_had_ledger := FOUND;
  IF NOT v_had_ledger THEN
    -- No ledger row yet: the dealership's own settings never switch it on.
    IF NOT p_patch ? 'enabled' THEN
      RAISE EXCEPTION 'enabled_required' USING ERRCODE = '22023',
        DETAIL = 'this rooftop has no Instant VIN ledger row yet; say whether Instant VIN is on or off for it';
    END IF;
    v_l_before.tenant_id := p_tenant_id;
    v_l_before.enabled := false;
    v_l_before.monthly_cap := 0;
    v_l_before.daily_cap := 0;
    v_l_before.per_employee_daily_cap := 0;
    v_l_before.autofilm_enabled := false;
    v_l_before.approval_mode := 'automatic';
  END IF;
  v_l_after := v_l_before;
  IF p_patch ? 'enabled' THEN v_l_after.enabled := (p_patch ->> 'enabled')::boolean; END IF;
  IF p_patch ? 'autofilm' THEN v_l_after.autofilm_enabled := (p_patch ->> 'autofilm')::boolean; END IF;
  IF p_patch ? 'autofilm_rooftop_id' THEN v_l_after.autofilm_rooftop_id := (p_patch ->> 'autofilm_rooftop_id')::uuid; END IF;
  IF p_patch ? 'monthly_cap' THEN v_l_after.monthly_cap := (p_patch ->> 'monthly_cap')::numeric::integer; END IF;
  IF p_patch ? 'daily_cap' THEN v_l_after.daily_cap := (p_patch ->> 'daily_cap')::numeric::integer; END IF;
  IF p_patch ? 'per_employee_daily_cap' THEN v_l_after.per_employee_daily_cap := (p_patch ->> 'per_employee_daily_cap')::numeric::integer; END IF;
  IF p_patch ? 'approval_mode' THEN v_l_after.approval_mode := p_patch ->> 'approval_mode'; END IF;
  IF p_patch ? 'note' THEN v_l_after.note := NULLIF(btrim(COALESCE(p_patch ->> 'note', '')), ''); END IF;

  IF v_keys && ARRAY['monthly_cap', 'daily_cap', 'per_employee_daily_cap'] THEN
    IF v_l_after.daily_cap > v_l_after.monthly_cap THEN
      RAISE EXCEPTION 'invalid_caps' USING ERRCODE = '22023', DETAIL = 'the rooftop daily cap is above its monthly cap';
    END IF;
    IF v_l_after.per_employee_daily_cap > v_l_after.daily_cap THEN
      RAISE EXCEPTION 'invalid_caps' USING ERRCODE = '22023', DETAIL = 'the per-employee daily cap is above the rooftop daily cap';
    END IF;
  END IF;
  IF ((v_l_after.enabled AND NOT v_l_before.enabled) OR (v_l_after.autofilm_enabled AND NOT v_l_before.autofilm_enabled))
     AND (v_reason IS NULL OR length(v_reason) < c_note_min) THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023',
      DETAIL = format('say why paid pulls are being turned on for this rooftop, at least %s characters', c_note_min);
  END IF;

  SELECT dp.settings INTO v_settings FROM public.dealer_profiles dp WHERE dp.tenant_id = p_tenant_id FOR UPDATE;
  v_had_profile := FOUND;
  IF v_had_profile AND jsonb_typeof(v_settings) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'settings_unreadable' USING ERRCODE = '22023', DETAIL = 'dealer_profiles.settings is not a JSON object; fix it before changing Instant VIN';
  END IF;
  v_iv_before := v_settings -> 'instant_vin';
  -- Unknown keys inside instant_vin and inside sister_apps are kept. The two
  -- switches the ledger also holds are written from the ledger, as JSON booleans.
  v_iv_after := CASE WHEN jsonb_typeof(v_iv_before) = 'object' THEN v_iv_before ELSE '{}'::jsonb END;
  v_apps := CASE WHEN jsonb_typeof(v_iv_after -> 'sister_apps') = 'object' THEN v_iv_after -> 'sister_apps' ELSE '{}'::jsonb END;
  v_iv_after := v_iv_after || jsonb_build_object(
    'enabled', v_l_after.enabled,
    'automatic_miss', CASE WHEN p_patch ? 'automatic_miss' THEN (p_patch ->> 'automatic_miss')::boolean
                           ELSE COALESCE(v_iv_after -> 'automatic_miss' = 'true'::jsonb, false) END,
    'sister_apps', v_apps || jsonb_build_object('autofilm', v_l_after.autofilm_enabled));
  v_iv_changed := v_iv_after IS DISTINCT FROM v_iv_before;

  v_lb := to_jsonb(v_l_before) - 'tenant_id' - 'updated_at' - 'updated_by';
  v_la := to_jsonb(v_l_after) - 'tenant_id' - 'updated_at' - 'updated_by';
  SELECT array_agg(k ORDER BY k) INTO v_changed FROM jsonb_object_keys(v_la) AS t(k)
   WHERE NOT v_had_ledger OR v_la -> k IS DISTINCT FROM v_lb -> k;

  IF v_changed IS NULL AND NOT v_iv_changed THEN
    RETURN jsonb_build_object('ok', true, 'changed', false, 'tenant_id', p_tenant_id, 'ledger', to_jsonb(v_l_before), 'instant_vin', v_iv_before);
  END IF;

  IF v_changed IS NOT NULL THEN
    INSERT INTO public.instant_vin_tenant_authorization AS ta (tenant_id, enabled, monthly_cap, daily_cap, per_employee_daily_cap,
                autofilm_enabled, autofilm_rooftop_id, approval_mode, note, updated_at, updated_by)
    VALUES (p_tenant_id, v_l_after.enabled, v_l_after.monthly_cap, v_l_after.daily_cap, v_l_after.per_employee_daily_cap,
            v_l_after.autofilm_enabled, v_l_after.autofilm_rooftop_id, v_l_after.approval_mode, v_l_after.note, now(), v_uid::text)
    ON CONFLICT (tenant_id) DO UPDATE SET
      enabled = EXCLUDED.enabled, monthly_cap = EXCLUDED.monthly_cap, daily_cap = EXCLUDED.daily_cap,
      per_employee_daily_cap = EXCLUDED.per_employee_daily_cap, autofilm_enabled = EXCLUDED.autofilm_enabled,
      autofilm_rooftop_id = EXCLUDED.autofilm_rooftop_id, approval_mode = EXCLUDED.approval_mode, note = EXCLUDED.note,
      updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by
    RETURNING to_jsonb(ta.*) INTO v_la;
  ELSE
    v_la := to_jsonb(v_l_before);
  END IF;

  IF v_iv_changed THEN
    -- Sanctioned write: the settings guard keeps instant_vin as it was for any
    -- other writer that is not a platform admin.
    INSERT INTO public.instant_vin_admin_write_marks (txid, rpc) VALUES (txid_current(), 'instant_vin_admin_set_rooftop')
      ON CONFLICT (txid) DO UPDATE SET rpc = EXCLUDED.rpc, at = now();
    PERFORM set_config('instant_vin.admin_rpc', 'instant_vin_admin_set_rooftop', true);
    IF v_had_profile THEN
      UPDATE public.dealer_profiles
         SET settings = jsonb_set(settings, '{instant_vin}', v_iv_after, true), updated_by = v_uid
       WHERE tenant_id = p_tenant_id;
    ELSE
      INSERT INTO public.dealer_profiles (tenant_id, settings, updated_by)
      VALUES (p_tenant_id, jsonb_build_object('instant_vin', v_iv_after), v_uid);
    END IF;
    DELETE FROM public.instant_vin_admin_write_marks WHERE txid = txid_current();
    PERFORM set_config('instant_vin.admin_rpc', '', true);
  END IF;

  PERFORM public.instant_vin_admin_audit('instant_vin_rooftop_changed', 'tenant', p_tenant_id::text, p_tenant_id::text, v_uid,
    jsonb_build_object(
      'changed', COALESCE(to_jsonb(v_changed), '[]'::jsonb),
      'ledger_before', CASE WHEN v_had_ledger THEN to_jsonb(v_l_before) END,
      'ledger_after', v_la,
      'settings_before', v_iv_before,
      'settings_after', v_iv_after,
      'reason', v_reason));

  RETURN jsonb_build_object('ok', true, 'changed', true, 'tenant_id', p_tenant_id, 'ledger', v_la,
                            'instant_vin', v_iv_after, 'before', v_iv_before);
END $$;

CREATE OR REPLACE FUNCTION public.instant_vin_admin_set_store(
  p_tenant_id uuid, p_store_id uuid, p_enabled boolean, p_monthly_cap integer, p_daily_cap integer,
  p_autofilm_enabled boolean, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := public.instant_vin_require_platform_admin();
  c_max constant integer := 100000;
  c_note_min constant integer := 5;
  c_note_max constant integer := 500;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_store public.dealer_stores%ROWTYPE;
  v_before public.instant_vin_store_authorization%ROWTYPE;
  v_after public.instant_vin_store_authorization%ROWTYPE;
  v_had boolean;
  v_bj jsonb;
  v_aj jsonb;
  v_changed text[];
  v_settings jsonb;
  v_had_profile boolean;
  v_iv jsonb;
  v_list_before jsonb;
  v_list_after jsonb;
  v_list_changed boolean;
BEGIN
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'invalid_tenant' USING ERRCODE = '22023', DETAIL = 'a tenant id is required';
  END IF;
  IF p_store_id IS NULL THEN
    RAISE EXCEPTION 'invalid_store' USING ERRCODE = '22023', DETAIL = 'a store id is required';
  END IF;
  IF p_enabled IS NULL OR p_autofilm_enabled IS NULL THEN
    RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = 'enabled and autofilm_enabled must be true or false';
  END IF;
  IF p_monthly_cap IS NULL OR p_monthly_cap < 0 OR p_monthly_cap > c_max THEN
    RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = format('monthly_cap must be a whole number from 0 to %s', c_max);
  END IF;
  IF p_daily_cap IS NULL OR p_daily_cap < 0 OR p_daily_cap > c_max THEN
    RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = format('daily_cap must be a whole number from 0 to %s', c_max);
  END IF;
  -- 0 is no cap of the store's own, so only a monthly cap bounds the daily one.
  IF p_monthly_cap > 0 AND p_daily_cap > p_monthly_cap THEN
    RAISE EXCEPTION 'invalid_caps' USING ERRCODE = '22023', DETAIL = 'the store daily cap is above its monthly cap';
  END IF;
  IF length(COALESCE(v_note, '')) > c_note_max THEN
    RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = format('note is longer than %s characters', c_note_max);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenants WHERE id = p_tenant_id) THEN
    RAISE EXCEPTION 'unknown_tenant' USING ERRCODE = '22023', DETAIL = p_tenant_id::text;
  END IF;

  -- The claim lock: a store switched off here admits no claim once this returns.
  PERFORM pg_advisory_xact_lock(hashtext('instant_vin_authorize_pull'));

  SELECT * INTO v_store FROM public.dealer_stores ds WHERE ds.id = p_store_id;
  IF NOT FOUND OR v_store.tenant_id <> p_tenant_id THEN
    RAISE EXCEPTION 'store_not_in_tenant' USING ERRCODE = '22023', DETAIL = format('store %s is not a store of tenant %s', p_store_id, p_tenant_id);
  END IF;
  IF p_enabled AND v_store.status <> 'active' THEN
    RAISE EXCEPTION 'store_inactive' USING ERRCODE = '22023', DETAIL = 'an inactive store cannot be turned on';
  END IF;

  SELECT * INTO v_before FROM public.instant_vin_store_authorization x WHERE x.store_id = p_store_id FOR UPDATE;
  v_had := FOUND;
  IF NOT v_had THEN
    v_before.store_id := p_store_id;
    v_before.tenant_id := p_tenant_id;
    v_before.enabled := false;
    v_before.monthly_cap := 0;
    v_before.daily_cap := 0;
    v_before.autofilm_enabled := false;
  END IF;
  -- A note that is not given keeps the note the row has.
  v_after := v_before;
  v_after.tenant_id := p_tenant_id;
  v_after.enabled := p_enabled;
  v_after.monthly_cap := p_monthly_cap;
  v_after.daily_cap := p_daily_cap;
  v_after.autofilm_enabled := p_autofilm_enabled;
  IF p_note IS NOT NULL THEN v_after.note := v_note; END IF;
  IF ((v_after.enabled AND NOT v_before.enabled) OR (v_after.autofilm_enabled AND NOT v_before.autofilm_enabled))
     AND (v_note IS NULL OR length(v_note) < c_note_min) THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023',
      DETAIL = format('say in the note why paid pulls are being turned on for this store, at least %s characters', c_note_min);
  END IF;

  v_bj := to_jsonb(v_before) - 'store_id' - 'tenant_id' - 'updated_at' - 'updated_by';
  v_aj := to_jsonb(v_after) - 'store_id' - 'tenant_id' - 'updated_at' - 'updated_by';
  SELECT array_agg(k ORDER BY k) INTO v_changed FROM jsonb_object_keys(v_aj) AS t(k)
   WHERE NOT v_had OR v_aj -> k IS DISTINCT FROM v_bj -> k;

  IF v_changed IS NOT NULL THEN
    INSERT INTO public.instant_vin_store_authorization AS sa (store_id, tenant_id, enabled, monthly_cap, daily_cap, autofilm_enabled, note, updated_at, updated_by)
    VALUES (p_store_id, p_tenant_id, v_after.enabled, v_after.monthly_cap, v_after.daily_cap, v_after.autofilm_enabled, v_after.note, now(), v_uid::text)
    ON CONFLICT (store_id) DO UPDATE SET
      tenant_id = EXCLUDED.tenant_id, enabled = EXCLUDED.enabled, monthly_cap = EXCLUDED.monthly_cap, daily_cap = EXCLUDED.daily_cap,
      autofilm_enabled = EXCLUDED.autofilm_enabled, note = EXCLUDED.note, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by
    RETURNING to_jsonb(sa.*) INTO v_aj;
  ELSE
    v_aj := to_jsonb(v_before);
  END IF;

  -- The list the edge reads: every active store of this tenant with an enabled row.
  SELECT COALESCE(jsonb_agg(sa.store_id::text ORDER BY sa.store_id::text), '[]'::jsonb) INTO v_list_after
    FROM public.instant_vin_store_authorization sa
    JOIN public.dealer_stores ds ON ds.id = sa.store_id AND ds.tenant_id = sa.tenant_id
   WHERE sa.tenant_id = p_tenant_id AND sa.enabled AND ds.status = 'active';

  SELECT dp.settings INTO v_settings FROM public.dealer_profiles dp WHERE dp.tenant_id = p_tenant_id FOR UPDATE;
  v_had_profile := FOUND;
  IF v_had_profile AND jsonb_typeof(v_settings) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'settings_unreadable' USING ERRCODE = '22023', DETAIL = 'dealer_profiles.settings is not a JSON object; fix it before changing Instant VIN';
  END IF;
  v_iv := v_settings -> 'instant_vin';
  IF v_iv IS NOT NULL AND jsonb_typeof(v_iv) <> 'object' THEN
    RAISE EXCEPTION 'settings_unreadable' USING ERRCODE = '22023',
      DETAIL = 'dealer_profiles.settings.instant_vin is not a JSON object; save the rooftop first, which rewrites it from the ledger';
  END IF;
  v_list_before := v_iv -> 'stores';
  v_list_changed := v_list_after IS DISTINCT FROM v_list_before;

  IF v_changed IS NULL AND NOT v_list_changed THEN
    RETURN jsonb_build_object('ok', true, 'changed', false, 'tenant_id', p_tenant_id, 'store_id', p_store_id,
                              'store', v_aj, 'stores', v_list_after);
  END IF;

  IF v_list_changed THEN
    -- Sanctioned write: the settings guard keeps instant_vin as it was for any
    -- other writer that is not a platform admin. Only the stores key changes.
    INSERT INTO public.instant_vin_admin_write_marks (txid, rpc) VALUES (txid_current(), 'instant_vin_admin_set_store')
      ON CONFLICT (txid) DO UPDATE SET rpc = EXCLUDED.rpc, at = now();
    PERFORM set_config('instant_vin.admin_rpc', 'instant_vin_admin_set_store', true);
    IF v_had_profile THEN
      UPDATE public.dealer_profiles
         SET settings = CASE WHEN v_iv IS NULL THEN jsonb_set(settings, '{instant_vin}', jsonb_build_object('stores', v_list_after), true)
                             ELSE jsonb_set(settings, '{instant_vin,stores}', v_list_after, true) END,
             updated_by = v_uid
       WHERE tenant_id = p_tenant_id;
    ELSE
      INSERT INTO public.dealer_profiles (tenant_id, settings, updated_by)
      VALUES (p_tenant_id, jsonb_build_object('instant_vin', jsonb_build_object('stores', v_list_after)), v_uid);
    END IF;
    DELETE FROM public.instant_vin_admin_write_marks WHERE txid = txid_current();
    PERFORM set_config('instant_vin.admin_rpc', '', true);
  END IF;

  PERFORM public.instant_vin_admin_audit('instant_vin_store_changed', 'dealer_store', p_store_id::text, p_tenant_id::text, v_uid,
    jsonb_build_object(
      'tenant_id', p_tenant_id,
      'store_id', p_store_id,
      'store_name', v_store.display_name,
      'changed', COALESCE(to_jsonb(v_changed), '[]'::jsonb),
      'before', CASE WHEN v_had THEN to_jsonb(v_before) END,
      'after', v_aj,
      'stores_before', v_list_before,
      'stores_after', v_list_after,
      'note', v_note));

  RETURN jsonb_build_object('ok', true, 'changed', true, 'tenant_id', p_tenant_id, 'store_id', p_store_id,
                            'store', v_aj, 'stores', v_list_after, 'stores_before', v_list_before);
END $$;

CREATE OR REPLACE FUNCTION public.instant_vin_admin_approve_pull(p_tenant_id uuid, p_vin text, p_minutes integer, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := public.instant_vin_require_platform_admin();
  v_vin text := upper(btrim(COALESCE(p_vin, '')));
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_mode text;
  v_superseded bigint[];
  v_row public.instant_vin_pull_approvals%ROWTYPE;
BEGIN
  IF p_tenant_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants WHERE id = p_tenant_id) THEN
    RAISE EXCEPTION 'unknown_tenant' USING ERRCODE = '22023', DETAIL = COALESCE(p_tenant_id::text, 'a tenant id is required');
  END IF;
  IF v_vin !~ '^[A-HJ-NPR-Z0-9]{17}$' THEN
    RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = 'the VIN must be 17 characters, without I, O or Q';
  END IF;
  IF p_minutes IS NULL OR p_minutes < 1 OR p_minutes > 1440 THEN
    RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = 'an approval lasts from 1 to 1440 minutes';
  END IF;
  IF length(COALESCE(v_note, '')) > 500 THEN
    RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = 'the note is longer than 500 characters';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('instant_vin_authorize_pull'));
  SELECT ta.approval_mode INTO v_mode FROM public.instant_vin_tenant_authorization ta WHERE ta.tenant_id = p_tenant_id;
  -- A new approval replaces an open one for the same rooftop and VIN.
  WITH r AS (
    UPDATE public.instant_vin_pull_approvals SET revoked_at = now(), revoked_by = v_uid::text
     WHERE tenant_id = p_tenant_id AND vin = v_vin AND consumed_at IS NULL AND revoked_at IS NULL
    RETURNING id)
  SELECT array_agg(id ORDER BY id) INTO v_superseded FROM r;
  INSERT INTO public.instant_vin_pull_approvals (tenant_id, vin, granted_by, granted_at, expires_at, note)
  VALUES (p_tenant_id, v_vin, v_uid::text, now(), now() + make_interval(mins => p_minutes), v_note)
  RETURNING * INTO v_row;

  PERFORM public.instant_vin_admin_audit('instant_vin_pull_approved', 'tenant', p_tenant_id::text, p_tenant_id::text, v_uid,
    jsonb_build_object('approval_id', v_row.id, 'vin', v_vin, 'minutes', p_minutes, 'expires_at', v_row.expires_at,
                       'note', v_note, 'superseded', COALESCE(to_jsonb(v_superseded), '[]'::jsonb), 'approval_mode', v_mode));
  RETURN jsonb_build_object('ok', true, 'approval_id', v_row.id, 'tenant_id', p_tenant_id, 'vin', v_vin,
                            'expires_at', v_row.expires_at, 'approval_mode', v_mode,
                            'superseded', COALESCE(to_jsonb(v_superseded), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.instant_vin_admin_revoke_approval(p_approval_id bigint, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := public.instant_vin_require_platform_admin();
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_row public.instant_vin_pull_approvals%ROWTYPE;
BEGIN
  IF length(COALESCE(v_reason, '')) > 500 THEN
    RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = 'the reason is longer than 500 characters';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('instant_vin_authorize_pull'));
  UPDATE public.instant_vin_pull_approvals SET revoked_at = now(), revoked_by = v_uid::text
   WHERE id = p_approval_id AND consumed_at IS NULL AND revoked_at IS NULL
  RETURNING * INTO v_row;
  IF v_row.id IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'changed', false, 'approval_id', p_approval_id);
  END IF;
  PERFORM public.instant_vin_admin_audit('instant_vin_pull_approval_revoked', 'tenant', v_row.tenant_id::text, v_row.tenant_id::text, v_uid,
    jsonb_build_object('approval_id', v_row.id, 'vin', v_row.vin, 'expires_at', v_row.expires_at, 'reason', v_reason));
  RETURN jsonb_build_object('ok', true, 'changed', true, 'approval_id', v_row.id);
END $$;

CREATE OR REPLACE FUNCTION public.instant_vin_admin_reconcile(p_apply boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := public.instant_vin_require_platform_admin();
  v_apply boolean := COALESCE(p_apply, false);
  v_now timestamptz := now();
  v_month timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_next_month timestamptz := (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC';
  v_day timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_next_day timestamptz := (date_trunc('day', now() AT TIME ZONE 'UTC') + interval '1 day') AT TIME ZONE 'UTC';
  a public.instant_vin_authorization%ROWTYPE;
  v_events boolean := to_regclass('public.provider_call_events') IS NOT NULL;
  v_stale jsonb;
  v_stale_ids bigint[];
  v_settled integer := 0;
  v_no_event jsonb;
  v_no_event_n integer;
  v_orphans jsonb := NULL;
  v_orphans_n integer := NULL;
  v_event_n integer := NULL;
  v_totals jsonb;
  v_rooftops jsonb;
  v_out jsonb;
BEGIN
  IF v_apply THEN PERFORM pg_advisory_xact_lock(hashtext('instant_vin_authorize_pull')); END IF;
  SELECT * INTO a FROM public.instant_vin_authorization WHERE id = 1;

  SELECT array_agg(x.id ORDER BY x.id),
         COALESCE(jsonb_agg(jsonb_build_object('claim_id', x.id, 'tenant_id', x.tenant_id, 'vin', x.vin, 'at', x.at,
                                               'age_seconds', floor(extract(epoch FROM v_now - x.at))::integer) ORDER BY x.id), '[]'::jsonb)
    INTO v_stale_ids, v_stale
    FROM (SELECT c.id, c.tenant_id, c.vin, c.at FROM public.instant_vin_claims c
           WHERE c.status = 'pending' AND c.at < v_now - make_interval(secs => COALESCE(a.pending_timeout_seconds, 30))
           ORDER BY c.id LIMIT 500) x;
  IF v_apply AND v_stale_ids IS NOT NULL THEN
    -- Nobody recorded an outcome in time: a possible charge, counted and never retried blindly.
    UPDATE public.instant_vin_claims SET status = 'uncertain', settled_at = v_now, settled_by = 'reconcile'
     WHERE id = ANY (v_stale_ids) AND status = 'pending';
    GET DIAGNOSTICS v_settled = ROW_COUNT;
  END IF;

  -- Authorized claims this month that went, or may have gone, to the provider
  -- with no provider event to match.
  WITH x AS (
    SELECT c.id, c.tenant_id, c.vin, c.at, c.status, c.settled_by, c.provider_event_id
      FROM public.instant_vin_claims c
     WHERE c.decision = 'authorized' AND c.at >= v_month AND c.at < v_next_month
       AND c.status IN ('succeeded', 'rejected', 'error', 'rate_limited', 'uncertain')
       AND (c.provider_event_id IS NULL
            OR (v_events AND NOT EXISTS (SELECT 1 FROM public.provider_call_events e WHERE e.id = c.provider_event_id))))
  SELECT (SELECT count(*)::integer FROM x),
         COALESCE((SELECT jsonb_agg(jsonb_build_object('claim_id', y.id, 'tenant_id', y.tenant_id, 'vin', y.vin, 'at', y.at,
                                                      'status', y.status, 'settled_by', y.settled_by, 'provider_event_id', y.provider_event_id)
                                    ORDER BY y.id DESC)
                     FROM (SELECT * FROM x ORDER BY id DESC LIMIT 200) y), '[]'::jsonb)
    INTO v_no_event_n, v_no_event;

  IF v_events THEN
    -- Provider events from instant-vin this month that no claim names. A live
    -- ledger pull for the same rooftop and VIN within minutes explains it.
    WITH e AS (
      SELECT ev.id, ev.at, ev.tenant_id, ev.vin, ev.outcome, ev.http_status,
             (SELECT p.id FROM public.instant_vin_pulls p
               WHERE p.tenant_id = ev.tenant_id AND p.vin = ev.vin
                 AND p.at BETWEEN ev.at - interval '5 minutes' AND ev.at + interval '1 minute'
                 AND NOT EXISTS (SELECT 1 FROM public.instant_vin_claims lc WHERE lc.legacy_pull_id = p.id)
               ORDER BY abs(extract(epoch FROM p.at - ev.at)) LIMIT 1) AS legacy_pull_id
        FROM public.provider_call_events ev
       WHERE ev.provider = 'marketcheck' AND ev.caller = 'instant-vin' AND ev.at >= v_month AND ev.at < v_next_month
         AND ev.outcome <> 'budget_denied'
         AND NOT EXISTS (SELECT 1 FROM public.instant_vin_claims c WHERE c.provider_event_id = ev.id))
    SELECT (SELECT count(*)::integer FROM e),
           COALESCE((SELECT jsonb_agg(jsonb_build_object('event_id', z.id, 'at', z.at, 'tenant_id', z.tenant_id, 'vin', z.vin,
                                                        'outcome', z.outcome, 'http_status', z.http_status, 'legacy_pull_id', z.legacy_pull_id)
                                      ORDER BY z.id DESC)
                       FROM (SELECT * FROM e ORDER BY id DESC LIMIT 200) z), '[]'::jsonb)
      INTO v_orphans_n, v_orphans;
    SELECT count(*)::integer INTO v_event_n FROM public.provider_call_events ev
     WHERE ev.provider = 'marketcheck' AND ev.caller = 'instant-vin' AND ev.at >= v_month AND ev.at < v_next_month
       AND ev.outcome NOT IN ('budget_denied');
  END IF;

  WITH s AS (SELECT * FROM public.instant_vin_spend(v_month, v_next_month))
  SELECT jsonb_build_object(
    'month', jsonb_build_object(
      'claims', count(*) FILTER (WHERE s.ledger = 'claims'),
      'legacy_unlinked', count(*) FILTER (WHERE s.ledger = 'legacy'),
      'legacy_linked', (SELECT count(*) FROM public.instant_vin_pulls p
                         WHERE p.at >= v_month AND p.at < v_next_month
                           AND EXISTS (SELECT 1 FROM public.instant_vin_claims lc WHERE lc.legacy_pull_id = p.id)),
      'legacy_rows', (SELECT count(*) FROM public.instant_vin_pulls p WHERE p.at >= v_month AND p.at < v_next_month),
      'total', count(*),
      'cap', a.monthly_pull_cap,
      'provider_events', v_event_n),
    'day', jsonb_build_object(
      'claims', count(*) FILTER (WHERE s.ledger = 'claims' AND s.at >= v_day AND s.at < v_next_day),
      'legacy_unlinked', count(*) FILTER (WHERE s.ledger = 'legacy' AND s.at >= v_day AND s.at < v_next_day),
      'total', count(*) FILTER (WHERE s.at >= v_day AND s.at < v_next_day),
      'cap', a.daily_pull_cap))
    INTO v_totals FROM s;

  WITH s AS (SELECT * FROM public.instant_vin_spend(v_month, v_next_month)),
  per AS (
    SELECT s.tenant_id,
           count(*) FILTER (WHERE s.ledger = 'claims') AS claims,
           count(*) FILTER (WHERE s.ledger = 'legacy') AS legacy,
           count(*) AS total,
           count(*) FILTER (WHERE s.at >= v_day AND s.at < v_next_day) AS day_total
      FROM s GROUP BY s.tenant_id)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'tenant_id', per.tenant_id, 'name', t.name,
           'month', jsonb_build_object('claims', per.claims, 'legacy', per.legacy, 'total', per.total,
                                       'cap', CASE WHEN ta.tenant_id IS NOT NULL THEN LEAST(ta.monthly_cap, a.per_tenant_monthly_cap) END),
           'day', jsonb_build_object('total', per.day_total, 'cap', ta.daily_cap),
           'over_cap', (ta.tenant_id IS NOT NULL AND (per.total > LEAST(ta.monthly_cap, a.per_tenant_monthly_cap) OR per.day_total > ta.daily_cap))
                       OR (ta.tenant_id IS NULL AND per.total > a.per_tenant_monthly_cap))
           ORDER BY per.total DESC, t.name), '[]'::jsonb)
    INTO v_rooftops
    FROM per
    LEFT JOIN public.tenants t ON t.id = per.tenant_id
    LEFT JOIN public.instant_vin_tenant_authorization ta ON ta.tenant_id = per.tenant_id;

  v_out := jsonb_build_object(
    'ok', true,
    'applied', v_apply,
    'generated_at', v_now,
    'window', jsonb_build_object('timezone', 'UTC', 'month_start', v_month, 'day_start', v_day),
    'pending_timeout_seconds', a.pending_timeout_seconds,
    'stale_pending', jsonb_build_object('count', COALESCE(array_length(v_stale_ids, 1), 0), 'claims', v_stale),
    'settled', v_settled,
    'provider_events_available', v_events,
    'claims_without_event', jsonb_build_object('count', v_no_event_n, 'claims', v_no_event),
    'events_without_claim', CASE WHEN v_events THEN jsonb_build_object('count', v_orphans_n, 'events', v_orphans) END,
    'totals', v_totals,
    'rooftops', v_rooftops);

  IF v_apply THEN
    PERFORM public.instant_vin_admin_audit('instant_vin_reconciled', 'instant_vin_authorization', '1', NULL, v_uid,
      jsonb_build_object('settled', v_settled, 'claim_ids', COALESCE(to_jsonb(v_stale_ids), '[]'::jsonb),
                         'claims_without_event', v_no_event_n, 'events_without_claim', v_orphans_n, 'totals', v_totals));
  END IF;
  RETURN v_out;
END $$;

REVOKE ALL ON FUNCTION public.instant_vin_require_platform_admin() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.instant_vin_spend(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.instant_vin_admin_audit(text, text, text, text, uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.instant_vin_admin_overview() FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.instant_vin_admin_update(jsonb) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.instant_vin_admin_set_rooftop(uuid, jsonb) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.instant_vin_admin_set_store(uuid, uuid, boolean, integer, integer, boolean, text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.instant_vin_admin_approve_pull(uuid, text, integer, text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.instant_vin_admin_revoke_approval(bigint, text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.instant_vin_admin_reconcile(boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.instant_vin_admin_overview() TO authenticated;
GRANT EXECUTE ON FUNCTION public.instant_vin_admin_update(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.instant_vin_admin_set_rooftop(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.instant_vin_admin_set_store(uuid, uuid, boolean, integer, integer, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.instant_vin_admin_approve_pull(uuid, text, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.instant_vin_admin_revoke_approval(bigint, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.instant_vin_admin_reconcile(boolean) TO authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.instant_vin_require_platform_admin(), public.instant_vin_spend(timestamptz, timestamptz),
      public.instant_vin_admin_audit(text, text, text, text, uuid, jsonb), public.instant_vin_admin_overview(),
      public.instant_vin_admin_update(jsonb), public.instant_vin_admin_set_rooftop(uuid, jsonb),
      public.instant_vin_admin_set_store(uuid, uuid, boolean, integer, integer, boolean, text),
      public.instant_vin_admin_approve_pull(uuid, text, integer, text), public.instant_vin_admin_revoke_approval(bigint, text),
      public.instant_vin_admin_reconcile(boolean) FROM sandbox_exec';
  END IF;
END $$;

COMMENT ON FUNCTION public.instant_vin_admin_overview() IS
  'Platform admins only. Instant VIN authorization, every rooftop ledger row beside its dealer_profiles switches, every store of each rooftop group with its activation, caps and spend, spend against every cap in UTC windows, decisions, latency, provider health, approvals and recent claims.';
COMMENT ON FUNCTION public.instant_vin_admin_set_store(uuid, uuid, boolean, integer, integer, boolean, text) IS
  'Platform admins only. Writes one store''s instant_vin_store_authorization row and dealer_profiles.settings.instant_vin.stores (the enabled active stores of the tenant) together under the claim lock; every other settings key is kept. Turning paid pulls on needs a note. Audited.';
COMMENT ON FUNCTION public.instant_vin_admin_update(jsonb) IS
  'Platform admins only. Patches instant_vin_authorization from whitelisted keys under the claim lock; an emergency stop needs a note and turns pull authorization off; releasing it or switching pull authorization needs a reason. Audited.';
COMMENT ON FUNCTION public.instant_vin_admin_set_rooftop(uuid, jsonb) IS
  'Platform admins only. Writes one rooftop''s instant_vin_tenant_authorization row and dealer_profiles.settings.instant_vin together under the claim lock; every other settings key is kept. Audited.';
COMMENT ON FUNCTION public.instant_vin_admin_approve_pull(uuid, text, integer, text) IS
  'Platform admins only. A one-time approval for one rooftop and VIN, valid 1 to 1440 minutes, consumed by the next authorized claim. Audited.';
COMMENT ON FUNCTION public.instant_vin_admin_revoke_approval(bigint, text) IS
  'Platform admins only. Revokes an open approval. Audited.';
COMMENT ON FUNCTION public.instant_vin_admin_reconcile(boolean) IS
  'Platform admins only. Dry run by default: stale pending claims, claims without a provider event, instant-vin provider events without a claim, month totals per ledger and per rooftop. With true, settles the stale claims as uncertain and writes one audit row.';

COMMIT;
