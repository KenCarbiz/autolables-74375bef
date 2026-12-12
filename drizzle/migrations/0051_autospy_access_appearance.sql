-- AutoSpy subscription-required screen appearance. One global setting, written
-- only by a platform operator through the autospy function. It decides which
-- approved artwork an unpaid store sees on a direct link; it never grants
-- access and never touches entitlement data. Idempotent.

CREATE TABLE IF NOT EXISTS public.autospy_access_appearance (
  id                  integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  version             integer NOT NULL DEFAULT 1,
  mode                text NOT NULL DEFAULT 'default' CHECK (mode IN ('default', 'round_robin', 'selected')),
  selected_variant_id text NOT NULL DEFAULT 'cover-blown' CHECK (selected_variant_id IN ('spy-gear', 'cover-blown', 'rooftop', 'mission-control')),
  enabled_variant_ids text[] NOT NULL DEFAULT '{spy-gear,cover-blown,rooftop,mission-control}'
    CHECK (enabled_variant_ids <@ ARRAY['spy-gear', 'cover-blown', 'rooftop', 'mission-control']::text[]),
  updated_by          uuid,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (mode <> 'round_robin' OR cardinality(enabled_variant_ids) >= 1)
);
INSERT INTO public.autospy_access_appearance (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.autospy_access_appearance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_access_appearance FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.autospy_access_cursors (
  scope    text PRIMARY KEY,
  position bigint NOT NULL DEFAULT 0
);
ALTER TABLE public.autospy_access_cursors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_access_cursors FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.autospy_access_visits (
  visit_id       uuid PRIMARY KEY,
  user_id        uuid NOT NULL,
  rooftop_scope  text NOT NULL,
  config_version integer NOT NULL,
  variant_id     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS autospy_access_visits_created_idx ON public.autospy_access_visits (created_at);
ALTER TABLE public.autospy_access_visits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_access_visits FROM anon, authenticated;

-- Assign one variant to one visit. A repeated call with the same visit id
-- returns the same variant and never moves the cursor. Round robin takes the
-- next position from a per-rooftop, per-config-version cursor under a row
-- lock, so concurrent visits get successive positions. Any invalid stored
-- setting falls back to Option 1.
CREATE OR REPLACE FUNCTION public.autospy_access_allocate(p_visit uuid, p_user uuid, p_scope text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  existing record; cfg public.autospy_access_appearance%ROWTYPE;
  order_ids text[] := ARRAY['spy-gear', 'cover-blown', 'rooftop', 'mission-control'];
  pool text[]; pos bigint; v text;
BEGIN
  SELECT variant_id, user_id INTO existing FROM public.autospy_access_visits WHERE visit_id = p_visit;
  IF FOUND THEN
    IF existing.user_id <> p_user THEN RETURN 'spy-gear'; END IF;
    RETURN existing.variant_id;
  END IF;
  SELECT * INTO cfg FROM public.autospy_access_appearance WHERE id = 1;
  IF NOT FOUND THEN
    v := 'spy-gear';
  ELSIF cfg.mode = 'selected' THEN
    v := cfg.selected_variant_id;
  ELSIF cfg.mode = 'round_robin' THEN
    SELECT array_agg(x ORDER BY o) INTO pool FROM unnest(order_ids) WITH ORDINALITY AS t(x, o) WHERE x = ANY (cfg.enabled_variant_ids);
    IF pool IS NULL OR cardinality(pool) = 0 THEN
      v := 'spy-gear';
    ELSE
      INSERT INTO public.autospy_access_cursors (scope, position) VALUES (p_scope || ':' || cfg.version, 1)
        ON CONFLICT (scope) DO UPDATE SET position = public.autospy_access_cursors.position + 1
        RETURNING position INTO pos;
      v := pool[((pos - 1) % cardinality(pool)) + 1];
    END IF;
  ELSE
    v := 'spy-gear';
  END IF;
  INSERT INTO public.autospy_access_visits (visit_id, user_id, rooftop_scope, config_version, variant_id)
    VALUES (p_visit, p_user, p_scope, COALESCE(cfg.version, 0), v)
    ON CONFLICT (visit_id) DO NOTHING;
  -- A concurrent duplicate lost the insert race: return the winner's variant.
  SELECT variant_id INTO v FROM public.autospy_access_visits WHERE visit_id = p_visit;
  RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.autospy_access_allocate(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_access_allocate(uuid, uuid, text) TO service_role;

-- Save with an optimistic version check; a stale version is refused, never merged.
CREATE OR REPLACE FUNCTION public.autospy_appearance_save(p_expected_version integer, p_mode text, p_selected text, p_enabled text[], p_actor uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cur public.autospy_access_appearance%ROWTYPE;
BEGIN
  IF p_mode NOT IN ('default', 'round_robin', 'selected') THEN RETURN 'mode_invalid'; END IF;
  IF p_selected NOT IN ('spy-gear', 'cover-blown', 'rooftop', 'mission-control') THEN RETURN 'selected_invalid'; END IF;
  IF p_enabled IS NULL OR NOT (p_enabled <@ ARRAY['spy-gear', 'cover-blown', 'rooftop', 'mission-control']::text[])
     OR cardinality(p_enabled) <> (SELECT count(DISTINCT x) FROM unnest(p_enabled) x) THEN RETURN 'enabled_invalid'; END IF;
  IF p_mode = 'round_robin' AND cardinality(p_enabled) = 0 THEN RETURN 'enabled_empty'; END IF;
  SELECT * INTO cur FROM public.autospy_access_appearance WHERE id = 1 FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.autospy_access_appearance (id) VALUES (1);
    SELECT * INTO cur FROM public.autospy_access_appearance WHERE id = 1 FOR UPDATE;
  END IF;
  IF cur.version <> p_expected_version THEN RETURN 'version_conflict'; END IF;
  UPDATE public.autospy_access_appearance
    SET mode = p_mode, selected_variant_id = p_selected, enabled_variant_ids = p_enabled, version = version + 1, updated_by = p_actor, updated_at = now()
    WHERE id = 1;
  INSERT INTO public.autospy_audit (actor_id, actor_kind, action, subject, before, after)
    VALUES (p_actor, 'operator', 'access_appearance_saved', 'global',
      jsonb_build_object('version', cur.version, 'mode', cur.mode, 'selected', cur.selected_variant_id, 'enabled', cur.enabled_variant_ids),
      jsonb_build_object('version', cur.version + 1, 'mode', p_mode, 'selected', p_selected, 'enabled', p_enabled));
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.autospy_appearance_save(integer, text, text, text[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_appearance_save(integer, text, text, text[], uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
