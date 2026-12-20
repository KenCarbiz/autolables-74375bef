-- AutoFilm Sales Desk -> AutoLabels ownership handoff
-- (contract autofilm-ownership-1.0.0, AutoFilm audit row AF-05-02).
--
-- When AutoFilm's Sales Desk records a sale, the AutoLabels custody episode
-- moves to Sold. Only when AutoFilm records a CONFIRMED delivery does the same
-- episode move to Delivered, which AutoLabels presents as "Retired to
-- Ownership". Nothing here creates a second instance model: it writes through
-- the vehicle history foundation already installed (vehicle_instances,
-- vehicle_custody_milestones, vehicle_history_record_milestone), which owns the
-- state machine, the terminal Delivered rule, per-source revision ordering and
-- the reviewed new episode for a reacquired car.
--
--   autofilm_ownership_connections  tenant <-> AutoFilm rooftop, enabled default
--                                   false. The tenant comes from this row,
--                                   never from a VIN.
--   autofilm_ownership_events       one row per received event (append-only
--                                   ledger with the receipt returned to
--                                   AutoFilm), unique per tenant + event_id.
--   vehicle_ownership_links         one row per delivered episode: the episode,
--                                   AutoFilm's sale and customer references
--                                   (opaque ids, no personal data), when.
--   autofilm_ownership_apply(jsonb) service role only; called by the
--                                   autofilm-ownership-ingest edge function.
--
-- Written, NOT applied. Additive and idempotent (IF NOT EXISTS / CREATE OR
-- REPLACE). Requires the vehicle history foundation; refuses to install
-- without it. Rollback: DROP FUNCTION autofilm_ownership_apply(jsonb); the
-- three tables can stay (they hold history) or be dropped with no other effect.

DO $$
BEGIN
  IF to_regclass('public.vehicle_instances') IS NULL
     OR to_regclass('public.vehicle_custody_milestones') IS NULL
     OR to_regprocedure('public.vehicle_history_record_milestone(uuid,text,timestamptz,text,text,text,text,uuid,uuid,text,bigint)') IS NULL THEN
    RAISE EXCEPTION 'requires the vehicle history foundation (vehicle_instances, vehicle_custody_milestones, vehicle_history_record_milestone)';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.autofilm_ownership_connections (
  tenant_id           uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  autofilm_rooftop_id uuid NOT NULL UNIQUE,
  enabled             boolean NOT NULL DEFAULT false,
  enabled_by          uuid,
  enabled_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.autofilm_ownership_events (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  event_id         text NOT NULL CHECK (char_length(event_id) BETWEEN 1 AND 200),
  event_type       text NOT NULL CHECK (event_type IN ('sale.recorded', 'delivery.confirmed')),
  sale_ref         text NOT NULL CHECK (char_length(sale_ref) BETWEEN 1 AND 100),
  revision         integer NOT NULL CHECK (revision >= 1),
  vin              text NOT NULL CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  payload_checksum text NOT NULL,
  instance_id      uuid,
  milestone_id     uuid,
  status           text NOT NULL CHECK (status IN ('applied', 'already', 'unmatched', 'conflict', 'held')),
  outcome_code     text NOT NULL,
  receipt          jsonb NOT NULL,
  received_at      timestamptz NOT NULL DEFAULT now()
);
-- An event id finishes once (applied, already or conflict). Unmatched and
-- held attempts stay as history rows and the event is tried again.
CREATE UNIQUE INDEX IF NOT EXISTS autofilm_ownership_events_final_uidx
  ON public.autofilm_ownership_events (tenant_id, event_id) WHERE status IN ('applied', 'already', 'conflict');
CREATE INDEX IF NOT EXISTS autofilm_ownership_events_event_idx
  ON public.autofilm_ownership_events (tenant_id, event_id, received_at DESC);
CREATE INDEX IF NOT EXISTS autofilm_ownership_events_sale_idx
  ON public.autofilm_ownership_events (tenant_id, sale_ref, received_at DESC);
CREATE INDEX IF NOT EXISTS autofilm_ownership_events_review_idx
  ON public.autofilm_ownership_events (tenant_id, received_at DESC) WHERE status IN ('unmatched', 'conflict', 'held');

CREATE TABLE IF NOT EXISTS public.vehicle_ownership_links (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  instance_id           uuid NOT NULL UNIQUE REFERENCES public.vehicle_instances(id) ON DELETE RESTRICT,
  vin                   text NOT NULL,
  source                text NOT NULL DEFAULT 'autofilm' CHECK (source IN ('autofilm')),
  sale_ref              text NOT NULL,
  customer_ref          text,
  delivered_at          timestamptz NOT NULL,
  delivered_milestone_id uuid NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source, sale_ref)
);
CREATE INDEX IF NOT EXISTS vehicle_ownership_links_vin_idx ON public.vehicle_ownership_links (tenant_id, vin);

