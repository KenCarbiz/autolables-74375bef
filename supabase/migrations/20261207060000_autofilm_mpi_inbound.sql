-- AutoFilm service-inspection (MPI) videos on the public vehicle page
-- (AutoLabels handoff V2, Phase E3). Contract: autofilm-mpi-chapters-1.0.0
-- (src/lib/intelligence/autofilmMpiContract.ts).
--
-- AutoFilm owns the video, the inspection and the approval. It pushes a signed
-- event to the autofilm-mpi-ingest edge function, which verifies the signature
-- and the contract, then calls autofilm_mpi_ingest (service role only). This
-- side keeps only what a public page may show: the watch link, when it was
-- recorded, which chapters exist and whether reviewed captions are on. No
-- playback id, customer, repair order, estimate, price or advisor note is
-- stored: the stored view is rebuilt here from an allowlist of keys, whatever
-- the caller sent.
--
--   * Off by default. A dealer turns it on with
--     dealer_profiles.settings.autofilm_mpi_public = true.
--   * The VIN must be a vehicle of that tenant, and the video is tied to the
--     custody episode it was recorded in: a reacquired car never shows the
--     previous stay's inspection.
--   * Idempotent on AutoFilm's event id (a retry returns the first outcome),
--     ordered by occurred_at per inspection (an older event never overwrites a
--     newer one), withdrawals honoured, and nothing is shown past expires_at.
--   * Public read: autofilm_mpi_public(slug) for a published listing only.
--
-- Additive. Rollback: revoke execute on the two functions; the tables can stay.

DO $$
BEGIN
  IF to_regprocedure('public.active_vehicle_instance(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'apply 20261206210000 first';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.autofilm_mpi_videos (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL,
  vin                 text NOT NULL,
  inspection_id       text NOT NULL,
  vehicle_instance_id uuid,
  public_view         jsonb NOT NULL,
  recorded_at         timestamptz NOT NULL,
  approved_at         timestamptz NOT NULL,
  expires_at          timestamptz,
  withdrawn_at        timestamptz,
  last_event_id       text NOT NULL,
  last_occurred_at    timestamptz NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, vin, inspection_id)
);
CREATE INDEX IF NOT EXISTS idx_autofilm_mpi_videos_vin ON public.autofilm_mpi_videos (tenant_id, vin, recorded_at DESC);

