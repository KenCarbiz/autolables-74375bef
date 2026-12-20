-- Proposed demo-to-onboarding intake. No tenant, membership, entitlement, feed,
-- provider, notification or schedule is created. Review/install separately.
-- Dependency: 20261211200000_autospy_studio.sql and the existing has_role helper.
BEGIN;

CREATE TABLE IF NOT EXISTS public.autospy_studio_onboarding_requests_candidate (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  command_id uuid NOT NULL UNIQUE,
  link_id uuid NOT NULL REFERENCES public.autospy_studio_links(id),
  snapshot_id text NOT NULL REFERENCES public.autospy_studio_snapshots(id),
  demo_id text NOT NULL,
  prospect_dealer_id text NOT NULL,
  dealer_name text NOT NULL,
  oem text NOT NULL,
  competitor_ids jsonb NOT NULL CHECK (jsonb_typeof(competitor_ids) = 'array'),
  sample boolean NOT NULL,
  contact_name text NOT NULL CHECK (char_length(contact_name) BETWEEN 1 AND 100),
  contact_email text NOT NULL CHECK (char_length(contact_email) BETWEEN 3 AND 254),
  contact_role text NOT NULL CHECK (char_length(contact_role) BETWEEN 1 AND 100),
  consent boolean NOT NULL CHECK (consent),
  state text NOT NULL DEFAULT 'verification_pending' CHECK (state = 'verification_pending'),
  canonical_request jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  retain_until timestamptz NOT NULL DEFAULT clock_timestamp() + interval '30 days'
);
CREATE INDEX IF NOT EXISTS autospy_studio_onboarding_demo_candidate_idx
  ON public.autospy_studio_onboarding_requests_candidate(demo_id, created_at DESC);
