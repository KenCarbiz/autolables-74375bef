-- MarketPASS snapshot stays bound to the vehicle history foundation.
-- Development only: apply to a disposable database until Ken approves release.
--
-- A MarketPASS stay is a presentation episode, not a second custody history.
-- Custody truth stays in vehicle_instances / vehicle_custody_milestones, which
-- this migration reads but never writes (apart from one read index). Each stay
-- names the active custody instance it serves, and every snapshot revision
-- records the custody milestone sequence it was prepared against. Any later
-- milestone (sale, void, delivery, transfer) makes the snapshot unreadable
-- until the producer prepares a new revision; that fence is checked on every
-- read, so it holds without triggers on foundation tables.
--
-- Re-runnable: every object is guarded or replaced.
BEGIN;

DO $$ BEGIN
  IF to_regclass('public.vehicle_instances') IS NULL
     OR to_regclass('public.vehicle_custody_milestones') IS NULL
     OR to_regclass('public.mp_inventory_stays') IS NULL
     OR to_regclass('public.mp_snapshot_state') IS NULL THEN
    RAISE EXCEPTION 'requires the vehicle history foundation and 20261210110000_marketpass_snapshot_repository';
  END IF;
END $$;

-- Tables are empty until release, so NOT NULL columns can be added directly.
ALTER TABLE public.mp_inventory_stays
  ADD COLUMN IF NOT EXISTS instance_id uuid NOT NULL REFERENCES public.vehicle_instances(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS mp_one_open_stay_per_instance
  ON public.mp_inventory_stays (instance_id) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS mp_open_stay_lookup
  ON public.mp_inventory_stays (tenant_id, store_id, vin) WHERE closed_at IS NULL;

ALTER TABLE public.mp_snapshot_state
  ADD COLUMN IF NOT EXISTS custody_seq bigint NOT NULL CHECK (custody_seq >= 0);

-- The read fence probes "any milestone newer than seq N for this instance".
CREATE INDEX IF NOT EXISTS mp_custody_milestones_instance_seq
  ON public.vehicle_custody_milestones (instance_id, seq);

-- The unbound opener would leave instance_id NULL; it is replaced, not kept.
DROP FUNCTION IF EXISTS public.mp_open_stay(uuid, uuid, uuid, text);

CREATE OR REPLACE FUNCTION public.mp_custody_seq(p_instance uuid)
RETURNS bigint LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT COALESCE(max(m.seq), 0) FROM public.vehicle_custody_milestones m WHERE m.instance_id = p_instance
$$;

CREATE OR REPLACE FUNCTION public.mp_open_stay(p_tenant uuid, p_store uuid, p_inventory uuid, p_instance uuid, p_episode text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  inv public.store_inventory%ROWTYPE;
  vi public.vehicle_instances%ROWTYPE;
  prev public.mp_inventory_stays%ROWTYPE;
  result_id uuid;
BEGIN
  IF p_tenant IS NULL OR p_store IS NULL OR p_inventory IS NULL OR p_instance IS NULL
     OR p_episode IS NULL OR length(p_episode) NOT BETWEEN 1 AND 128 THEN RETURN NULL; END IF;
  -- Lock order everywhere: store_inventory, then stays, then vehicle_instances.
  SELECT i.* INTO inv FROM public.store_inventory i JOIN public.dealer_stores d ON d.id = i.store_id
   WHERE i.id = p_inventory AND i.store_id = p_store AND i.group_id = d.group_id AND d.tenant_id = p_tenant
     AND d.status = 'active' AND i.presence = 'present'
   FOR UPDATE OF i;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO prev FROM public.mp_inventory_stays WHERE inventory_id = p_inventory AND episode_key = p_episode;
  IF FOUND THEN
    IF prev.closed_at IS NULL AND prev.tenant_id = p_tenant AND prev.store_id = p_store
       AND prev.vin = inv.vin AND prev.instance_id = p_instance THEN RETURN prev.id; END IF;
    RETURN NULL;
  END IF;
  -- Custody must say this exact car is in stock with this tenant. A store on
  -- the instance, when recorded, must be this store.
  SELECT * INTO vi FROM public.vehicle_instances
   WHERE id = p_instance AND tenant_id = p_tenant AND vin = inv.vin
     AND status = 'active' AND custody_state = 'in_stock'
     AND (store_id IS NULL OR store_id::text = p_store::text)
   FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- An older open stay for this car or this row ends here, in the same
  -- transaction, when custody or inventory has already moved on: the row was
  -- transferred or retired (sister-store move), or the custody instance it
  -- served is no longer active (delivered, transferred out, then re-acquired
  -- as a new instance). An open stay whose row is still live and whose
  -- instance is still active is ambiguous and is never overridden.
  IF EXISTS (SELECT 1 FROM public.mp_inventory_stays x
               JOIN public.store_inventory oi ON oi.id = x.inventory_id
               JOIN public.vehicle_instances ov ON ov.id = x.instance_id
              WHERE x.closed_at IS NULL AND (x.instance_id = p_instance OR x.inventory_id = p_inventory)
                AND oi.presence NOT IN ('retired', 'transferred') AND ov.status = 'active') THEN
    RETURN NULL;
  END IF;
  UPDATE public.mp_snapshot_state q SET ready_sha = NULL
    FROM public.mp_inventory_stays x
   WHERE q.stay_id = x.id AND x.closed_at IS NULL AND (x.instance_id = p_instance OR x.inventory_id = p_inventory);
  UPDATE public.mp_inventory_stays SET closed_at = clock_timestamp()
   WHERE closed_at IS NULL AND (instance_id = p_instance OR inventory_id = p_inventory);
  INSERT INTO public.mp_inventory_stays (inventory_id, tenant_id, store_id, vin, episode_key, instance_id)
  VALUES (p_inventory, p_tenant, p_store, inv.vin, p_episode, p_instance)
  RETURNING id INTO result_id;
  RETURN result_id;
END $$;

CREATE OR REPLACE FUNCTION public.mp_advance_snapshot(p_tenant uuid, p_store uuid, p_stay uuid, p_revision bigint,
  p_source text, p_publication text, p_media text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE s public.mp_inventory_stays%ROWTYPE; v_seq bigint; affected integer;
BEGIN
  IF p_revision IS NULL OR p_revision < 1 OR p_source IS NULL OR length(p_source) NOT BETWEEN 1 AND 256
     OR p_publication IS NULL OR length(p_publication) NOT BETWEEN 1 AND 256
     OR p_media IS NULL OR length(p_media) NOT BETWEEN 1 AND 256 THEN RETURN false; END IF;
  SELECT * INTO s FROM public.mp_inventory_stays WHERE id = p_stay AND tenant_id = p_tenant AND store_id = p_store FOR UPDATE;
  IF NOT FOUND OR s.closed_at IS NOT NULL THEN RETURN false; END IF;
  PERFORM 1 FROM public.vehicle_instances WHERE id = s.instance_id AND status = 'active' FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  v_seq := public.mp_custody_seq(s.instance_id);
  INSERT INTO public.mp_snapshot_state (stay_id, tenant_id, store_id, vin, revision, source_revision,
    publication_revision, media_revision, custody_seq)
  VALUES (s.id, s.tenant_id, s.store_id, s.vin, p_revision, p_source, p_publication, p_media, v_seq)
  ON CONFLICT (stay_id) DO UPDATE SET revision = EXCLUDED.revision, source_revision = EXCLUDED.source_revision,
    publication_revision = EXCLUDED.publication_revision, media_revision = EXCLUDED.media_revision,
    custody_seq = EXCLUDED.custody_seq, ready_sha = NULL
  WHERE public.mp_snapshot_state.revision < EXCLUDED.revision;
  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected = 1;
END $$;

CREATE OR REPLACE FUNCTION public.mp_publish_snapshot(
  p_tenant uuid, p_store uuid, p_stay uuid, p_revision bigint,
  p_source text, p_publication text, p_media text, p_body jsonb, p_expires timestamptz
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s public.mp_inventory_stays%ROWTYPE;
  q public.mp_snapshot_state%ROWTYPE;
  h text;
  ts timestamptz;
BEGIN
  IF p_tenant IS NULL OR p_store IS NULL OR p_stay IS NULL OR p_revision IS NULL
     OR p_source IS NULL OR p_publication IS NULL OR p_media IS NULL OR p_body IS NULL
     OR p_expires IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR octet_length(p_body::text) > 262144
     OR p_body->>'contractVersion' IS DISTINCT FROM 'marketpass-shared-1.0.1' THEN RETURN NULL; END IF;
  -- Generated artwork is closed here until the media governance fence can vouch
  -- for the exact delivery version at read time: a body may only say "no hero".
  -- A revoked image therefore cannot be inside any prepared snapshot.
  IF NOT (p_body ? 'media') OR p_body #> '{media,hero}' IS DISTINCT FROM 'null'::jsonb THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.store_inventory i
    JOIN public.mp_inventory_stays x ON x.inventory_id = i.id AND x.store_id = i.store_id AND x.vin = i.vin
    JOIN public.dealer_stores d ON d.id = i.store_id AND d.group_id = i.group_id AND d.tenant_id = x.tenant_id
   WHERE x.id = p_stay AND x.tenant_id = p_tenant AND x.store_id = p_store AND x.closed_at IS NULL
     AND i.presence = 'present' AND d.status = 'active' AND d.subscription_status = 'subscribed'
   FOR UPDATE OF i;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO s FROM public.mp_inventory_stays WHERE id = p_stay AND tenant_id = p_tenant AND store_id = p_store FOR UPDATE;
  -- The body names the exact scope it was built for (marketpass-shared-1.0.1
  -- scope block); a body prepared for another stay, store or custody instance
  -- is refused even when the VIN matches.
  IF NOT FOUND OR s.closed_at IS NOT NULL OR p_body #>> '{vehicle,vin}' IS DISTINCT FROM s.vin
     OR p_body #>> '{scope,vin}' IS DISTINCT FROM s.vin
     OR p_body #>> '{scope,tenantId}' IS DISTINCT FROM s.tenant_id::text
     OR p_body #>> '{scope,storeId}' IS DISTINCT FROM s.store_id::text
     OR p_body #>> '{scope,instanceId}' IS DISTINCT FROM s.instance_id::text THEN RETURN NULL; END IF;
  SELECT * INTO q FROM public.mp_snapshot_state WHERE stay_id = s.id FOR UPDATE;
  IF NOT FOUND OR q.revision <> p_revision OR q.source_revision <> p_source OR q.publication_revision <> p_publication
     OR q.media_revision <> p_media THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.vehicle_instances vi
   WHERE vi.id = s.instance_id AND vi.tenant_id = s.tenant_id AND vi.vin = s.vin
     AND vi.status = 'active' AND vi.custody_state = 'in_stock'
   FOR SHARE;
  IF NOT FOUND OR public.mp_custody_seq(s.instance_id) <> q.custody_seq THEN RETURN NULL; END IF;
  ts := clock_timestamp();
  IF p_expires <= ts OR p_expires > ts + interval '15 minutes' THEN RETURN NULL; END IF;
  h := encode(sha256(convert_to(p_body::text, 'UTF8')), 'hex');
  IF q.ready_sha IS NOT NULL THEN
    IF q.ready_sha <> h THEN RETURN NULL; END IF;
    -- Same revision, same bytes: a renewal. Only the freshness window moves;
    -- without this a ready snapshot could never be refreshed without a new
    -- revision and every read would fall back once the window lapsed.
    UPDATE public.mp_snapshot_content c SET expires_at = greatest(c.expires_at, p_expires)
     WHERE c.stay_id = s.id AND c.revision = p_revision AND c.sha = h AND c.body = p_body;
    IF NOT FOUND THEN RETURN NULL; END IF;
    RETURN h;
  END IF;
  INSERT INTO public.mp_snapshot_content (stay_id, revision, sha, contract_version, body, expires_at)
  VALUES (s.id, p_revision, h, 'marketpass-shared-1.0.1', p_body, p_expires);
  UPDATE public.mp_snapshot_state SET ready_sha = h WHERE stay_id = s.id;
  RETURN h;
END $$;

-- One shared gate for both reads, so the two can never drift apart.
-- Deliberately no SET clause: a SQL function with one cannot be inlined, and
-- then every read builds every servable snapshot before filtering to one
-- (measured: 24 ms against 1.6 ms at 5,000 vehicles). It is SECURITY INVOKER,
-- fully schema-qualified, executable by no role and only ever called from the
-- definer functions below, which pin search_path themselves.
CREATE OR REPLACE FUNCTION public.mp_servable_snapshots()
RETURNS TABLE (stay_id uuid, instance_id uuid, tenant_id uuid, store_id uuid, vin text, revision bigint,
  source_revision text, publication_revision text, media_revision text, sha text, body jsonb, expires_at timestamptz)
LANGUAGE sql STABLE AS $$
  SELECT s.id, s.instance_id, s.tenant_id, s.store_id, s.vin, q.revision, q.source_revision, q.publication_revision,
         q.media_revision, c.sha, c.body, c.expires_at
    FROM public.mp_inventory_stays s
    JOIN public.store_inventory i ON i.id = s.inventory_id AND i.store_id = s.store_id AND i.vin = s.vin
    JOIN public.dealer_stores d ON d.id = i.store_id AND d.group_id = i.group_id AND d.tenant_id = s.tenant_id
    JOIN public.vehicle_instances vi ON vi.id = s.instance_id AND vi.tenant_id = s.tenant_id AND vi.vin = s.vin
    JOIN public.mp_snapshot_state q ON q.stay_id = s.id
    JOIN public.mp_snapshot_content c ON c.stay_id = q.stay_id AND c.revision = q.revision AND c.sha = q.ready_sha
   WHERE s.closed_at IS NULL
     AND i.presence = 'present' AND d.status = 'active' AND d.subscription_status = 'subscribed'
     AND vi.status = 'active' AND vi.custody_state = 'in_stock'
     AND NOT EXISTS (SELECT 1 FROM public.vehicle_custody_milestones m
                      WHERE m.instance_id = s.instance_id AND m.seq > q.custody_seq)
     AND c.expires_at > statement_timestamp()
$$;

DROP FUNCTION IF EXISTS public.mp_read_snapshot(uuid, uuid, uuid, bigint, text, text, text);
CREATE FUNCTION public.mp_read_snapshot(
  p_tenant uuid, p_store uuid, p_stay uuid, p_revision bigint, p_source text, p_publication text, p_media text
) RETURNS TABLE (body jsonb, sha text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT r.body, r.sha, r.expires_at FROM public.mp_servable_snapshots() r
   WHERE r.stay_id = p_stay AND r.tenant_id = p_tenant AND r.store_id = p_store AND r.revision = p_revision
     AND r.source_revision = p_source AND r.publication_revision = p_publication AND r.media_revision = p_media
$$;

-- The retrieval path consumers use: scope in, current ready snapshot out, or
-- nothing. Never queues work, never calls a provider.
CREATE OR REPLACE FUNCTION public.mp_read_current_snapshot(p_tenant uuid, p_store uuid, p_vin text)
RETURNS TABLE (stay_id uuid, instance_id uuid, revision bigint, source_revision text, publication_revision text,
  media_revision text, sha text, body jsonb, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT r.stay_id, r.instance_id, r.revision, r.source_revision, r.publication_revision, r.media_revision,
         r.sha, r.body, r.expires_at
    FROM public.mp_servable_snapshots() r
   WHERE r.tenant_id = p_tenant AND r.store_id = p_store AND r.vin = upper(btrim(p_vin))
$$;

REVOKE ALL ON FUNCTION public.mp_custody_seq(uuid), public.mp_servable_snapshots(),
  public.mp_open_stay(uuid, uuid, uuid, uuid, text),
  public.mp_advance_snapshot(uuid, uuid, uuid, bigint, text, text, text),
  public.mp_publish_snapshot(uuid, uuid, uuid, bigint, text, text, text, jsonb, timestamptz),
  public.mp_read_snapshot(uuid, uuid, uuid, bigint, text, text, text),
  public.mp_read_current_snapshot(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mp_open_stay(uuid, uuid, uuid, uuid, text),
  public.mp_advance_snapshot(uuid, uuid, uuid, bigint, text, text, text),
  public.mp_publish_snapshot(uuid, uuid, uuid, bigint, text, text, text, jsonb, timestamptz),
  public.mp_read_snapshot(uuid, uuid, uuid, bigint, text, text, text),
  public.mp_read_current_snapshot(uuid, uuid, text)
  TO service_role;

-- The stored contract moves to marketpass-shared-1.0.1 (adds the public
-- assessment and reconciles the page's condition label with the vehicle).
ALTER TABLE public.mp_snapshot_content DROP CONSTRAINT IF EXISTS mp_snapshot_content_contract_version_check;
ALTER TABLE public.mp_snapshot_content ADD CONSTRAINT mp_snapshot_content_contract_version_check
  CHECK (contract_version IN ('marketpass-shared-1.0.0', 'marketpass-shared-1.0.1'));

-- A stay's tenant, store, inventory row and custody instance must describe one
-- vehicle at one rooftop whoever writes the row: the RPC checks it, and this
-- holds the same line for any other writer (owner or BYPASSRLS role).
CREATE OR REPLACE FUNCTION public.mp_stay_scope_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.store_inventory i
      JOIN public.dealer_stores d ON d.id = i.store_id AND d.group_id = i.group_id
      JOIN public.vehicle_instances vi ON vi.id = NEW.instance_id
     WHERE i.id = NEW.inventory_id AND i.store_id = NEW.store_id AND i.vin = NEW.vin
       AND d.tenant_id = NEW.tenant_id AND vi.tenant_id = NEW.tenant_id AND vi.vin = NEW.vin) THEN
    RAISE EXCEPTION 'mp_inventory_stays: tenant, store, inventory row and custody instance do not agree'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_stay_scope_guard ON public.mp_inventory_stays;
CREATE TRIGGER mp_stay_scope_guard BEFORE INSERT OR UPDATE OF tenant_id, store_id, inventory_id, instance_id, vin
  ON public.mp_inventory_stays FOR EACH ROW EXECUTE FUNCTION public.mp_stay_scope_guard();
REVOKE ALL ON FUNCTION public.mp_stay_scope_guard() FROM PUBLIC, anon, authenticated, service_role;

-- Hosted Lovable Cloud gives sandbox_exec (BYPASSRLS) default SELECT+INSERT on
-- new public tables; RLS does not stop it. None of the MarketPASS tables or
-- functions are its to write or run.
DO $$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
    FOREACH t IN ARRAY ARRAY['mp_inventory_stays','mp_snapshot_state','mp_snapshot_content','mp_media_objects',
                             'mp_vehicle_masters','mp_background_masters','mp_media_renditions'] LOOP
      IF to_regclass('public.' || t) IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON public.%I FROM sandbox_exec', t);
      END IF;
    END LOOP;
    REVOKE EXECUTE ON FUNCTION public.mp_open_stay(uuid, uuid, uuid, uuid, text),
      public.mp_close_stay(uuid, uuid, uuid),
      public.mp_advance_snapshot(uuid, uuid, uuid, bigint, text, text, text),
      public.mp_publish_snapshot(uuid, uuid, uuid, bigint, text, text, text, jsonb, timestamptz),
      public.mp_read_snapshot(uuid, uuid, uuid, bigint, text, text, text),
      public.mp_read_current_snapshot(uuid, uuid, text) FROM sandbox_exec;
  END IF;
END $$;

COMMIT;
NOTIFY pgrst, 'reload schema';
