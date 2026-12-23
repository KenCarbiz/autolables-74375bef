-- PROPOSED, NOT APPLIED. Instant VIN phase 2: one paid decode per (tenant, VIN).
--
-- Live state read on 2026-12-22 (pg_catalog, read only): instant_vin_authorization
-- and instant_vin_pulls exist (drizzle 0093), the authorization row is enabled
-- with monthly_pull_cap = 100 and per_tenant_monthly_cap = 100 ("Harte INFINITI
-- pilot"), instant_vin_pulls holds 0 rows, and one tenant has
-- dealer_profiles.settings.instant_vin.enabled = true.
--
-- This ADDS, and changes no existing function (instant_vin_authorize_pull v1
-- keeps md5 d7839ed482951fcd89722658987b0368):
--   on instant_vin_authorization      daily cap, reuse window, pending timeout,
--                                     a switch per product, an emergency stop
--                                     (a trigger keeps enabled false while it
--                                     holds, so v1 refuses too);
--   instant_vin_tenant_authorization  which tenants may buy, their own caps, the
--                                     AutoFilm switch and rooftop a sister call
--                                     must come from, and whether every pull
--                                     needs a platform admin's approval
--                                     (writable by service role only: a tenant
--                                     manager cannot self-activate);
--   instant_vin_store_authorization   which stores (dealer_stores rows, the
--                                     rooftops of a dealer group) may buy, with
--                                     their own caps and AutoFilm switch; no row
--                                     means the store cannot buy (service role
--                                     and the definer functions only);
--   instant_vin_pull_approvals        one-time, time-limited approvals for one
--                                     tenant and VIN, consumed by the claim;
--   instant_vin_claims                one row per decode attempt, written under a
--                                     lock BEFORE the provider is asked, then
--                                     settled with what happened, with the
--                                     store it was for;
--   instant_vin_claim_decode()        the atomic decision, for one store of the
--                                     tenant (p_store_id, the last argument;
--                                     implied when the tenant has one active
--                                     store). Idempotent on request_id;
--   instant_vin_settle_claim()        records the provider outcome;
--   instant_vin_request_metrics       latency per request, no vehicle data;
--   instant_vin_admin_summary()       System Controls read model;
--   audit triggers on both authorization tables.
--
-- Atomic with v1 during the rollout: the claim takes the SAME advisory lock as
-- instant_vin_authorize_pull, and every authorized claim also writes one
-- instant_vin_pulls row (linked by legacy_pull_id), so v1 counts claim spend
-- and a claim counts v1 spend. Each pull is counted once: claims that reached,
-- or may have reached, the provider, plus pulls rows no claim wrote.
--
-- What counts toward a cap: an authorized claim that is pending, succeeded,
-- rejected, error, rate_limited or uncertain. A claim the shared provider gate
-- refused before any request was sent (not_sent) and a refused decision
-- (prevented) do not. Every window is a UTC calendar day or month, whatever
-- the session TimeZone. Under the lock the decision counts the live ledger
-- (every authorized claim has its row there, by constraint) less the not_sent
-- claims, and each count stops at its cap, so the time the lock is held
-- follows the cap rather than the month's volume.
--
-- The live instant_vin_authorize_pull keeps working until the edge function
-- sees instant_vin_claim_decode exist (it then stops calling it). Nothing here
-- touches provider_call_* or the account coordinator; a claim that is
-- authorized is still subject to admitProviderCall.
-- Rollback: instant_vin_decode_claims.rollback.sql.

BEGIN;

ALTER TABLE public.instant_vin_authorization
  ADD COLUMN IF NOT EXISTS daily_pull_cap integer NOT NULL DEFAULT 0 CHECK (daily_pull_cap >= 0),
  ADD COLUMN IF NOT EXISTS reuse_window_seconds integer NOT NULL DEFAULT 1800 CHECK (reuse_window_seconds BETWEEN 0 AND 86400),
  ADD COLUMN IF NOT EXISTS pending_timeout_seconds integer NOT NULL DEFAULT 30 CHECK (pending_timeout_seconds BETWEEN 5 AND 600),
  ADD COLUMN IF NOT EXISTS product_autolabels boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS product_autofilm boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS emergency_stop boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS emergency_note text,
  ADD COLUMN IF NOT EXISTS emergency_at timestamptz,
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
ALTER TABLE public.instant_vin_tenant_authorization
  ADD COLUMN IF NOT EXISTS autofilm_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS approval_mode text NOT NULL DEFAULT 'automatic';
ALTER TABLE public.instant_vin_tenant_authorization
  DROP CONSTRAINT IF EXISTS instant_vin_tenant_authorization_approval_mode_check,
  ADD CONSTRAINT instant_vin_tenant_authorization_approval_mode_check CHECK (approval_mode IN ('automatic', 'approval_required'));

-- One row per store (dealer_stores) that may buy. A tenant that is enabled
-- buys only for its stores with an enabled row here. Caps of 0 mean no cap of
-- the store's own; the tenant and global caps still apply.
CREATE TABLE IF NOT EXISTS public.instant_vin_store_authorization (
  store_id uuid PRIMARY KEY REFERENCES public.dealer_stores(id) ON DELETE RESTRICT,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  enabled boolean NOT NULL DEFAULT false,
  monthly_cap integer NOT NULL DEFAULT 0 CHECK (monthly_cap >= 0),
  daily_cap integer NOT NULL DEFAULT 0 CHECK (daily_cap >= 0),
  autofilm_enabled boolean NOT NULL DEFAULT false,
  note text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);
CREATE INDEX IF NOT EXISTS instant_vin_store_authorization_tenant_idx ON public.instant_vin_store_authorization (tenant_id);

CREATE TABLE IF NOT EXISTS public.instant_vin_claims (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  vin text NOT NULL CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  requested_via text NOT NULL CHECK (requested_via IN ('member', 'sister_app')),
  request_id uuid,
  actor_rep_id uuid,
  actor_rooftop_id uuid,
  -- decision: what the gate answered. Only 'authorized' rows ever reach the provider.
  decision text NOT NULL,
  repurchase_confirmed boolean NOT NULL DEFAULT false,
  -- status: the provider outcome of an authorized claim. pending until settled.
  status text NOT NULL,
  http_status integer,
  latency_ms integer,
  provider_event_id bigint,
  at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz
);
ALTER TABLE public.instant_vin_claims
  ADD COLUMN IF NOT EXISTS legacy_pull_id bigint REFERENCES public.instant_vin_pulls(id) ON DELETE RESTRICT,
  -- provider: the edge recorded the outcome; timeout or reconcile: nobody did in time.
  ADD COLUMN IF NOT EXISTS settled_by text,
  -- The store the claim was for: NULL for a request that named no store of the tenant.
  ADD COLUMN IF NOT EXISTS store_id uuid REFERENCES public.dealer_stores(id) ON DELETE RESTRICT;
ALTER TABLE public.instant_vin_claims
  DROP CONSTRAINT IF EXISTS instant_vin_claims_decision_check,
  ADD CONSTRAINT instant_vin_claims_decision_check CHECK (decision IN ('authorized', 'in_flight', 'recently_decoded',
    'charge_uncertain', 'emergency_stop', 'not_authorized', 'product_disabled', 'tenant_not_authorized',
    'sister_app_not_enabled', 'rooftop_mismatch', 'daily_cap', 'monthly_cap', 'tenant_daily_cap', 'tenant_monthly_cap',
    'employee_daily_cap', 'approval_required', 'invalid_request',
    'store_required', 'store_not_in_tenant', 'store_not_enabled', 'store_daily_cap', 'store_monthly_cap')),
  DROP CONSTRAINT IF EXISTS instant_vin_claims_status_check,
  ADD CONSTRAINT instant_vin_claims_status_check CHECK (status IN ('pending', 'succeeded', 'rejected', 'error',
    'rate_limited', 'uncertain', 'not_sent', 'prevented')),
  DROP CONSTRAINT IF EXISTS instant_vin_claims_settled_by_check,
  ADD CONSTRAINT instant_vin_claims_settled_by_check CHECK (settled_by IS NULL OR settled_by IN ('provider', 'timeout', 'reconcile')),
  DROP CONSTRAINT IF EXISTS instant_vin_claims_status_matches_decision,
  ADD CONSTRAINT instant_vin_claims_status_matches_decision CHECK ((decision = 'authorized') = (status <> 'prevented')),
  -- Every purchase has its live-ledger row, so spend can be counted from that ledger alone.
  DROP CONSTRAINT IF EXISTS instant_vin_claims_authorized_has_pull,
  ADD CONSTRAINT instant_vin_claims_authorized_has_pull CHECK (decision <> 'authorized' OR legacy_pull_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS instant_vin_claims_at_idx ON public.instant_vin_claims (at);
CREATE INDEX IF NOT EXISTS instant_vin_claims_tenant_vin_at_idx ON public.instant_vin_claims (tenant_id, vin, at DESC);
CREATE INDEX IF NOT EXISTS instant_vin_claims_tenant_at_idx ON public.instant_vin_claims (tenant_id, at);
CREATE INDEX IF NOT EXISTS instant_vin_claims_not_sent_idx ON public.instant_vin_claims (at, tenant_id) WHERE status = 'not_sent';
CREATE INDEX IF NOT EXISTS instant_vin_claims_rep_day_idx ON public.instant_vin_claims (tenant_id, actor_rep_id, at) WHERE actor_rep_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS instant_vin_claims_provider_event_idx ON public.instant_vin_claims (provider_event_id) WHERE provider_event_id IS NOT NULL;
-- Per-store spend under the claim lock, and the overview's per-store columns.
CREATE INDEX IF NOT EXISTS instant_vin_claims_store_at_idx ON public.instant_vin_claims (store_id, at) WHERE store_id IS NOT NULL AND decision = 'authorized';
CREATE UNIQUE INDEX IF NOT EXISTS instant_vin_claims_request_id_key ON public.instant_vin_claims (request_id) WHERE request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS instant_vin_claims_legacy_pull_key ON public.instant_vin_claims (legacy_pull_id) WHERE legacy_pull_id IS NOT NULL;
-- Backstop for the lock: never two unsettled purchases of one VIN for one tenant.
CREATE UNIQUE INDEX IF NOT EXISTS instant_vin_claims_one_pending ON public.instant_vin_claims (tenant_id, vin) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS public.instant_vin_pull_approvals (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  vin text NOT NULL CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  granted_by text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  note text,
  consumed_at timestamptz,
  consumed_claim_id bigint REFERENCES public.instant_vin_claims(id) ON DELETE RESTRICT,
  revoked_at timestamptz,
  revoked_by text,
  CONSTRAINT instant_vin_pull_approvals_window CHECK (expires_at > granted_at),
  CONSTRAINT instant_vin_pull_approvals_consumed CHECK ((consumed_at IS NULL) = (consumed_claim_id IS NULL)),
  CONSTRAINT instant_vin_pull_approvals_one_end CHECK (consumed_at IS NULL OR revoked_at IS NULL)
);
-- At most one open approval per tenant and VIN.
CREATE UNIQUE INDEX IF NOT EXISTS instant_vin_pull_approvals_one_open
  ON public.instant_vin_pull_approvals (tenant_id, vin) WHERE consumed_at IS NULL AND revoked_at IS NULL;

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
ALTER TABLE public.instant_vin_authorization_audit
  ADD COLUMN IF NOT EXISTS db_role text,
  ADD COLUMN IF NOT EXISTS jwt_sub text;

ALTER TABLE public.instant_vin_tenant_authorization ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instant_vin_store_authorization ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instant_vin_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instant_vin_pull_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instant_vin_request_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instant_vin_authorization_audit ENABLE ROW LEVEL SECURITY;
-- Supabase default privileges hand every new table to anon, authenticated and
-- service_role with ALL; take them all back, then grant only what is used.
-- The SECURITY DEFINER functions own every write to the claim ledger.
REVOKE ALL ON public.instant_vin_tenant_authorization, public.instant_vin_store_authorization, public.instant_vin_claims,
  public.instant_vin_pull_approvals, public.instant_vin_request_metrics, public.instant_vin_authorization_audit FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.instant_vin_tenant_authorization, public.instant_vin_store_authorization TO service_role;
GRANT SELECT ON public.instant_vin_claims, public.instant_vin_pull_approvals, public.instant_vin_authorization_audit TO service_role;
-- The edge writes one latency row per request, directly.
GRANT SELECT, INSERT ON public.instant_vin_request_metrics TO service_role;
DO $$
DECLARE v_seq text;
BEGIN
  FOREACH v_seq IN ARRAY ARRAY[
    pg_get_serial_sequence('public.instant_vin_claims', 'id'),
    pg_get_serial_sequence('public.instant_vin_pull_approvals', 'id'),
    pg_get_serial_sequence('public.instant_vin_request_metrics', 'id'),
    pg_get_serial_sequence('public.instant_vin_authorization_audit', 'id')] LOOP
    EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC, anon, authenticated, service_role', v_seq);
  END LOOP;
  -- The sandbox role reads, never writes, as on the other evidence tables.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
    EXECUTE 'REVOKE ALL ON public.instant_vin_tenant_authorization, public.instant_vin_store_authorization, public.instant_vin_claims,
      public.instant_vin_pull_approvals, public.instant_vin_request_metrics, public.instant_vin_authorization_audit FROM sandbox_exec';
    EXECUTE 'GRANT SELECT ON public.instant_vin_tenant_authorization, public.instant_vin_store_authorization, public.instant_vin_claims,
      public.instant_vin_pull_approvals, public.instant_vin_request_metrics, public.instant_vin_authorization_audit TO sandbox_exec';
    FOREACH v_seq IN ARRAY ARRAY[
      pg_get_serial_sequence('public.instant_vin_claims', 'id'),
      pg_get_serial_sequence('public.instant_vin_pull_approvals', 'id'),
      pg_get_serial_sequence('public.instant_vin_request_metrics', 'id'),
      pg_get_serial_sequence('public.instant_vin_authorization_audit', 'id')] LOOP
      EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM sandbox_exec', v_seq);
    END LOOP;
  END IF;
END $$;

-- The one definition of spend, shared by the decision, the summaries and reconciliation.
CREATE OR REPLACE FUNCTION public.instant_vin_claim_is_spend(p_decision text, p_status text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT p_decision = 'authorized' AND p_status IN ('pending', 'succeeded', 'rejected', 'error', 'rate_limited', 'uncertain')
$$;

-- Spend in [p_from, p_to), for one tenant or (NULL) all, as the claim decision
-- needs it: every live-ledger row (a v1 pull, or the row an authorized claim
-- wrote at the same instant) less the claims the shared provider gate refused
-- before sending. It stops counting at p_cap, so the answer is min(spend,
-- p_cap) and the work under the claim lock follows the cap, not the volume.
CREATE OR REPLACE FUNCTION public.instant_vin_bounded_spend(p_tenant_id uuid, p_from timestamptz, p_to timestamptz, p_cap integer)
RETURNS integer LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE v_not_sent integer; v_rows integer;
BEGIN
  IF p_tenant_id IS NULL THEN
    SELECT count(*)::integer INTO v_not_sent FROM public.instant_vin_claims c
     WHERE c.status = 'not_sent' AND c.at >= p_from AND c.at < p_to;
    SELECT count(*)::integer INTO v_rows FROM (
      SELECT 1 FROM public.instant_vin_pulls p WHERE p.at >= p_from AND p.at < p_to LIMIT GREATEST(p_cap, 0) + v_not_sent) x;
  ELSE
    SELECT count(*)::integer INTO v_not_sent FROM public.instant_vin_claims c
     WHERE c.status = 'not_sent' AND c.at >= p_from AND c.at < p_to AND c.tenant_id = p_tenant_id;
    SELECT count(*)::integer INTO v_rows FROM (
      SELECT 1 FROM public.instant_vin_pulls p WHERE p.tenant_id = p_tenant_id AND p.at >= p_from AND p.at < p_to LIMIT GREATEST(p_cap, 0) + v_not_sent) x;
  END IF;
  RETURN GREATEST(v_rows - v_not_sent, 0);
END $$;

-- One store's spend in [p_from, p_to): its authorized claims that reached, or
-- may have reached, the provider. Stops counting at p_cap, like the above.
-- Live-ledger pulls name no store, so only claims count against a store cap.
CREATE OR REPLACE FUNCTION public.instant_vin_store_bounded_spend(p_store_id uuid, p_from timestamptz, p_to timestamptz, p_cap integer)
RETURNS integer LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT count(*)::integer FROM (
    SELECT 1 FROM public.instant_vin_claims c
     WHERE c.store_id = p_store_id AND c.decision = 'authorized' AND c.at >= p_from AND c.at < p_to
       AND public.instant_vin_claim_is_spend(c.decision, c.status)
     LIMIT GREATEST(p_cap, 0)) x
$$;

-- A store row names a store of its tenant; the claim checks the store again,
-- under the lock, in case the store moved or closed since.
CREATE OR REPLACE FUNCTION public.instant_vin_store_authorization_bind() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.dealer_stores ds WHERE ds.id = NEW.store_id AND ds.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'store_not_in_tenant' USING ERRCODE = '23514',
      DETAIL = format('store %s is not a store of tenant %s', NEW.store_id, NEW.tenant_id);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS instant_vin_store_authorization_bind ON public.instant_vin_store_authorization;
CREATE TRIGGER instant_vin_store_authorization_bind BEFORE INSERT OR UPDATE ON public.instant_vin_store_authorization
  FOR EACH ROW EXECUTE FUNCTION public.instant_vin_store_authorization_bind();

-- An emergency stop, however it is set, also switches pull authorization off:
-- v1 reads only enabled.
CREATE OR REPLACE FUNCTION public.instant_vin_authorization_stop_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.emergency_stop THEN
    NEW.enabled := false;
    IF TG_OP = 'INSERT' THEN
      NEW.emergency_at := COALESCE(NEW.emergency_at, now());
    ELSIF NOT OLD.emergency_stop THEN
      NEW.emergency_at := now();
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS instant_vin_authorization_stop_guard ON public.instant_vin_authorization;
CREATE TRIGGER instant_vin_authorization_stop_guard BEFORE INSERT OR UPDATE ON public.instant_vin_authorization
  FOR EACH ROW EXECUTE FUNCTION public.instant_vin_authorization_stop_guard();

CREATE OR REPLACE FUNCTION public.instant_vin_authorization_audit_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_old jsonb;
  v_by text := NEW.updated_by;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old := to_jsonb(OLD);
    -- updated_by names the writer only when this write set it.
    IF NEW.updated_by IS NOT DISTINCT FROM OLD.updated_by THEN v_by := NULL; END IF;
  END IF;
  INSERT INTO public.instant_vin_authorization_audit (table_name, row_key, changed_by, old_row, new_row, db_role, jwt_sub)
  VALUES (TG_TABLE_NAME, COALESCE((to_jsonb(NEW) ->> 'store_id'), (to_jsonb(NEW) ->> 'tenant_id'), (to_jsonb(NEW) ->> 'id')), v_by, v_old, to_jsonb(NEW),
          COALESCE(NULLIF(current_setting('role', true), 'none'), session_user::text),
          NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub');
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS instant_vin_authorization_audit ON public.instant_vin_authorization;
CREATE TRIGGER instant_vin_authorization_audit AFTER INSERT OR UPDATE ON public.instant_vin_authorization
  FOR EACH ROW EXECUTE FUNCTION public.instant_vin_authorization_audit_row();
DROP TRIGGER IF EXISTS instant_vin_tenant_authorization_audit ON public.instant_vin_tenant_authorization;
CREATE TRIGGER instant_vin_tenant_authorization_audit AFTER INSERT OR UPDATE ON public.instant_vin_tenant_authorization
  FOR EACH ROW EXECUTE FUNCTION public.instant_vin_authorization_audit_row();
DROP TRIGGER IF EXISTS instant_vin_store_authorization_audit ON public.instant_vin_store_authorization;
CREATE TRIGGER instant_vin_store_authorization_audit AFTER INSERT OR UPDATE ON public.instant_vin_store_authorization
  FOR EACH ROW EXECUTE FUNCTION public.instant_vin_authorization_audit_row();

-- The signature before stores. The function was never applied, so it is
-- replaced rather than overloaded: two signatures would make a PostgREST call
-- that names no store ambiguous.
DROP FUNCTION IF EXISTS public.instant_vin_claim_decode(uuid, text, text, uuid, uuid, uuid, boolean);

CREATE OR REPLACE FUNCTION public.instant_vin_claim_decode(
  p_tenant_id uuid, p_vin text, p_via text, p_request_id uuid,
  p_actor_rep_id uuid, p_actor_rooftop_id uuid, p_confirm_repurchase boolean,
  p_store_id uuid DEFAULT NULL
) RETURNS TABLE (decision text, claim_id bigint, reason text, retry_after_ms integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  a public.instant_vin_authorization%ROWTYPE;
  t public.instant_vin_tenant_authorization%ROWTYPE;
  sa public.instant_vin_store_authorization%ROWTYPE;
  v_store uuid;
  v_store_ids uuid[];
  v_store_problem text;
  v_reason text;
  v_vin text := upper(btrim(COALESCE(p_vin, '')));
  v_now timestamptz := now();
  -- UTC calendar windows. Each bound is a timestamptz, so the comparison does
  -- not depend on the session TimeZone.
  v_month timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_next_month timestamptz := (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC';
  v_day timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_next_day timestamptz := (date_trunc('day', now() AT TIME ZONE 'UTC') + interval '1 day') AT TIME ZONE 'UTC';
  v_prior public.instant_vin_claims%ROWTYPE;
  v_id bigint;
  v_pull bigint;
  v_approval bigint;
  v_decision text;
BEGIN
  IF p_tenant_id IS NULL OR v_vin !~ '^[A-HJ-NPR-Z0-9]{17}$' OR p_via IS NULL OR p_via NOT IN ('member', 'sister_app') THEN
    RETURN QUERY SELECT 'invalid_request'::text, NULL::bigint, 'invalid_request'::text, NULL::integer; RETURN;
  END IF;
  -- A snapshot taken before the lock is granted could miss a claim committed
  -- while this call waited, and let two callers spend the same slot.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RETURN QUERY SELECT 'invalid_request'::text, NULL::bigint, 'isolation_not_read_committed'::text, NULL::integer; RETURN;
  END IF;
  -- The same key as the live instant_vin_authorize_pull and the Super Admin
  -- writes: v1 pulls, claims, an emergency stop and a rooftop change queue as one.
  PERFORM pg_advisory_xact_lock(hashtext('instant_vin_authorize_pull'));

  -- Idempotent: the same request id always gets the answer it got the first time.
  IF p_request_id IS NOT NULL THEN
    SELECT * INTO v_prior FROM public.instant_vin_claims c WHERE c.request_id = p_request_id;
    IF FOUND THEN
      IF v_prior.tenant_id <> p_tenant_id OR v_prior.vin <> v_vin
         OR (p_store_id IS NOT NULL AND v_prior.store_id IS NOT NULL AND v_prior.store_id <> p_store_id) THEN
        RETURN QUERY SELECT 'invalid_request'::text, NULL::bigint, 'request_id_reused'::text, NULL::integer; RETURN;
      END IF;
      -- A settled purchase answers what it settled as, so a retry never loops on in_flight.
      SELECT * INTO a FROM public.instant_vin_authorization WHERE id = 1;
      RETURN QUERY SELECT
        CASE
          WHEN v_prior.decision <> 'authorized' THEN v_prior.decision
          WHEN v_prior.status = 'pending' AND v_prior.at >= v_now - make_interval(secs => COALESCE(a.pending_timeout_seconds, 30)) THEN 'in_flight'
          WHEN v_prior.status = 'succeeded' THEN 'recently_decoded'
          WHEN v_prior.status IN ('uncertain', 'pending') THEN 'charge_uncertain'
          ELSE 'duplicate_request'
        END,
        NULL::bigint, 'duplicate_request'::text,
        CASE WHEN v_prior.decision = 'authorized' AND v_prior.status = 'pending'
              AND v_prior.at >= v_now - make_interval(secs => COALESCE(a.pending_timeout_seconds, 30)) THEN 1500 END;
      RETURN;
    END IF;
  END IF;

  SELECT * INTO a FROM public.instant_vin_authorization WHERE id = 1;
  SELECT * INTO t FROM public.instant_vin_tenant_authorization WHERE tenant_id = p_tenant_id;
  IF t.tenant_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.tenants WHERE id = p_tenant_id) THEN
    RETURN QUERY SELECT 'tenant_not_authorized'::text, NULL::bigint, 'unknown_tenant'::text, NULL::integer; RETURN;
  END IF;

  -- The store, under the lock: one active store of this tenant, named or the
  -- only one, with an enabled row. A store changed by the Super Admin is
  -- serialized with this call by the same lock.
  IF p_store_id IS NOT NULL THEN
    SELECT ds.id INTO v_store FROM public.dealer_stores ds
     WHERE ds.id = p_store_id AND ds.tenant_id = p_tenant_id AND ds.status = 'active';
    IF v_store IS NULL THEN v_store_problem := 'store_not_in_tenant'; END IF;
  ELSE
    SELECT array_agg(x.id) INTO v_store_ids
      FROM (SELECT ds.id FROM public.dealer_stores ds WHERE ds.tenant_id = p_tenant_id AND ds.status = 'active' LIMIT 2) x;
    IF COALESCE(cardinality(v_store_ids), 0) > 1 THEN v_store_problem := 'store_required';
    ELSIF cardinality(v_store_ids) = 1 THEN v_store := v_store_ids[1];
    ELSE v_store_problem := 'store_not_enabled'; v_reason := 'no_active_store';
    END IF;
  END IF;
  IF v_store_problem IS NULL THEN
    SELECT * INTO sa FROM public.instant_vin_store_authorization x WHERE x.store_id = v_store;
    IF sa.store_id IS NULL OR NOT sa.enabled OR sa.tenant_id <> p_tenant_id THEN v_store_problem := 'store_not_enabled'; END IF;
  END IF;

  -- A pending claim nobody settled within the timeout is treated as a possible charge.
  UPDATE public.instant_vin_claims SET status = 'uncertain', settled_at = v_now, settled_by = 'timeout'
   WHERE tenant_id = p_tenant_id AND vin = v_vin AND status = 'pending'
     AND at < v_now - make_interval(secs => COALESCE(a.pending_timeout_seconds, 30));

  -- The newest purchase that holds a decode or may: a not_sent, rejected or
  -- failed attempt after it does not hide it.
  SELECT * INTO v_prior FROM public.instant_vin_claims c
   WHERE c.tenant_id = p_tenant_id AND c.vin = v_vin AND c.decision = 'authorized'
     AND c.status IN ('pending', 'succeeded', 'uncertain')
   ORDER BY c.id DESC LIMIT 1;

  IF a.id IS NULL THEN v_decision := 'not_authorized';
  ELSIF a.emergency_stop THEN v_decision := 'emergency_stop';
  ELSIF NOT a.enabled THEN v_decision := 'not_authorized';
  -- The product is what the caller is, never what it says it is.
  ELSIF (p_via = 'member' AND NOT a.product_autolabels) OR (p_via = 'sister_app' AND NOT a.product_autofilm) THEN v_decision := 'product_disabled';
  ELSIF t.tenant_id IS NULL OR NOT t.enabled THEN v_decision := 'tenant_not_authorized';
  ELSIF v_store_problem IS NOT NULL THEN v_decision := v_store_problem;
  ELSIF p_via = 'sister_app' AND NOT t.autofilm_enabled THEN v_decision := 'sister_app_not_enabled';
  ELSIF p_via = 'sister_app' AND NOT sa.autofilm_enabled THEN v_decision := 'sister_app_not_enabled'; v_reason := 'store_autofilm_off';
  ELSIF p_via = 'sister_app' AND t.autofilm_rooftop_id IS NOT NULL AND p_actor_rooftop_id IS DISTINCT FROM t.autofilm_rooftop_id THEN v_decision := 'rooftop_mismatch';
  ELSIF v_prior.id IS NOT NULL AND v_prior.status = 'pending' THEN v_decision := 'in_flight';
  ELSIF v_prior.id IS NOT NULL AND NOT COALESCE(p_confirm_repurchase, false)
        AND v_prior.at >= v_now - make_interval(secs => a.reuse_window_seconds) THEN
    v_decision := CASE WHEN v_prior.status = 'succeeded' THEN 'recently_decoded' ELSE 'charge_uncertain' END;
  END IF;

  IF v_decision IS NULL THEN
    -- Each cap is checked in turn and each count stops at its cap (see
    -- instant_vin_bounded_spend): v1 pulls and claims are counted once each.
    IF public.instant_vin_bounded_spend(NULL, v_day, v_next_day, a.daily_pull_cap) >= a.daily_pull_cap THEN v_decision := 'daily_cap';
    ELSIF public.instant_vin_bounded_spend(NULL, v_month, v_next_month, a.monthly_pull_cap) >= a.monthly_pull_cap THEN v_decision := 'monthly_cap';
    ELSIF public.instant_vin_bounded_spend(p_tenant_id, v_month, v_next_month, LEAST(t.monthly_cap, a.per_tenant_monthly_cap))
          >= LEAST(t.monthly_cap, a.per_tenant_monthly_cap) THEN v_decision := 'tenant_monthly_cap';
    ELSIF public.instant_vin_bounded_spend(p_tenant_id, v_day, v_next_day, t.daily_cap) >= t.daily_cap THEN v_decision := 'tenant_daily_cap';
    -- A store's own caps count that store's claims; 0 is no cap of its own.
    ELSIF sa.monthly_cap > 0 AND public.instant_vin_store_bounded_spend(v_store, v_month, v_next_month, sa.monthly_cap) >= sa.monthly_cap THEN
      v_decision := 'store_monthly_cap';
    ELSIF sa.daily_cap > 0 AND public.instant_vin_store_bounded_spend(v_store, v_day, v_next_day, sa.daily_cap) >= sa.daily_cap THEN
      v_decision := 'store_daily_cap';
    ELSIF p_actor_rep_id IS NOT NULL AND t.per_employee_daily_cap > 0
          AND (SELECT count(*) FROM (SELECT 1 FROM public.instant_vin_claims c
                WHERE c.tenant_id = p_tenant_id AND c.actor_rep_id = p_actor_rep_id AND c.at >= v_day AND c.at < v_next_day
                  AND public.instant_vin_claim_is_spend(c.decision, c.status)
                LIMIT t.per_employee_daily_cap) x) >= t.per_employee_daily_cap THEN v_decision := 'employee_daily_cap';
    ELSIF t.approval_mode = 'approval_required' THEN
      SELECT ap.id INTO v_approval FROM public.instant_vin_pull_approvals ap
       WHERE ap.tenant_id = p_tenant_id AND ap.vin = v_vin AND ap.consumed_at IS NULL AND ap.revoked_at IS NULL AND ap.expires_at > v_now
       ORDER BY ap.id DESC LIMIT 1;
      v_decision := CASE WHEN v_approval IS NULL THEN 'approval_required' ELSE 'authorized' END;
    ELSE v_decision := 'authorized';
    END IF;
  END IF;

  IF v_decision = 'authorized' THEN
    -- The live ledger row, so v1 sees this spend while both gates are in use.
    INSERT INTO public.instant_vin_pulls (tenant_id, vin, requested_via) VALUES (p_tenant_id, v_vin, p_via) RETURNING id INTO v_pull;
  END IF;
  INSERT INTO public.instant_vin_claims (tenant_id, vin, requested_via, request_id, actor_rep_id, actor_rooftop_id, decision,
                                         repurchase_confirmed, status, legacy_pull_id, store_id)
  VALUES (p_tenant_id, v_vin, p_via, p_request_id, p_actor_rep_id, p_actor_rooftop_id, v_decision, COALESCE(p_confirm_repurchase, false),
          CASE WHEN v_decision = 'authorized' THEN 'pending' ELSE 'prevented' END, v_pull, v_store)
  RETURNING id INTO v_id;
  IF v_approval IS NOT NULL AND v_decision = 'authorized' THEN
    UPDATE public.instant_vin_pull_approvals SET consumed_at = v_now, consumed_claim_id = v_id WHERE id = v_approval;
  END IF;
  RETURN QUERY SELECT v_decision, CASE WHEN v_decision = 'authorized' THEN v_id END,
    CASE WHEN v_decision IN ('store_not_enabled', 'sister_app_not_enabled') THEN COALESCE(v_reason, v_decision) ELSE v_decision END,
    CASE WHEN v_decision = 'in_flight' THEN 1500 END;
END $$;

CREATE OR REPLACE FUNCTION public.instant_vin_settle_claim(
  p_claim_id bigint, p_outcome text, p_http_status integer, p_latency_ms integer, p_provider_event_id bigint
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_rows integer;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('succeeded', 'rejected', 'error', 'rate_limited', 'uncertain', 'not_sent') THEN RETURN false; END IF;
  -- Settles once: a late settlement never overwrites an outcome the provider
  -- path recorded. It may replace the 'uncertain' a timeout or reconciliation
  -- wrote because nobody answered in time.
  UPDATE public.instant_vin_claims
     SET status = p_outcome,
         http_status = CASE WHEN p_http_status BETWEEN 100 AND 599 THEN p_http_status END,
         latency_ms = CASE WHEN p_latency_ms BETWEEN 0 AND 600000 THEN p_latency_ms END,
         provider_event_id = p_provider_event_id, settled_at = now(), settled_by = 'provider'
   WHERE id = p_claim_id AND decision = 'authorized'
     AND (status = 'pending' OR (status = 'uncertain' AND settled_by IN ('timeout', 'reconcile')));
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 1 AND p_outcome = 'not_sent' THEN
    -- An approval spent on a claim that never reached the provider is given
    -- back while it is still valid and no newer approval replaced it.
    UPDATE public.instant_vin_pull_approvals ap SET consumed_at = NULL, consumed_claim_id = NULL
     WHERE ap.consumed_claim_id = p_claim_id AND ap.revoked_at IS NULL AND ap.expires_at > now()
       AND NOT EXISTS (SELECT 1 FROM public.instant_vin_pull_approvals o
                        WHERE o.tenant_id = ap.tenant_id AND o.vin = ap.vin AND o.consumed_at IS NULL AND o.revoked_at IS NULL);
  END IF;
  RETURN v_rows = 1;
END $$;

CREATE OR REPLACE FUNCTION public.instant_vin_admin_summary(p_days integer DEFAULT 30) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH w AS (SELECT now() - make_interval(days => GREATEST(1, LEAST(COALESCE(p_days, 30), 366))) AS since,
                    date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS month_start),
  c AS (SELECT * FROM public.instant_vin_claims, w WHERE at >= w.since),
  m AS (SELECT * FROM public.instant_vin_request_metrics, w WHERE at >= w.since),
  spend AS (
    SELECT (SELECT count(*) FROM public.instant_vin_claims x, w
             WHERE x.at >= w.month_start AND public.instant_vin_claim_is_spend(x.decision, x.status)) AS claims,
           (SELECT count(*) FROM public.instant_vin_pulls p, w
             WHERE p.at >= w.month_start AND NOT EXISTS (SELECT 1 FROM public.instant_vin_claims lc WHERE lc.legacy_pull_id = p.id)) AS legacy)
  SELECT jsonb_build_object(
    'authorization', (SELECT to_jsonb(x) FROM public.instant_vin_authorization x WHERE id = 1),
    'tenants', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.tenant_id), '[]'::jsonb) FROM public.instant_vin_tenant_authorization x),
    'stores', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.tenant_id, x.store_id), '[]'::jsonb) FROM public.instant_vin_store_authorization x),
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
    -- Pulls only the live per-pull gate wrote; the rows claims wrote are in spend_this_month.claims.
    'legacy_pulls_this_month', (SELECT legacy FROM spend),
    'spend_this_month', (SELECT jsonb_build_object('claims', claims, 'legacy', legacy, 'total', claims + legacy) FROM spend)
  );