ALTER TABLE public.autospy_studio_onboarding_requests_candidate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_studio_onboarding_requests_candidate FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.autospy_studio_onboarding_request_candidate(
  p_token_hash text, p_command uuid, p_name text, p_email text, p_role text, p_consent boolean
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  l public.autospy_studio_links%ROWTYPE;
  s jsonb;
  previous public.autospy_studio_onboarding_requests_candidate%ROWTYPE;
  canonical jsonb;
  competitor_ids jsonb;
  request_id uuid;
  actual_now timestamptz;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_command IS NULL
    OR p_consent IS DISTINCT FROM true OR p_name IS NULL OR p_role IS NULL OR p_email IS NULL
    OR p_name <> btrim(p_name) OR p_role <> btrim(p_role) OR p_email <> lower(btrim(p_email))
    OR char_length(p_name) NOT BETWEEN 1 AND 100 OR char_length(p_role) NOT BETWEEN 1 AND 100
    OR char_length(p_email) NOT BETWEEN 3 AND 254 OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    OR p_name ~ '[[:cntrl:]]' OR p_role ~ '[[:cntrl:]]' OR p_email ~ '[[:cntrl:]]'
  THEN RETURN NULL; END IF;
  -- Stable lock order serializes command replay and per-link quota with revocation.
  PERFORM pg_advisory_xact_lock(hashtextextended('autospy:studio:onboarding:' || p_command::text, 0));
  SELECT * INTO l FROM public.autospy_studio_links WHERE token_hash=p_token_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT body INTO s FROM public.autospy_studio_snapshots WHERE id=l.snapshot_id FOR SHARE;
  actual_now := clock_timestamp();
  IF s IS NULL OR l.revoked_at IS NOT NULL OR l.expires_at <= actual_now
    OR s->>'schema' IS DISTINCT FROM 'autospy-studio/1' OR s->>'id' IS DISTINCT FROM l.snapshot_id
    OR jsonb_typeof(s->'sample') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(s->'dealer') IS DISTINCT FROM 'object'
    OR jsonb_typeof(s->'competitors') IS DISTINCT FROM 'array'
  THEN RETURN NULL; END IF;
  IF jsonb_typeof(s#>'{dealer,id}') IS DISTINCT FROM 'string'
    OR jsonb_typeof(s#>'{dealer,name}') IS DISTINCT FROM 'string'
    OR jsonb_typeof(s#>'{dealer,oem}') IS DISTINCT FROM 'string'
    OR char_length(coalesce(s#>>'{dealer,id}','')) NOT BETWEEN 1 AND 100
    OR char_length(coalesce(s#>>'{dealer,name}','')) NOT BETWEEN 1 AND 200
    OR char_length(coalesce(s#>>'{dealer,oem}','')) NOT BETWEEN 1 AND 50
    OR jsonb_array_length(s->'competitors') > 10
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(s->'competitors') c
      WHERE jsonb_typeof(c->'id') IS DISTINCT FROM 'string' OR char_length(coalesce(c->>'id','')) NOT BETWEEN 1 AND 100)
  THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(c->'id' ORDER BY ord),'[]'::jsonb) INTO competitor_ids
    FROM jsonb_array_elements(s->'competitors') WITH ORDINALITY AS item(c,ord);
  canonical := jsonb_build_object('linkId',l.id,'snapshotId',l.snapshot_id,
    'name',p_name,'email',p_email,'role',p_role,'consent',true);
  SELECT * INTO previous FROM public.autospy_studio_onboarding_requests_candidate WHERE command_id=p_command;
  IF FOUND THEN
    IF previous.canonical_request IS DISTINCT FROM canonical OR previous.retain_until <= actual_now
      THEN RETURN jsonb_build_object('error','command_conflict'); END IF;
    RETURN jsonb_build_object('requestId',previous.id,'state','verification_pending','replayed',true);
  END IF;
  IF (SELECT count(*) FROM public.autospy_studio_onboarding_requests_candidate
      WHERE link_id=l.id AND retain_until>actual_now) >= 20
    THEN RETURN jsonb_build_object('error','request_limit'); END IF;
  -- Revalidate the actual wall clock immediately before recording the request.
  actual_now := clock_timestamp();
  IF l.expires_at <= actual_now THEN RETURN NULL; END IF;
  INSERT INTO public.autospy_studio_onboarding_requests_candidate
    (command_id,link_id,snapshot_id,demo_id,prospect_dealer_id,dealer_name,oem,competitor_ids,sample,
      contact_name,contact_email,contact_role,consent,canonical_request,created_at,retain_until)
    VALUES (p_command,l.id,l.snapshot_id,l.demo_id,s#>>'{dealer,id}',s#>>'{dealer,name}',s#>>'{dealer,oem}',competitor_ids,
      (s->>'sample')::boolean,p_name,p_email,p_role,true,canonical,actual_now,actual_now+interval '30 days') RETURNING id INTO request_id;
  RETURN jsonb_build_object('requestId',request_id,'state','verification_pending','replayed',false);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_studio_onboarding_list_candidate(p_actor uuid,p_demo text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_actor IS NULL OR public.has_role(p_actor,'admin') IS DISTINCT FROM true
    OR (p_demo IS NOT NULL AND char_length(p_demo) NOT BETWEEN 1 AND 80) THEN RETURN NULL; END IF;
  RETURN (SELECT coalesce(jsonb_agg(x.body ORDER BY x.created_at DESC,x.id),'[]'::jsonb) FROM (
    SELECT id,created_at,jsonb_build_object('requestId',id,'submittedAt',created_at,'dealerName',dealer_name,
      'contactName',contact_name,'email',contact_email,'role',contact_role,'sample',sample,'state',state) AS body
    FROM public.autospy_studio_onboarding_requests_candidate
    WHERE (p_demo IS NULL OR demo_id=p_demo) AND retain_until>clock_timestamp() ORDER BY created_at DESC,id LIMIT 50
  ) x);
END $$;

-- Owner-only maintenance; a hosted retention schedule must be separately installed.
CREATE OR REPLACE FUNCTION public.autospy_studio_onboarding_purge_candidate()
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE affected integer;
BEGIN
  WITH expired AS (SELECT id FROM public.autospy_studio_onboarding_requests_candidate
    WHERE retain_until<=clock_timestamp() ORDER BY retain_until LIMIT 1000 FOR UPDATE SKIP LOCKED)
  DELETE FROM public.autospy_studio_onboarding_requests_candidate r USING expired e WHERE r.id=e.id;
  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END $$;

REVOKE ALL ON FUNCTION public.autospy_studio_onboarding_request_candidate(text,uuid,text,text,text,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.autospy_studio_onboarding_list_candidate(uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.autospy_studio_onboarding_purge_candidate()
  FROM PUBLIC,anon,authenticated,service_role;
-- Proposed minimal server RPC grant, with no direct table privileges. This file is
-- outside migrations and is not applied by CI/deployment to any hosted project.
GRANT EXECUTE ON FUNCTION public.autospy_studio_onboarding_request_candidate(text,uuid,text,text,text,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.autospy_studio_onboarding_list_candidate(uuid,text) TO service_role;
COMMIT;