-- Ledger and links are history: no row is edited or removed once written.
CREATE OR REPLACE FUNCTION public.autofilm_ownership_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END; $$;
DROP TRIGGER IF EXISTS autofilm_ownership_events_append_only ON public.autofilm_ownership_events;
CREATE TRIGGER autofilm_ownership_events_append_only BEFORE UPDATE OR DELETE ON public.autofilm_ownership_events
  FOR EACH ROW EXECUTE FUNCTION public.autofilm_ownership_append_only();
DROP TRIGGER IF EXISTS vehicle_ownership_links_append_only ON public.vehicle_ownership_links;
CREATE TRIGGER vehicle_ownership_links_append_only BEFORE UPDATE OR DELETE ON public.vehicle_ownership_links
  FOR EACH ROW EXECUTE FUNCTION public.autofilm_ownership_append_only();

ALTER TABLE public.autofilm_ownership_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autofilm_ownership_events      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_ownership_links        ENABLE ROW LEVEL SECURITY;

-- Dealer staff can read their own tenant's sync state and ownership links.
-- Writes happen only inside autofilm_ownership_apply (service role).
DROP POLICY IF EXISTS "autofilm_ownership_connections_read" ON public.autofilm_ownership_connections;
CREATE POLICY "autofilm_ownership_connections_read"
  ON public.autofilm_ownership_connections FOR SELECT
  TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM public.tenant_members WHERE user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS "autofilm_ownership_events_read" ON public.autofilm_ownership_events;
CREATE POLICY "autofilm_ownership_events_read"
  ON public.autofilm_ownership_events FOR SELECT
  TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM public.tenant_members WHERE user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS "vehicle_ownership_links_read" ON public.vehicle_ownership_links;
CREATE POLICY "vehicle_ownership_links_read"
  ON public.vehicle_ownership_links FOR SELECT
  TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM public.tenant_members WHERE user_id = (SELECT auth.uid())));

REVOKE ALL ON public.autofilm_ownership_connections FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.autofilm_ownership_events      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.vehicle_ownership_links        FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.autofilm_ownership_connections, public.autofilm_ownership_events, public.vehicle_ownership_links TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.autofilm_ownership_connections TO service_role;
GRANT SELECT, INSERT ON public.autofilm_ownership_events, public.vehicle_ownership_links TO service_role;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.autofilm_ownership_connections FROM sandbox_exec;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.autofilm_ownership_events FROM sandbox_exec;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.vehicle_ownership_links FROM sandbox_exec;
  END IF;
END $$;