$$;

REVOKE ALL ON FUNCTION public.instant_vin_claim_decode(uuid, text, text, uuid, uuid, uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.instant_vin_settle_claim(bigint, text, integer, integer, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.instant_vin_admin_summary(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.instant_vin_authorization_audit_row() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.instant_vin_authorization_stop_guard() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.instant_vin_claim_is_spend(text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.instant_vin_bounded_spend(uuid, timestamptz, timestamptz, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.instant_vin_store_bounded_spend(uuid, timestamptz, timestamptz, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.instant_vin_store_authorization_bind() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.instant_vin_claim_decode(uuid, text, text, uuid, uuid, uuid, boolean, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.instant_vin_settle_claim(bigint, text, integer, integer, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.instant_vin_admin_summary(integer) TO service_role;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.instant_vin_claim_decode(uuid, text, text, uuid, uuid, uuid, boolean, uuid),
      public.instant_vin_settle_claim(bigint, text, integer, integer, bigint), public.instant_vin_admin_summary(integer),
      public.instant_vin_authorization_audit_row(), public.instant_vin_authorization_stop_guard(),
      public.instant_vin_claim_is_spend(text, text), public.instant_vin_bounded_spend(uuid, timestamptz, timestamptz, integer),
      public.instant_vin_store_bounded_spend(uuid, timestamptz, timestamptz, integer), public.instant_vin_store_authorization_bind() FROM sandbox_exec';
  END IF;
END $$;

COMMIT;
