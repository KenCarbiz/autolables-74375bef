-- Proposed: durable Demo Studio campaigns. NOT a production migration.
-- Backend contract for the parent Studio lane; it wires routes after review.
--
-- A campaign is one prospect demo an administrator can leave and reopen: the
-- prospect's directory identity (frozen at save), competitor selection, the
-- sample/live disclosure, the bound immutable snapshot, an email DRAFT, a
-- version and a status. Every save is optimistic (expected version), writes
-- one append-only revision row with the acting administrator, and never sends
-- anything: email_state has no "sent" value here.
--
-- Rules the functions enforce:
-- * The prospect and every competitor must be stored autospy_directory rows.
--   The identity copied in is exactly that row; nothing is typed in.
-- * Disclosure is derived from the bound snapshot (snapshot.sample), never
--   from the caller. Without a snapshot the campaign is a sample.
-- * ready needs a snapshot, a prospect and at least one competitor.
-- * archived is terminal and revokes the campaign's open private links.
-- * At most 10 competitors (the certified maximum).
-- Tables are service-role only, like the existing Studio tables; the edge
-- function re-checks has_role(uid,'admin') before every call and passes the
-- authenticated user id as p_actor.

CREATE TABLE IF NOT EXISTS public.autospy_studio_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  demo_id text NOT NULL UNIQUE CHECK (demo_id ~ '^demo-[0-9a-f]{32}$'),
  version integer NOT NULL CHECK (version >= 1),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready', 'archived')),
  prospect_directory_id text NOT NULL,
  prospect jsonb NOT NULL,
  oem text NOT NULL CHECK (oem ~ '^[A-Z][A-Z0-9 -]{1,39}$'),
  competitor_ids text[] NOT NULL DEFAULT '{}' CHECK (cardinality(competitor_ids) <= 10),
  disclosure text NOT NULL DEFAULT 'sample' CHECK (disclosure IN ('sample', 'live')),
  snapshot_id text REFERENCES public.autospy_studio_snapshots(id),
  snapshot_fingerprint text,
  email_state text NOT NULL DEFAULT 'none' CHECK (email_state IN ('none', 'draft')),
  email_draft jsonb,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT autospy_studio_campaigns_snapshot_ck CHECK ((snapshot_id IS NULL) = (snapshot_fingerprint IS NULL)),
  CONSTRAINT autospy_studio_campaigns_ready_ck CHECK (status <> 'ready' OR (snapshot_id IS NOT NULL AND cardinality(competitor_ids) >= 1)),
  CONSTRAINT autospy_studio_campaigns_email_ck CHECK ((email_state = 'draft') = (email_draft IS NOT NULL)),
  CONSTRAINT autospy_studio_campaigns_archive_ck CHECK ((status = 'archived') = (archived_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS autospy_studio_campaigns_updated_idx ON public.autospy_studio_campaigns (updated_at DESC, id);

CREATE TABLE IF NOT EXISTS public.autospy_studio_campaign_revisions (
  campaign_id uuid NOT NULL REFERENCES public.autospy_studio_campaigns(id),
  version integer NOT NULL,
  actor uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  change jsonb NOT NULL,
  PRIMARY KEY (campaign_id, version)
);

CREATE OR REPLACE FUNCTION public.autospy_studio_campaign_revisions_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'autospy_studio_campaign_revisions is append-only' USING ERRCODE = '55000';
END $$;
DROP TRIGGER IF EXISTS autospy_studio_campaign_revisions_append_only ON public.autospy_studio_campaign_revisions;
CREATE TRIGGER autospy_studio_campaign_revisions_append_only BEFORE UPDATE OR DELETE ON public.autospy_studio_campaign_revisions
  FOR EACH ROW EXECUTE FUNCTION public.autospy_studio_campaign_revisions_append_only();

ALTER TABLE public.autospy_studio_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_studio_campaign_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_studio_campaigns, public.autospy_studio_campaign_revisions FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.autospy_studio_campaign_view_candidate(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', c.id, 'demoId', c.demo_id, 'version', c.version, 'status', c.status,
    'prospect', c.prospect, 'oem', c.oem, 'competitorIds', to_jsonb(c.competitor_ids),
    'disclosure', c.disclosure, 'snapshotId', c.snapshot_id, 'snapshotFingerprint', c.snapshot_fingerprint,
    'emailState', c.email_state, 'emailDraft', c.email_draft,
    'createdAt', c.created_at, 'updatedAt', c.updated_at, 'archivedAt', c.archived_at,
    'links', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'snapshotId', l.snapshot_id, 'label', l.label,
        'createdAt', l.created_at, 'expiresAt', l.expires_at, 'revokedAt', l.revoked_at) ORDER BY l.created_at DESC)
      FROM public.autospy_studio_links l WHERE l.demo_id = c.demo_id), '[]'::jsonb))
  FROM public.autospy_studio_campaigns c WHERE c.id = p_id
$$;