CREATE TABLE IF NOT EXISTS public.autofilm_mpi_events (
  event_id      text PRIMARY KEY,
  tenant_id     uuid,
  vin           text,
  inspection_id text,
  event_type    text,
  occurred_at   timestamptz,
  outcome       text NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT clock_timestamp()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['autofilm_mpi_videos', 'autofilm_mpi_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM sandbox_exec', t);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_tenant_read', t);
    EXECUTE format($p$CREATE POLICY %I ON public.%I FOR SELECT TO authenticated
      USING (tenant_id IN (SELECT tenant_id FROM public.tenant_members
                            WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL))$p$, t || '_tenant_read', t);
  END LOOP;
END $$;

-- Rebuilds the public view from allowed keys only.
CREATE OR REPLACE FUNCTION public.autofilm_mpi_clean_view(p_view jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE c jsonb; v_chapters jsonb := '[]'::jsonb; v_url text := p_view->>'watchUrl';
BEGIN
  IF v_url IS NULL OR v_url !~ '^https://[^\s/?#]+[^\s]*$' THEN RAISE EXCEPTION 'watch_url_not_https'; END IF;
  IF jsonb_typeof(p_view->'chapters') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'chapters_missing'; END IF;
  FOR c IN SELECT * FROM jsonb_array_elements(p_view->'chapters') LOOP
    IF coalesce(c->>'kind', '') NOT IN ('inspection_finding', 'recommended_work', 'completed_repair')
       OR nullif(trim(coalesce(c->>'title', '')), '') IS NULL
       OR jsonb_typeof(c->'startSeconds') IS DISTINCT FROM 'number' OR (c->>'startSeconds')::numeric < 0 THEN
      RAISE EXCEPTION 'chapter_invalid';
    END IF;
    IF (c->>'kind' = 'completed_repair') <> (c->>'completedAt' IS NOT NULL) THEN RAISE EXCEPTION 'chapter_completion_invalid'; END IF;
    v_chapters := v_chapters || jsonb_build_array(jsonb_build_object(
      'id', left(c->>'id', 80), 'title', left(trim(c->>'title'), 160), 'startSeconds', (c->>'startSeconds')::numeric,
      'kind', c->>'kind', 'completedAt', c->'completedAt'));
  END LOOP;
  RETURN jsonb_build_object('watchUrl', v_url, 'recordedAt', p_view->>'recordedAt',
    'showCaptions', coalesce((p_view->>'showCaptions')::boolean, false),
    'chapters', (SELECT coalesce(jsonb_agg(x ORDER BY (x->>'startSeconds')::numeric), '[]'::jsonb) FROM jsonb_array_elements(v_chapters) x));
END $$;

CREATE OR REPLACE FUNCTION public.autofilm_mpi_ingest(
  p_event_id text, p_event_type text, p_tenant uuid, p_vin text, p_inspection_id text,
  p_occurred_at timestamptz, p_view jsonb DEFAULT NULL, p_approved_at timestamptz DEFAULT NULL,
  p_expires_at timestamptz DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_vin text := upper(trim(coalesce(p_vin, '')));
  v_prev public.autofilm_mpi_events%ROWTYPE;
  v_row public.autofilm_mpi_videos%ROWTYPE;
  v_outcome text; v_view jsonb; v_inst uuid;
BEGIN
  IF NOT public.vehicle_instance_is_platform_operator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  IF nullif(trim(coalesce(p_event_id, '')), '') IS NULL OR length(p_event_id) > 200 THEN RAISE EXCEPTION 'event_id_required'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('autofilm_mpi:' || p_event_id, 0));
  SELECT * INTO v_prev FROM public.autofilm_mpi_events WHERE event_id = p_event_id;
  IF v_prev.event_id IS NOT NULL THEN
    IF v_prev.tenant_id IS DISTINCT FROM p_tenant OR v_prev.vin IS DISTINCT FROM v_vin THEN
      RETURN jsonb_build_object('outcome', 'event_id_reused', 'event_id', p_event_id);
    END IF;
    RETURN jsonb_build_object('outcome', v_prev.outcome, 'duplicate', true, 'event_id', p_event_id);
  END IF;

  v_outcome := CASE
    WHEN p_event_type NOT IN ('mpi.published', 'mpi.withdrawn') THEN 'rejected_event_type'
    WHEN p_occurred_at IS NULL OR p_occurred_at > now() + interval '5 minutes' THEN 'rejected_occurred_at'
    WHEN nullif(trim(coalesce(p_inspection_id, '')), '') IS NULL THEN 'rejected_inspection_id'
    WHEN NOT EXISTS (SELECT 1 FROM public.tenants WHERE id = p_tenant) THEN 'rejected_unknown_tenant'
    WHEN NOT EXISTS (SELECT 1 FROM public.vehicle_listings WHERE tenant_id = p_tenant AND upper(trim(vin)) = v_vin) THEN 'rejected_vin_not_in_tenant'
    WHEN coalesce((SELECT (settings->>'autofilm_mpi_public')::boolean FROM public.dealer_profiles WHERE tenant_id = p_tenant), false) IS NOT TRUE
      THEN 'rejected_dealer_not_enabled'
    ELSE NULL END;

  IF v_outcome IS NULL THEN
    SELECT * INTO v_row FROM public.autofilm_mpi_videos
     WHERE tenant_id = p_tenant AND vin = v_vin AND inspection_id = p_inspection_id FOR UPDATE;
    IF v_row.id IS NOT NULL AND v_row.last_occurred_at >= p_occurred_at THEN
      v_outcome := 'ignored_stale';
    ELSIF p_event_type = 'mpi.withdrawn' THEN
      IF v_row.id IS NULL THEN
        v_outcome := 'ignored_nothing_to_withdraw';
      ELSE
        UPDATE public.autofilm_mpi_videos SET withdrawn_at = now(), last_event_id = p_event_id,
          last_occurred_at = p_occurred_at, updated_at = now() WHERE id = v_row.id;
        v_outcome := 'withdrawn';
      END IF;
    ELSIF p_approved_at IS NULL THEN
      v_outcome := 'rejected_not_approved';
    ELSIF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
      v_outcome := 'rejected_expired';
    ELSE
      BEGIN
        v_view := public.autofilm_mpi_clean_view(p_view);
      EXCEPTION WHEN OTHERS THEN
        v_outcome := 'rejected_' || SQLERRM;
      END;
      IF v_outcome IS NULL THEN
        v_inst := public.active_vehicle_instance(p_tenant, v_vin);
        INSERT INTO public.autofilm_mpi_videos (tenant_id, vin, inspection_id, vehicle_instance_id, public_view, recorded_at,
            approved_at, expires_at, withdrawn_at, last_event_id, last_occurred_at)
        VALUES (p_tenant, v_vin, p_inspection_id, v_inst, v_view, (v_view->>'recordedAt')::timestamptz,
            p_approved_at, p_expires_at, NULL, p_event_id, p_occurred_at)
        ON CONFLICT (tenant_id, vin, inspection_id) DO UPDATE SET
          public_view = EXCLUDED.public_view, recorded_at = EXCLUDED.recorded_at, approved_at = EXCLUDED.approved_at,
          expires_at = EXCLUDED.expires_at, withdrawn_at = NULL, last_event_id = EXCLUDED.last_event_id,
          last_occurred_at = EXCLUDED.last_occurred_at, updated_at = now();
        v_outcome := CASE WHEN v_row.id IS NULL THEN 'published' ELSE 'updated' END;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.autofilm_mpi_events (event_id, tenant_id, vin, inspection_id, event_type, occurred_at, outcome)
  VALUES (p_event_id, p_tenant, v_vin, p_inspection_id, p_event_type, p_occurred_at, v_outcome);
  RETURN jsonb_build_object('outcome', v_outcome, 'duplicate', false, 'event_id', p_event_id);
END $$;

-- Public read for a published listing: the newest approved, unexpired,
-- unwithdrawn video from the vehicle's current custody episode.
CREATE OR REPLACE FUNCTION public.autofilm_mpi_public(p_slug text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT v.public_view
    FROM public.vehicle_listings l
    JOIN public.autofilm_mpi_videos v ON v.tenant_id = l.tenant_id AND v.vin = upper(trim(l.vin))
   WHERE l.slug = p_slug AND l.status = 'published'
     AND coalesce((SELECT (settings->>'autofilm_mpi_public')::boolean FROM public.dealer_profiles WHERE tenant_id = l.tenant_id), false)
     AND v.withdrawn_at IS NULL AND (v.expires_at IS NULL OR v.expires_at > now())
     AND v.vehicle_instance_id IS NOT DISTINCT FROM public.active_vehicle_instance(l.tenant_id, l.vin)
   ORDER BY v.recorded_at DESC
   LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.autofilm_mpi_clean_view(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.autofilm_mpi_ingest(text, text, uuid, text, text, timestamptz, jsonb, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autofilm_mpi_ingest(text, text, uuid, text, text, timestamptz, jsonb, timestamptz, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.autofilm_mpi_public(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.autofilm_mpi_public(text) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