-- Applies one AutoFilm event. Returns the receipt AutoFilm stores:
--   { status, code, event_id, ownership_state, custody_state, instance_ref, receipt_id }
-- status: applied | already (done before; nothing changed) | unmatched (no
-- current episode for this VIN; AutoFilm retries, the dealer sees it in the
-- review index) | conflict (another sale owns this episode, or the event id was
-- reused with a different body; needs a person) | held (the foundation refused
-- for a reason that can clear, such as an emergency hold; retry later).
CREATE OR REPLACE FUNCTION public.autofilm_ownership_apply(p_event jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tenant   uuid;
  v_rooftop  uuid;
  v_event_id text := p_event->>'event_id';
  v_type     text := p_event->>'event_type';
  v_sale     text := p_event->>'sale_ref';
  v_customer text := NULLIF(p_event->>'customer_ref', '');
  v_vin      text := upper(trim(coalesce(p_event->>'vin', '')));
  v_rev      integer;
  v_sold_at  timestamptz;
  v_deliv_at timestamptz;
  v_checksum text;
  v_prior    public.autofilm_ownership_events%ROWTYPE;
  v_link     public.vehicle_ownership_links%ROWTYPE;
  v_inst     public.vehicle_instances%ROWTYPE;
  v_sale_ref_cur text;
  v_ms       jsonb;
  v_ms_id    uuid;
  v_status   text;
  v_code     text;
  v_receipt  jsonb;
  v_row_id   uuid := gen_random_uuid();
BEGIN
  IF NOT public.vehicle_history_is_service() THEN RAISE EXCEPTION 'not_authorized'; END IF;

  BEGIN
    v_tenant   := (p_event->>'tenant_id')::uuid;
    v_rooftop  := (p_event->>'rooftop_id')::uuid;
    v_rev      := (p_event->>'revision')::integer;
    v_sold_at  := (p_event->>'sold_at')::timestamptz;
    v_deliv_at := (p_event->>'delivered_at')::timestamptz;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('status', 'rejected', 'code', 'malformed');
  END;
  IF v_tenant IS NULL OR v_rooftop IS NULL OR v_event_id IS NULL OR char_length(v_event_id) > 200
     OR v_type NOT IN ('sale.recorded', 'delivery.confirmed') OR v_sale IS NULL OR char_length(v_sale) > 100
     OR v_vin !~ '^[A-HJ-NPR-Z0-9]{17}$' OR v_rev IS NULL OR v_rev < 1 OR v_sold_at IS NULL
     OR (v_type = 'delivery.confirmed' AND v_deliv_at IS NULL)
     OR (v_type = 'sale.recorded' AND v_deliv_at IS NOT NULL)
     OR (v_customer IS NOT NULL AND char_length(v_customer) > 100) THEN
    RETURN jsonb_build_object('status', 'rejected', 'code', 'malformed');
  END IF;

  -- Tenancy is the connection row, never the VIN.
  IF NOT EXISTS (SELECT 1 FROM public.autofilm_ownership_connections
                  WHERE tenant_id = v_tenant AND autofilm_rooftop_id = v_rooftop AND enabled) THEN
    RETURN jsonb_build_object('status', 'rejected', 'code', 'connection_not_enabled');
  END IF;

  v_checksum := md5(jsonb_build_object('t', v_type, 's', v_sale, 'r', v_rev, 'v', v_vin, 'c', v_customer,
    'sa', v_sold_at, 'da', v_deliv_at)::text);

  -- One AutoFilm sale serialises here, so two deliveries of the same event
  -- (or a sale and its delivery racing) never both apply.
  PERFORM pg_advisory_xact_lock(hashtextextended('autofilm_ownership:' || v_tenant::text || ':' || v_sale, 0));

  IF EXISTS (SELECT 1 FROM public.autofilm_ownership_events
              WHERE tenant_id = v_tenant AND event_id = v_event_id AND payload_checksum <> v_checksum) THEN
    RETURN jsonb_build_object('status', 'conflict', 'code', 'event_id_reused', 'event_id', v_event_id);
  END IF;
  SELECT * INTO v_prior FROM public.autofilm_ownership_events
   WHERE tenant_id = v_tenant AND event_id = v_event_id
   ORDER BY (status IN ('applied', 'already', 'conflict')) DESC, received_at DESC LIMIT 1;
  -- Replay of a finished event returns the same receipt. An event that ended
  -- unmatched or held is tried again below and gets a fresh ledger row.
  IF FOUND AND v_prior.status IN ('applied', 'already', 'conflict') THEN
    RETURN v_prior.receipt || jsonb_build_object('replay', true);
  END IF;

  SELECT * INTO v_link FROM public.vehicle_ownership_links
   WHERE tenant_id = v_tenant AND source = 'autofilm' AND sale_ref = v_sale;

  IF FOUND THEN
    -- Already retired to ownership by this sale: one vehicle, one link.
    SELECT * INTO v_inst FROM public.vehicle_instances WHERE id = v_link.instance_id;
    v_status := 'already'; v_code := 'already_retired_to_ownership';
  ELSE
    SELECT * INTO v_inst FROM public.vehicle_instances
     WHERE tenant_id = v_tenant AND vin = v_vin AND status = 'active'
     ORDER BY created_at DESC LIMIT 1;
    IF NOT FOUND THEN
      v_status := 'unmatched'; v_code := 'no_current_episode';
    ELSE
      -- The sale that owns the episode now, if AutoFilm recorded it.
      SELECT substring(m.source_ref FROM '^autofilm:sale:(.+)$') INTO v_sale_ref_cur
        FROM public.vehicle_custody_milestones m
       WHERE m.instance_id = v_inst.id AND m.milestone = 'sold'
         AND NOT EXISTS (SELECT 1 FROM public.vehicle_custody_milestones c WHERE c.corrects_id = m.id)
       ORDER BY m.seq DESC LIMIT 1;

      IF v_inst.custody_state IN ('sold', 'awaiting_delivery') AND v_sale_ref_cur IS NOT NULL AND v_sale_ref_cur <> v_sale THEN
        v_status := 'conflict'; v_code := 'episode_sold_on_another_sale';
      ELSIF v_inst.custody_state NOT IN ('in_stock', 'sold', 'awaiting_delivery') THEN
        v_status := 'conflict'; v_code := 'episode_' || v_inst.custody_state;
      ELSE
        BEGIN
          IF v_inst.custody_state = 'in_stock' THEN
            v_ms := public.vehicle_history_record_milestone(v_inst.id, 'sold', v_sold_at, NULL, 'integration',
              'autofilm:sale:' || v_sale, 'Sale recorded in AutoFilm Sales Desk', NULL, NULL,
              'autofilm:' || v_sale || ':sold', NULL);
            IF NOT coalesce((v_ms->>'duplicate')::boolean, false) THEN v_ms_id := (v_ms->>'milestone_id')::uuid; END IF;
          END IF;
          IF v_type = 'delivery.confirmed' THEN
            v_ms := public.vehicle_history_record_milestone(v_inst.id, 'delivered', v_deliv_at, NULL, 'integration',
              'autofilm:sale:' || v_sale, 'Delivery confirmed in AutoFilm Sales Desk', NULL, NULL,
              'autofilm:' || v_sale || ':delivered', NULL);
            v_ms_id := (v_ms->>'milestone_id')::uuid;
            INSERT INTO public.vehicle_ownership_links (tenant_id, instance_id, vin, source, sale_ref, customer_ref,
                delivered_at, delivered_milestone_id)
            VALUES (v_tenant, v_inst.id, v_inst.vin, 'autofilm', v_sale, v_customer, v_deliv_at, v_ms_id);
          END IF;
          SELECT * INTO v_inst FROM public.vehicle_instances WHERE id = v_inst.id;
          v_status := CASE WHEN v_ms_id IS NULL THEN 'already' ELSE 'applied' END;
          v_code := CASE WHEN v_ms_id IS NULL THEN 'already_sold' ELSE v_type END;
        EXCEPTION WHEN others THEN
          -- The foundation's refusal is the answer: a stale or out-of-order
          -- input never moves custody. Holds can clear, so they retry.
          v_status := CASE WHEN SQLERRM LIKE 'emergency_hold%' THEN 'held' ELSE 'conflict' END;
          v_code := left(split_part(SQLERRM, ':', 1), 64);
          SELECT * INTO v_inst FROM public.vehicle_instances WHERE id = v_inst.id;
        END;
      END IF;
    END IF;
  END IF;

  v_receipt := jsonb_build_object(
    'contract', 'autofilm-ownership-1.0.0',
    'receipt_id', v_row_id,
    'event_id', v_event_id,
    'status', v_status,
    'code', v_code,
    'custody_state', v_inst.custody_state,
    'ownership_state', CASE v_inst.custody_state
      WHEN 'delivered' THEN 'retired_to_ownership'
      WHEN 'sold' THEN 'sold_pending_delivery'
      WHEN 'awaiting_delivery' THEN 'sold_pending_delivery'
      WHEN 'in_stock' THEN 'in_stock'
      ELSE v_inst.custody_state END,
    'instance_ref', v_inst.id);

  INSERT INTO public.autofilm_ownership_events (id, tenant_id, event_id, event_type, sale_ref, revision, vin,
      payload_checksum, instance_id, milestone_id, status, outcome_code, receipt)
  VALUES (v_row_id, v_tenant, v_event_id, v_type, v_sale, v_rev, v_vin, v_checksum, v_inst.id, v_ms_id, v_status, v_code, v_receipt);

  RETURN v_receipt;
END; $$;

REVOKE ALL ON FUNCTION public.autofilm_ownership_apply(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autofilm_ownership_apply(jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.autofilm_ownership_append_only() FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
    REVOKE EXECUTE ON FUNCTION public.autofilm_ownership_apply(jsonb) FROM sandbox_exec;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