CREATE OR REPLACE FUNCTION public.autospy_studio_campaign_save_candidate(
  p_actor uuid, p_campaign uuid, p_expected_version integer, p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  allowed constant text[] := ARRAY['prospectDirectoryId', 'oem', 'competitorIds', 'snapshotId', 'emailDraft', 'status'];
  c public.autospy_studio_campaigns%ROWTYPE;
  d public.autospy_directory%ROWTYPE;
  k text;
  ids text[];
  snap record;
  next_status text;
  creating boolean := p_campaign IS NULL;
BEGIN
  IF p_actor IS NULL THEN RAISE EXCEPTION 'actor_required' USING ERRCODE = '42501'; END IF;
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN RAISE EXCEPTION 'invalid_patch' USING ERRCODE = '22023'; END IF;
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    IF NOT k = ANY(allowed) THEN RAISE EXCEPTION 'invalid_patch' USING ERRCODE = '22023', DETAIL = k; END IF;
  END LOOP;

  IF creating THEN
    IF p_expected_version IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'version_conflict' USING ERRCODE = '40001'; END IF;
    IF NOT (p_patch ? 'prospectDirectoryId' AND p_patch ? 'oem') THEN RAISE EXCEPTION 'prospect_required' USING ERRCODE = '22023'; END IF;
    c.id := gen_random_uuid();
    c.demo_id := 'demo-' || replace(gen_random_uuid()::text, '-', '');
    c.version := 0; c.status := 'draft'; c.competitor_ids := '{}'; c.disclosure := 'sample'; c.email_state := 'none';
    c.created_by := p_actor; c.created_at := now();
  ELSE
    SELECT * INTO c FROM public.autospy_studio_campaigns WHERE id = p_campaign FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'campaign_not_found' USING ERRCODE = 'P0002'; END IF;
    IF c.version IS DISTINCT FROM p_expected_version THEN RAISE EXCEPTION 'version_conflict' USING ERRCODE = '40001'; END IF;
    IF c.status = 'archived' THEN RAISE EXCEPTION 'campaign_archived' USING ERRCODE = '55000'; END IF;
  END IF;

  IF p_patch ? 'oem' THEN
    c.oem := upper(btrim(p_patch->>'oem'));
    IF c.oem IS NULL OR c.oem !~ '^[A-Z][A-Z0-9 -]{1,39}$' THEN RAISE EXCEPTION 'invalid_oem' USING ERRCODE = '22023'; END IF;
  END IF;

  IF p_patch ? 'prospectDirectoryId' THEN
    SELECT * INTO d FROM public.autospy_directory WHERE id = p_patch->>'prospectDirectoryId';
    IF NOT FOUND THEN RAISE EXCEPTION 'unknown_dealer' USING ERRCODE = '22023'; END IF;
    c.prospect_directory_id := d.id;
    c.prospect := jsonb_build_object('directoryId', d.id, 'provider', d.provider, 'providerDealerId', d.provider_dealer_id,
      'name', d.name, 'address', d.address, 'city', d.city, 'state', d.state, 'zip', d.zip, 'domain', d.domain,
      'franchises', to_jsonb(d.franchises), 'lat', d.lat, 'lng', d.lng, 'coverage', d.coverage, 'refreshedAt', d.refreshed_at);
  END IF;

  IF p_patch ? 'competitorIds' THEN
    IF jsonb_typeof(p_patch->'competitorIds') <> 'array' THEN RAISE EXCEPTION 'invalid_patch' USING ERRCODE = '22023'; END IF;
    SELECT coalesce(array_agg(v ORDER BY o), '{}') INTO ids FROM jsonb_array_elements_text(p_patch->'competitorIds') WITH ORDINALITY AS e(v, o);
    IF cardinality(ids) > 10 THEN RAISE EXCEPTION 'too_many_competitors' USING ERRCODE = '22023'; END IF;
    IF (SELECT count(DISTINCT v) FROM unnest(ids) v) <> cardinality(ids) THEN RAISE EXCEPTION 'duplicate_competitor' USING ERRCODE = '22023'; END IF;
    c.competitor_ids := ids;
  END IF;
  IF c.prospect_directory_id = ANY(c.competitor_ids) THEN RAISE EXCEPTION 'own_rooftop' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(c.competitor_ids) v WHERE NOT EXISTS (SELECT 1 FROM public.autospy_directory x WHERE x.id = v)) THEN
    RAISE EXCEPTION 'unknown_dealer' USING ERRCODE = '22023';
  END IF;

  IF p_patch ? 'snapshotId' THEN
    IF p_patch->'snapshotId' = 'null'::jsonb THEN
      c.snapshot_id := NULL; c.snapshot_fingerprint := NULL;
    ELSE
      SELECT s.id, s.fingerprint, s.body INTO snap FROM public.autospy_studio_snapshots s WHERE s.id = p_patch->>'snapshotId';
      IF NOT FOUND THEN RAISE EXCEPTION 'snapshot_not_found' USING ERRCODE = '22023'; END IF;
      IF snap.body->'dealer'->>'id' IS DISTINCT FROM c.prospect_directory_id THEN RAISE EXCEPTION 'snapshot_prospect_mismatch' USING ERRCODE = '22023'; END IF;
      c.snapshot_id := snap.id; c.snapshot_fingerprint := snap.fingerprint;
    END IF;
  END IF;
  -- A prospect change after binding would leave a snapshot of another dealer.
  IF c.snapshot_id IS NOT NULL AND (SELECT s.body->'dealer'->>'id' FROM public.autospy_studio_snapshots s WHERE s.id = c.snapshot_id) IS DISTINCT FROM c.prospect_directory_id THEN
    RAISE EXCEPTION 'snapshot_prospect_mismatch' USING ERRCODE = '22023';
  END IF;
  c.disclosure := CASE WHEN c.snapshot_id IS NOT NULL
    AND (SELECT s.body->'sample' FROM public.autospy_studio_snapshots s WHERE s.id = c.snapshot_id) = 'false'::jsonb
    THEN 'live' ELSE 'sample' END;

  IF p_patch ? 'emailDraft' THEN
    IF p_patch->'emailDraft' = 'null'::jsonb THEN
      c.email_draft := NULL; c.email_state := 'none';
    ELSIF jsonb_typeof(p_patch->'emailDraft') = 'object'
      AND (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(p_patch->'emailDraft') x) = ARRAY['body', 'subject']
      AND jsonb_typeof(p_patch->'emailDraft'->'subject') = 'string' AND jsonb_typeof(p_patch->'emailDraft'->'body') = 'string'
      AND char_length(p_patch->'emailDraft'->>'subject') BETWEEN 1 AND 150
      AND char_length(p_patch->'emailDraft'->>'body') BETWEEN 1 AND 5000 THEN
      c.email_draft := p_patch->'emailDraft'; c.email_state := 'draft';
    ELSE
      RAISE EXCEPTION 'invalid_email_draft' USING ERRCODE = '22023';
    END IF;
  END IF;

  next_status := coalesce(p_patch->>'status', c.status);
  IF next_status NOT IN ('draft', 'ready', 'archived') THEN RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023'; END IF;
  IF creating AND next_status = 'archived' THEN RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023'; END IF;
  IF next_status = 'ready' AND (c.snapshot_id IS NULL OR cardinality(c.competitor_ids) < 1) THEN
    RAISE EXCEPTION 'campaign_incomplete' USING ERRCODE = '22023';
  END IF;
  c.status := next_status;
  IF next_status = 'archived' THEN
    c.archived_at := now();
    UPDATE public.autospy_studio_links SET revoked_at = now(), revoked_by = p_actor WHERE demo_id = c.demo_id AND revoked_at IS NULL;
  END IF;

  c.version := c.version + 1; c.updated_by := p_actor; c.updated_at := now();
  IF creating THEN
    INSERT INTO public.autospy_studio_campaigns SELECT c.*;
  ELSE
    UPDATE public.autospy_studio_campaigns SET version = c.version, status = c.status, prospect_directory_id = c.prospect_directory_id,
      prospect = c.prospect, oem = c.oem, competitor_ids = c.competitor_ids, disclosure = c.disclosure, snapshot_id = c.snapshot_id,
      snapshot_fingerprint = c.snapshot_fingerprint, email_state = c.email_state, email_draft = c.email_draft,
      updated_by = c.updated_by, updated_at = c.updated_at, archived_at = c.archived_at
    WHERE id = c.id;
  END IF;
  INSERT INTO public.autospy_studio_campaign_revisions (campaign_id, version, actor, change) VALUES (c.id, c.version, p_actor, p_patch);
  RETURN public.autospy_studio_campaign_view_candidate(c.id);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_studio_campaign_get_candidate(p_actor uuid, p_campaign uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN p_actor IS NULL THEN NULL ELSE public.autospy_studio_campaign_view_candidate(p_campaign) END
$$;

CREATE OR REPLACE FUNCTION public.autospy_studio_campaign_list_candidate(p_actor uuid, p_include_archived boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN p_actor IS NULL THEN NULL ELSE coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'demoId', c.demo_id, 'version', c.version, 'status', c.status,
      'prospectName', c.prospect->>'name', 'oem', c.oem, 'competitorCount', cardinality(c.competitor_ids),
      'disclosure', c.disclosure, 'emailState', c.email_state, 'updatedAt', c.updated_at) ORDER BY c.updated_at DESC, c.id)
    FROM (SELECT * FROM public.autospy_studio_campaigns WHERE p_include_archived OR status <> 'archived'
          ORDER BY updated_at DESC, id LIMIT 200) c), '[]'::jsonb) END
$$;

REVOKE ALL ON FUNCTION public.autospy_studio_campaign_revisions_append_only() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.autospy_studio_campaign_view_candidate(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autospy_studio_campaign_save_candidate(uuid, uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.autospy_studio_campaign_get_candidate(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.autospy_studio_campaign_list_candidate(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_studio_campaign_save_candidate(uuid, uuid, integer, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.autospy_studio_campaign_get_candidate(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.autospy_studio_campaign_list_candidate(uuid, boolean) TO service_role;
NOTIFY pgrst, 'reload schema';
