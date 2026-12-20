-- AutoSpy engine tables: competitor directory, watchlists, observations,
-- change events, positions, immutable reports, delivery outbox, staff review.
--
-- Deny by default, as in 20261209180000_autospy_access.sql: no anon or
-- authenticated policy anywhere. The autospy functions verify the caller and a
-- live paid entitlement, then read and write with the service role, always
-- filtered by tenant and rooftop. Competitor observations are stored per
-- competitor rooftop (source data), never mixed with another subscriber's
-- settings. Retention is enforced through expires_at and
-- autospy_purge_expired(); the window is a contract term to configure, not a
-- value chosen here. Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS public.autospy_directory (
  id                 text PRIMARY KEY,
  provider           text NOT NULL,
  provider_dealer_id text NOT NULL,
  name               text NOT NULL,
  address            text,
  city               text,
  state              text,
  zip                text,
  domain             text,
  franchises         text[] NOT NULL DEFAULT '{}',
  group_id           text,
  lat                double precision CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  lng                double precision CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
  coverage           text NOT NULL DEFAULT 'pending' CHECK (coverage IN ('available', 'pending', 'unavailable')),
  refreshed_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_dealer_id)
);
CREATE INDEX IF NOT EXISTS autospy_directory_geo_idx ON public.autospy_directory (lat, lng);

-- ZIP centroids for the "search from a ZIP" origin. Loaded by an operator
-- from a licensed or public source; empty means ZIP origin answers
-- geocode_unavailable and the dealership origin still works.
CREATE TABLE IF NOT EXISTS public.autospy_zip_centroids (
  zip text PRIMARY KEY CHECK (zip ~ '^\d{5}$'),
  lat double precision NOT NULL,
  lng double precision NOT NULL
);

CREATE TABLE IF NOT EXISTS public.autospy_watchlists (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  rooftop_id       text NOT NULL,
  oem              text NOT NULL CHECK (oem = upper(oem)),
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused')),
  origin_kind      text NOT NULL DEFAULT 'dealership' CHECK (origin_kind IN ('dealership', 'zip')),
  origin_zip       text CHECK (origin_zip IS NULL OR origin_zip ~ '^\d{5}$'),
  radius_miles     integer NOT NULL DEFAULT 50 CHECK (radius_miles BETWEEN 1 AND 100),
  same_brand_only  boolean NOT NULL DEFAULT true,
  hide_own_group   boolean NOT NULL DEFAULT true,
  settings         jsonb NOT NULL DEFAULT '{}'::jsonb,
  version          integer NOT NULL DEFAULT 1,
  activated_at     timestamptz,
  activated_by     uuid,
  updated_by       uuid,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, rooftop_id, oem)
);

CREATE TABLE IF NOT EXISTS public.autospy_watchlist_members (
  watchlist_id uuid NOT NULL REFERENCES public.autospy_watchlists(id) ON DELETE CASCADE,
  dealer_id    text NOT NULL REFERENCES public.autospy_directory(id),
  state        text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'active', 'paused', 'removed')),
  added_by     uuid,
  added_at     timestamptz NOT NULL DEFAULT now(),
  baseline_at  timestamptz,
  changed_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (watchlist_id, dealer_id)
);

CREATE TABLE IF NOT EXISTS public.autospy_collection_runs (
  id           bigserial PRIMARY KEY,
  dealer_id    text NOT NULL REFERENCES public.autospy_directory(id),
  provider     text NOT NULL,
  run_key      text NOT NULL UNIQUE,
  started_at   timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  status       text NOT NULL CHECK (status IN ('running', 'fresh', 'no_new_observation', 'stale', 'failed', 'baseline_pending', 'paused')),
  reason       text,
  row_count    integer,
  skipped      integer,
  pages        integer
);
CREATE INDEX IF NOT EXISTS autospy_runs_dealer_idx ON public.autospy_collection_runs (dealer_id, started_at DESC);

