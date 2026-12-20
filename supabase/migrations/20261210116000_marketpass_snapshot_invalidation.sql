-- MarketPASS prepared snapshots: transactional invalidation, the refresh queue,
-- the AutoFilm rooftop mapping and the single read a consumer makes.
--
-- Nothing here calls a provider, queues image generation or serves a browser.
-- Every table is closed to anon, authenticated, service_role and sandbox_exec;
-- service_role reaches them only through the functions granted at the end.
-- Both switches in mp_snapshot_controls are seeded PAUSED: with them paused no
-- work is claimed and no consumer read returns a row.
-- Replay-safe: every statement is guarded, so a second run changes nothing.
-- Apply only to a disposable database until release is approved.
BEGIN;

DO $$ BEGIN
  IF to_regprocedure('public.mp_custody_seq(uuid)') IS NULL
     OR to_regprocedure('public.mp_read_current_snapshot(uuid,uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'requires 20261210114000_marketpass_custody_binding';
  END IF;
END $$;

-- Emergency stop. One row, seeded paused.
CREATE TABLE IF NOT EXISTS public.mp_snapshot_controls (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  serving_paused boolean NOT NULL DEFAULT true,
  producing_paused boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO public.mp_snapshot_controls (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- One pending refresh per stay. seq moves on every new request, so a worker
-- that finishes an older request cannot clear a newer one.
CREATE TABLE IF NOT EXISTS public.mp_snapshot_outbox (
  stay_id uuid PRIMARY KEY REFERENCES public.mp_inventory_stays(id) ON DELETE CASCADE,
  seq bigint NOT NULL DEFAULT 1 CHECK (seq > 0),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 64),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  claim_token uuid,
  claimed_until timestamptz
);
CREATE INDEX IF NOT EXISTS mp_snapshot_outbox_due ON public.mp_snapshot_outbox (next_attempt_at, requested_at);

-- Which AutoLabels store an AutoFilm rooftop may read. A row is inert until
-- enabled; the tenant is never taken from the caller.
CREATE TABLE IF NOT EXISTS public.mp_autofilm_rooftop_stores (
  autofilm_rooftop_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  store_id uuid NOT NULL REFERENCES public.dealer_stores(id) ON DELETE RESTRICT,
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS mp_autofilm_rooftop_stores_store ON public.mp_autofilm_rooftop_stores (store_id);

CREATE OR REPLACE FUNCTION public.mp_rooftop_store_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.dealer_stores d WHERE d.id = NEW.store_id AND d.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'mp_autofilm_rooftop_stores: store does not belong to the tenant' USING ERRCODE = 'check_violation';
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_rooftop_store_guard ON public.mp_autofilm_rooftop_stores;
CREATE TRIGGER mp_rooftop_store_guard BEFORE INSERT OR UPDATE ON public.mp_autofilm_rooftop_stores
  FOR EACH ROW EXECUTE FUNCTION public.mp_rooftop_store_guard();

ALTER TABLE public.mp_snapshot_controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_snapshot_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_autofilm_rooftop_stores ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_snapshot_controls, public.mp_snapshot_outbox, public.mp_autofilm_rooftop_stores
  FROM PUBLIC, anon, authenticated, service_role;

-- ── Invalidation ───────────────────────────────────────────────────────────
-- Runs inside the transaction that changed the vehicle. With p_unpoint the
-- ready pointer is cleared and the revision moves on, so the old bytes stop
-- being served when that transaction commits and a worker still holding the
-- old revision can neither advance nor publish it. Without p_unpoint only a
-- refresh is queued (custody milestones: the read fence already refuses the
-- snapshot, and taking the state lock under the custody writer's instance
-- lock would invert the publisher's lock order).
CREATE OR REPLACE FUNCTION public.mp_invalidate_stays(p_stays uuid[], p_reason text, p_unpoint boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE n integer;
BEGIN
  IF p_stays IS NULL OR cardinality(p_stays) = 0 THEN RETURN 0; END IF;
  IF p_unpoint THEN
    UPDATE public.mp_snapshot_state q SET revision = q.revision + 1, ready_sha = NULL
     WHERE q.stay_id IN (SELECT x.stay_id FROM public.mp_snapshot_state x
                          WHERE x.stay_id = ANY (p_stays) ORDER BY x.stay_id FOR UPDATE);
  END IF;
  INSERT INTO public.mp_snapshot_outbox (stay_id, reason)
  SELECT s.id, left(coalesce(nullif(p_reason, ''), 'change'), 64)
    FROM public.mp_inventory_stays s WHERE s.id = ANY (p_stays) AND s.closed_at IS NULL ORDER BY s.id
  ON CONFLICT (stay_id) DO UPDATE SET seq = public.mp_snapshot_outbox.seq + 1, reason = EXCLUDED.reason,
    requested_at = clock_timestamp(), next_attempt_at = clock_timestamp(), attempts = 0;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.mp_on_store_inventory_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE quiet text[] := ARRAY['last_seen_at','updated_at','last_snapshot_id','missing_snapshots'];
BEGIN
  -- A feed pass that only re-observes the same row is not a change.
  IF (to_jsonb(NEW) - quiet) IS DISTINCT FROM (to_jsonb(OLD) - quiet) THEN
    PERFORM public.mp_invalidate_stays(
      ARRAY(SELECT s.id FROM public.mp_inventory_stays s WHERE s.inventory_id = NEW.id AND s.closed_at IS NULL),
      'inventory', true);
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.mp_on_vehicle_listing_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE quiet text[] := ARRAY['view_count','updated_at','last_viewed_at'];
  o jsonb := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  n jsonb := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
BEGIN
  -- A page view bumps view_count; that must not unpublish the page it served.
  IF (n - quiet) IS DISTINCT FROM (o - quiet) THEN
    PERFORM public.mp_invalidate_stays(
      ARRAY(SELECT s.id FROM public.mp_inventory_stays s
             WHERE s.closed_at IS NULL
               AND ((s.tenant_id::text = n->>'tenant_id' AND s.vin = upper(n->>'vin'))
                 OR (s.tenant_id::text = o->>'tenant_id' AND s.vin = upper(o->>'vin')))),
      'listing', true);
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.mp_on_dealer_store_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status OR NEW.subscription_status IS DISTINCT FROM OLD.subscription_status THEN
    PERFORM public.mp_invalidate_stays(
      ARRAY(SELECT s.id FROM public.mp_inventory_stays s WHERE s.store_id = NEW.id AND s.closed_at IS NULL),
      'store', true);
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.mp_on_dealer_profile_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF to_jsonb(NEW)->'settings' IS DISTINCT FROM to_jsonb(OLD)->'settings' THEN
    PERFORM public.mp_invalidate_stays(
      ARRAY(SELECT s.id FROM public.mp_inventory_stays s
             WHERE s.tenant_id::text = to_jsonb(NEW)->>'tenant_id' AND s.closed_at IS NULL),
      'dealer_settings', true);
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.mp_on_custody_milestone() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM public.mp_invalidate_stays(
    ARRAY(SELECT s.id FROM public.mp_inventory_stays s WHERE s.instance_id = NEW.instance_id AND s.closed_at IS NULL),
    'custody', false);
  RETURN NULL;
END $$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('store_inventory', 'mp_inv_store_inventory', 'AFTER UPDATE', 'mp_on_store_inventory_change'),
      ('vehicle_listings', 'mp_inv_vehicle_listings', 'AFTER INSERT OR UPDATE OR DELETE', 'mp_on_vehicle_listing_change'),
      ('dealer_stores', 'mp_inv_dealer_stores', 'AFTER UPDATE', 'mp_on_dealer_store_change'),
      ('dealer_profiles', 'mp_inv_dealer_profiles', 'AFTER UPDATE', 'mp_on_dealer_profile_change'),
      ('vehicle_custody_milestones', 'mp_inv_custody_milestones', 'AFTER INSERT', 'mp_on_custody_milestone')
    ) AS t(tbl, trg, ev, fn) LOOP
    IF to_regclass('public.' || r.tbl) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', r.trg, r.tbl);
      EXECUTE format('CREATE TRIGGER %I %s ON public.%I FOR EACH ROW EXECUTE FUNCTION public.%I()', r.trg, r.ev, r.tbl, r.fn);
    END IF;
  END LOOP;
END $$;

-- ── Worker queue ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mp_set_snapshot_controls(p_serving_paused boolean, p_producing_paused boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_serving_paused IS NULL OR p_producing_paused IS NULL THEN RETURN false; END IF;
  UPDATE public.mp_snapshot_controls SET serving_paused = p_serving_paused, producing_paused = p_producing_paused,
    updated_at = clock_timestamp() WHERE id;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.mp_set_rooftop_store(p_rooftop uuid, p_tenant uuid, p_store uuid, p_enabled boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE other uuid;
BEGIN
  IF p_rooftop IS NULL OR p_tenant IS NULL OR p_store IS NULL OR p_enabled IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dealer_stores d WHERE d.id = p_store AND d.tenant_id = p_tenant) THEN RETURN false; END IF;
  -- Where the ownership handoff already ties this rooftop to a tenant, the
  -- mapping may not name another one.
  IF to_regclass('public.autofilm_ownership_connections') IS NOT NULL THEN
    EXECUTE 'SELECT tenant_id FROM public.autofilm_ownership_connections WHERE autofilm_rooftop_id = $1' INTO other USING p_rooftop;
    IF other IS NOT NULL AND other <> p_tenant THEN RETURN false; END IF;
  END IF;
  INSERT INTO public.mp_autofilm_rooftop_stores (autofilm_rooftop_id, tenant_id, store_id, enabled)
  VALUES (p_rooftop, p_tenant, p_store, p_enabled)
  ON CONFLICT (autofilm_rooftop_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, store_id = EXCLUDED.store_id, enabled = EXCLUDED.enabled;
  RETURN true;
END $$;

-- Opens a stay for each in-stock vehicle of every enabled rooftop's store that
-- has none, and queues its first snapshot. Idempotent.
CREATE OR REPLACE FUNCTION public.mp_sync_open_stays(p_limit integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE r record; opened uuid; n integer := 0;
BEGIN
  IF (SELECT c.producing_paused FROM public.mp_snapshot_controls c WHERE c.id) IS NOT FALSE THEN RETURN 0; END IF;
  FOR r IN
    SELECT DISTINCT d.tenant_id, i.store_id, i.id AS inventory_id, vi.id AS instance_id
      FROM public.mp_autofilm_rooftop_stores m
      JOIN public.dealer_stores d ON d.id = m.store_id AND d.tenant_id = m.tenant_id
      JOIN public.store_inventory i ON i.store_id = d.id AND i.group_id = d.group_id
      JOIN public.vehicle_instances vi ON vi.tenant_id = d.tenant_id AND vi.vin = i.vin
     WHERE m.enabled AND d.status = 'active' AND d.subscription_status = 'subscribed' AND i.presence = 'present'
       AND vi.status = 'active' AND vi.custody_state = 'in_stock'
       AND (vi.store_id IS NULL OR vi.store_id::text = i.store_id::text)
       AND NOT EXISTS (SELECT 1 FROM public.mp_inventory_stays s
                        WHERE s.inventory_id = i.id AND s.instance_id = vi.id AND s.closed_at IS NULL)
     ORDER BY i.id LIMIT greatest(1, least(coalesce(p_limit, 50), 500))
  LOOP
    opened := public.mp_open_stay(r.tenant_id, r.store_id, r.inventory_id, r.instance_id,
      r.instance_id::text || ':' || (SELECT count(*) FROM public.mp_inventory_stays s WHERE s.inventory_id = r.inventory_id)::text);
    IF opened IS NOT NULL THEN
      PERFORM public.mp_invalidate_stays(ARRAY[opened], 'opened', false);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- Queues a renewal for every served snapshot about to lapse. The bytes stay
-- served while the worker renews them.
CREATE OR REPLACE FUNCTION public.mp_enqueue_expiring(p_within_seconds integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE n integer;
BEGIN
  INSERT INTO public.mp_snapshot_outbox (stay_id, reason)
  SELECT r.stay_id, 'renew' FROM public.mp_servable_snapshots() r
   WHERE r.expires_at <= clock_timestamp() + make_interval(secs => greatest(1, least(coalesce(p_within_seconds, 300), 900)))
   ORDER BY r.stay_id
  ON CONFLICT (stay_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.mp_claim_snapshot_work(p_limit integer, p_lease_seconds integer)
RETURNS TABLE (stay_id uuid, tenant_id uuid, store_id uuid, vin text, instance_id uuid, seq bigint, claim_token uuid,
  reason text, revision bigint, source_revision text, publication_revision text, media_revision text,
  snapshot_custody_seq bigint, ready boolean, custody_seq bigint,
  inv_condition text, inv_year integer, inv_make text, inv_model text, inv_trim text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF (SELECT c.producing_paused FROM public.mp_snapshot_controls c WHERE c.id) IS NOT FALSE THEN RETURN; END IF;
  RETURN QUERY
  WITH due AS (
    SELECT o.stay_id FROM public.mp_snapshot_outbox o
     WHERE o.next_attempt_at <= clock_timestamp() AND (o.claimed_until IS NULL OR o.claimed_until <= clock_timestamp())
     ORDER BY o.requested_at, o.stay_id
     LIMIT greatest(1, least(coalesce(p_limit, 10), 100)) FOR UPDATE SKIP LOCKED
  ), taken AS (
    UPDATE public.mp_snapshot_outbox o SET claim_token = gen_random_uuid(), attempts = o.attempts + 1,
      claimed_until = clock_timestamp() + make_interval(secs => greatest(5, least(coalesce(p_lease_seconds, 60), 600)))
     WHERE o.stay_id IN (SELECT d.stay_id FROM due d)
    RETURNING o.stay_id, o.seq, o.claim_token, o.reason
  )
  SELECT s.id, s.tenant_id, s.store_id, s.vin, s.instance_id, t.seq, t.claim_token, t.reason,
         coalesce(q.revision, 0), q.source_revision, q.publication_revision, q.media_revision,
         q.custody_seq, q.ready_sha IS NOT NULL, public.mp_custody_seq(s.instance_id),
         i.condition, i.year, i.make, i.model, i.trim
    FROM taken t JOIN public.mp_inventory_stays s ON s.id = t.stay_id
    JOIN public.store_inventory i ON i.id = s.inventory_id
    LEFT JOIN public.mp_snapshot_state q ON q.stay_id = s.id;
END $$;

-- 'done' clears the request, 'requeued' means a newer request arrived while
-- this one ran, 'retry' backs off, 'unknown' means the claim was not ours.
CREATE OR REPLACE FUNCTION public.mp_complete_snapshot_work(p_stay uuid, p_token uuid, p_seq bigint, p_done boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE o public.mp_snapshot_outbox%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.mp_snapshot_outbox x WHERE x.stay_id = p_stay AND x.claim_token = p_token FOR UPDATE;
  IF NOT FOUND THEN RETURN 'unknown'; END IF;
  IF p_done IS TRUE AND o.seq = p_seq THEN
    DELETE FROM public.mp_snapshot_outbox x WHERE x.stay_id = p_stay;
    RETURN 'done';
  END IF;
  IF p_done IS TRUE THEN
    UPDATE public.mp_snapshot_outbox x SET claim_token = NULL, claimed_until = NULL, next_attempt_at = clock_timestamp()
     WHERE x.stay_id = p_stay;
    RETURN 'requeued';
  END IF;
  UPDATE public.mp_snapshot_outbox x SET claim_token = NULL, claimed_until = NULL,
    next_attempt_at = clock_timestamp() + make_interval(secs => least(3600, 15 * power(2, least(o.attempts, 8))::integer))
   WHERE x.stay_id = p_stay;
  RETURN 'retry';
END $$;

-- ── The consumer read ──────────────────────────────────────────────────────
-- An AutoFilm rooftop and a VIN in; the current prepared snapshot of the one
-- store that rooftop is mapped to, or nothing. Tenant and store come from the
-- mapping, never from the caller. Never queues work.
CREATE OR REPLACE FUNCTION public.mp_read_rooftop_snapshot(p_rooftop uuid, p_vin text)
RETURNS TABLE (tenant_id uuid, store_id uuid, stay_id uuid, instance_id uuid, revision bigint, sha text, body jsonb,
  expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.tenant_id, m.store_id, r.stay_id, r.instance_id, r.revision, r.sha, r.body, r.expires_at
    FROM public.mp_autofilm_rooftop_stores m
    JOIN public.mp_snapshot_controls c ON c.id AND NOT c.serving_paused
    CROSS JOIN LATERAL public.mp_read_current_snapshot(m.tenant_id, m.store_id, p_vin) r
   WHERE m.autofilm_rooftop_id = p_rooftop AND m.enabled
$$;

REVOKE ALL ON FUNCTION public.mp_rooftop_store_guard(), public.mp_invalidate_stays(uuid[], text, boolean),
  public.mp_on_store_inventory_change(), public.mp_on_vehicle_listing_change(), public.mp_on_dealer_store_change(),
  public.mp_on_dealer_profile_change(), public.mp_on_custody_milestone(),
  public.mp_set_snapshot_controls(boolean, boolean), public.mp_set_rooftop_store(uuid, uuid, uuid, boolean),
  public.mp_sync_open_stays(integer), public.mp_enqueue_expiring(integer),
  public.mp_claim_snapshot_work(integer, integer), public.mp_complete_snapshot_work(uuid, uuid, bigint, boolean),
  public.mp_read_rooftop_snapshot(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mp_set_snapshot_controls(boolean, boolean),
  public.mp_set_rooftop_store(uuid, uuid, uuid, boolean), public.mp_sync_open_stays(integer),
  public.mp_enqueue_expiring(integer), public.mp_claim_snapshot_work(integer, integer),
  public.mp_complete_snapshot_work(uuid, uuid, bigint, boolean), public.mp_read_rooftop_snapshot(uuid, text)
  TO service_role;

DO $$
DECLARE t text; f text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
    FOREACH t IN ARRAY ARRAY['mp_snapshot_controls','mp_snapshot_outbox','mp_autofilm_rooftop_stores'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM sandbox_exec', t);
    END LOOP;
    FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p
              WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'mp\_%' LOOP
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM sandbox_exec', f);
    END LOOP;
  END IF;
END $$;

COMMIT;
NOTIFY pgrst, 'reload schema';