CREATE TABLE IF NOT EXISTS public.autospy_observations (
  id                  text PRIMARY KEY,
  dealer_id           text NOT NULL REFERENCES public.autospy_directory(id),
  provider            text NOT NULL,
  listing_instance_id text NOT NULL,
  vin                 text NOT NULL CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  observed_at         timestamptz,
  fetched_at          timestamptz NOT NULL,
  processed_at        timestamptz NOT NULL DEFAULT now(),
  price               jsonb NOT NULL,
  build               jsonb NOT NULL,
  stock               text,
  source_url          text CHECK (source_url IS NULL OR source_url LIKE 'https://%'),
  content_sha256      text,
  expires_at          timestamptz
);
CREATE INDEX IF NOT EXISTS autospy_obs_listing_idx ON public.autospy_observations (dealer_id, listing_instance_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS autospy_obs_vin_idx ON public.autospy_observations (vin);

CREATE TABLE IF NOT EXISTS public.autospy_change_events (
  id                  text PRIMARY KEY,
  dealer_id           text NOT NULL REFERENCES public.autospy_directory(id),
  listing_instance_id text NOT NULL,
  vin                 text NOT NULL,
  metric              text NOT NULL CHECK (metric IN ('advertised', 'verified_comparable_total')),
  classification      text NOT NULL CHECK (classification IN ('price_decrease', 'price_increase', 'changed_offer')),
  old_cents           bigint NOT NULL CHECK (old_cents > 0),
  new_cents           bigint NOT NULL CHECK (new_cents > 0),
  window_from         timestamptz NOT NULL,
  window_to           timestamptz NOT NULL CHECK (window_to > window_from),
  basis_version       text NOT NULL,
  old_observation_id  text NOT NULL REFERENCES public.autospy_observations(id),
  new_observation_id  text NOT NULL REFERENCES public.autospy_observations(id),
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS autospy_events_dealer_idx ON public.autospy_change_events (dealer_id, window_to DESC);

CREATE TABLE IF NOT EXISTS public.autospy_positions (
  tenant_id      uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  rooftop_id     text NOT NULL,
  listing_id     uuid NOT NULL,
  oem            text NOT NULL,
  result_version text NOT NULL,
  position       jsonb NOT NULL,
  calculated_at  timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, rooftop_id, listing_id)
);

CREATE TABLE IF NOT EXISTS public.autospy_reports (
  id           text NOT NULL,
  version      integer NOT NULL CHECK (version >= 1),
  tenant_id    uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  rooftop_id   text NOT NULL,
  oem          text NOT NULL,
  local_date   date NOT NULL,
  coverage     text NOT NULL CHECK (coverage IN ('complete', 'partial', 'no_new_data', 'baseline_pending')),
  report       jsonb NOT NULL,
  generated_at timestamptz NOT NULL,
  expires_at   timestamptz,
  PRIMARY KEY (id, version)
);
CREATE INDEX IF NOT EXISTS autospy_reports_scope_idx ON public.autospy_reports (tenant_id, rooftop_id, local_date DESC);

CREATE OR REPLACE FUNCTION public.autospy_reports_immutable()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'autospy_reports versions are immutable; insert a new version';
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS autospy_reports_no_update ON public.autospy_reports;
CREATE TRIGGER autospy_reports_no_update BEFORE UPDATE ON public.autospy_reports
  FOR EACH ROW EXECUTE FUNCTION public.autospy_reports_immutable();

CREATE TABLE IF NOT EXISTS public.autospy_outbox (
  id                bigserial PRIMARY KEY,
  tenant_id         uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  rooftop_id        text NOT NULL,
  report_id         text NOT NULL,
  report_version    integer NOT NULL,
  recipient_user_id uuid NOT NULL,
  channel           text NOT NULL CHECK (channel IN ('in_app', 'email')),
  idempotency_key   text NOT NULL UNIQUE,
  status            text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'suppressed', 'held')),
  attempts          integer NOT NULL DEFAULT 0,
  last_error        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  sent_at           timestamptz,
  FOREIGN KEY (report_id, report_version) REFERENCES public.autospy_reports(id, version)
);
CREATE INDEX IF NOT EXISTS autospy_outbox_status_idx ON public.autospy_outbox (status, created_at);

CREATE TABLE IF NOT EXISTS public.autospy_event_reviews (
  tenant_id    uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  rooftop_id   text NOT NULL,
  event_id     text NOT NULL REFERENCES public.autospy_change_events(id),
  state        text NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'acknowledged', 'assigned', 'done')),
  assigned_to  uuid,
  version      integer NOT NULL DEFAULT 1,
  updated_by   uuid,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, rooftop_id, event_id)
);

-- A staff request for a price review. It never changes a price; publishing a
-- price stays in the existing approved price workflow.
CREATE TABLE IF NOT EXISTS public.autospy_review_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  rooftop_id    text NOT NULL,
  listing_id    uuid NOT NULL,
  event_id      text,
  requested_by  uuid NOT NULL,
  assigned_to   uuid,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'kept_price', 'sent_to_pricing', 'closed')),
  note          text CHECK (note IS NULL OR length(note) <= 1000),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS autospy_review_scope_idx ON public.autospy_review_requests (tenant_id, rooftop_id, status);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['autospy_directory', 'autospy_zip_centroids', 'autospy_watchlists', 'autospy_watchlist_members',
    'autospy_collection_runs', 'autospy_observations', 'autospy_change_events', 'autospy_positions', 'autospy_reports',
    'autospy_outbox', 'autospy_event_reviews', 'autospy_review_requests'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;

-- Deletes observations and reports past their contract retention. Change
-- events that reference an expiring observation go with it.
CREATE OR REPLACE FUNCTION public.autospy_purge_expired(p_now timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_events int; v_obs int; v_reports int;
BEGIN
  DELETE FROM public.autospy_event_reviews r USING public.autospy_change_events e, public.autospy_observations o
   WHERE r.event_id = e.id AND o.expires_at IS NOT NULL AND o.expires_at <= p_now
     AND (e.old_observation_id = o.id OR e.new_observation_id = o.id);
  DELETE FROM public.autospy_change_events e USING public.autospy_observations o
   WHERE o.expires_at IS NOT NULL AND o.expires_at <= p_now AND (e.old_observation_id = o.id OR e.new_observation_id = o.id);
  GET DIAGNOSTICS v_events = ROW_COUNT;
  DELETE FROM public.autospy_observations WHERE expires_at IS NOT NULL AND expires_at <= p_now;
  GET DIAGNOSTICS v_obs = ROW_COUNT;
  DELETE FROM public.autospy_outbox ob USING public.autospy_reports r
   WHERE ob.report_id = r.id AND ob.report_version = r.version AND r.expires_at IS NOT NULL AND r.expires_at <= p_now;
  DELETE FROM public.autospy_reports WHERE expires_at IS NOT NULL AND expires_at <= p_now;
  GET DIAGNOSTICS v_reports = ROW_COUNT;
  RETURN jsonb_build_object('events', v_events, 'observations', v_obs, 'reports', v_reports);
END;
$$;
REVOKE ALL ON FUNCTION public.autospy_purge_expired(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_purge_expired(timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
