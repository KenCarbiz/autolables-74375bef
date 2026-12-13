-- Scratch checks for supabase/proposed/autospy_studio_campaigns.sql.
-- Run after the base chain and the proposal. Rolls back everything it writes.
BEGIN;
DO $$
DECLARE
  admin uuid := 'a0000000-0000-0000-0000-00000000c0a1';
  r jsonb; cid uuid; v int; n int;
  ok int := 0;
  PROCEDURE_FAIL text;
BEGIN
  INSERT INTO public.autospy_directory (id, provider, provider_dealer_id, name, address, city, state, zip, franchises, lat, lng, coverage) VALUES
    ('sc-home', 'marketcheck', 'h1', 'Scranton Chevrolet of Norwich', '1 Main St', 'Norwich', 'CT', '06360', '{CHEVROLET}', 41.52, -72.07, 'available'),
    ('sc-r1', 'marketcheck', 'r1', 'Rival One Chevrolet', '2 Main St', 'Norwich', 'CT', '06360', '{CHEVROLET}', 41.53, -72.07, 'available'),
    ('sc-r2', 'marketcheck', 'r2', 'Rival Two Chevrolet', '3 Main St', 'Groton', 'CT', '06340', '{CHEVROLET}', 41.35, -72.07, 'pending'),
    ('sc-other', 'marketcheck', 'o1', 'Other Dealer', '4 Main St', 'Hartford', 'CT', '06103', '{FORD}', 41.76, -72.68, 'available');
  INSERT INTO public.autospy_studio_snapshots (id, fingerprint, body) VALUES
    ('snap-sample', 'fp-sample', '{"dealer":{"id":"sc-home"},"sample":true}'),
    ('snap-live', 'fp-live', '{"dealer":{"id":"sc-home"},"sample":false}'),
    ('snap-other', 'fp-other', '{"dealer":{"id":"sc-other"},"sample":false}');

  -- create
  r := public.autospy_studio_campaign_save_candidate(admin, NULL, 0, '{"prospectDirectoryId":"sc-home","oem":"chevrolet"}');
  cid := (r->>'id')::uuid;
  ASSERT r->>'version' = '1' AND r->>'status' = 'draft' AND r->>'disclosure' = 'sample' AND r->>'oem' = 'CHEVROLET', 'create draft';
  ASSERT r->'prospect'->>'name' = 'Scranton Chevrolet of Norwich' AND r->'prospect'->>'providerDealerId' = 'h1', 'identity copied from directory';
  ASSERT r->>'demoId' ~ '^demo-[0-9a-f]{32}$', 'server demo id'; ok := ok + 3;

  -- refusals
  FOR PROCEDURE_FAIL IN SELECT unnest(ARRAY[
    format('SELECT public.autospy_studio_campaign_save_candidate(%L, NULL, 0, %L)', admin, '{"prospectDirectoryId":"nope","oem":"CHEVROLET"}'),
    format('SELECT public.autospy_studio_campaign_save_candidate(%L, NULL, 1, %L)', admin, '{"prospectDirectoryId":"sc-home","oem":"CHEVROLET"}'),
    format('SELECT public.autospy_studio_campaign_save_candidate(%L, NULL, 0, %L)', admin, '{"prospectDirectoryId":"sc-home","oem":"CHEVROLET","name":"Typed In"}'),
    format('SELECT public.autospy_studio_campaign_save_candidate(%L, %L, 0, %L)', admin, cid, '{"status":"ready"}'),
    format('SELECT public.autospy_studio_campaign_save_candidate(%L, %L, 1, %L)', admin, cid, '{"competitorIds":["sc-home"]}'),
    format('SELECT public.autospy_studio_campaign_save_candidate(%L, %L, 1, %L)', admin, cid, '{"competitorIds":["sc-r1","sc-r1"]}'),
    format('SELECT public.autospy_studio_campaign_save_candidate(%L, %L, 1, %L)', admin, cid, '{"competitorIds":["ghost"]}'),
    format('SELECT public.autospy_studio_campaign_save_candidate(%L, %L, 1, %L)', admin, cid, '{"competitorIds":["a","b","c","d","e","f","g","h","i","j","k"]}'),
    format('SELECT public.autospy_studio_campaign_save_candidate(%L, %L, 1, %L)', admin, cid, '{"snapshotId":"snap-other"}'),
    format('SELECT public.autospy_studio_campaign_save_candidate(%L, %L, 1, %L)', admin, cid, '{"snapshotId":"missing"}'),
    format('SELECT public.autospy_studio_campaign_save_candidate(%L, %L, 1, %L)', admin, cid, '{"status":"ready"}'),
    format('SELECT public.autospy_studio_campaign_save_candidate(%L, %L, 1, %L)', admin, cid, '{"emailDraft":{"subject":"x","body":"y","sendNow":true}}'),
    format('SELECT public.autospy_studio_campaign_save_candidate(%L, %L, 1, %L)', admin, cid, '{"status":"sent"}'),
    format('SELECT public.autospy_studio_campaign_save_candidate(%L, %L, 1, %L)', admin, cid, '{"disclosure":"live"}'),
    format('SELECT public.autospy_studio_campaign_save_candidate(NULL, %L, 1, %L)', cid, '{"status":"draft"}')
  ]) LOOP
    BEGIN
      EXECUTE PROCEDURE_FAIL;
      RAISE EXCEPTION 'expected refusal: %', PROCEDURE_FAIL;
    EXCEPTION WHEN raise_exception THEN RAISE; WHEN OTHERS THEN ok := ok + 1;
    END;
  END LOOP;
  ASSERT (SELECT version FROM public.autospy_studio_campaigns WHERE autospy_studio_campaigns.id = cid) = 1, 'refusals changed nothing';

  -- competitors, sample snapshot, email draft
  r := public.autospy_studio_campaign_save_candidate(admin, cid, 1, '{"competitorIds":["sc-r1","sc-r2"],"snapshotId":"snap-sample","emailDraft":{"subject":"Your market","body":"Draft body"}}');
  ASSERT r->>'version' = '2' AND r->>'disclosure' = 'sample' AND r->>'emailState' = 'draft' AND r->>'snapshotFingerprint' = 'fp-sample', 'sample bound'; ok := ok + 1;
  -- disclosure follows the snapshot, never the caller
  r := public.autospy_studio_campaign_save_candidate(admin, cid, 2, '{"snapshotId":"snap-live","status":"ready"}');
  ASSERT r->>'disclosure' = 'live' AND r->>'status' = 'ready' AND r->>'version' = '3', 'live only from a live snapshot'; ok := ok + 1;
  -- a prospect change with a bound snapshot of the old dealer is refused
  BEGIN
    PERFORM public.autospy_studio_campaign_save_candidate(admin, cid, 3, '{"prospectDirectoryId":"sc-other"}');
    RAISE EXCEPTION 'expected snapshot_prospect_mismatch';
  EXCEPTION WHEN raise_exception THEN RAISE; WHEN OTHERS THEN ASSERT SQLERRM = 'snapshot_prospect_mismatch', SQLERRM; ok := ok + 1;
  END;
  -- stale version
  BEGIN
    PERFORM public.autospy_studio_campaign_save_candidate(admin, cid, 2, '{"status":"draft"}');
    RAISE EXCEPTION 'expected version_conflict';
  EXCEPTION WHEN raise_exception THEN RAISE; WHEN OTHERS THEN ASSERT SQLERRM = 'version_conflict', SQLERRM; ok := ok + 1;
  END;

  -- reopen across sessions
  r := public.autospy_studio_campaign_get_candidate(admin, cid);
  ASSERT r->'competitorIds' = '["sc-r1","sc-r2"]'::jsonb AND r->'emailDraft'->>'subject' = 'Your market', 'reopen'; ok := ok + 1;
  ASSERT jsonb_array_length(public.autospy_studio_campaign_list_candidate(admin, false)) = 1, 'listed'; ok := ok + 1;
  ASSERT public.autospy_studio_campaign_get_candidate(NULL, cid) IS NULL, 'no actor no read'; ok := ok + 1;

  -- archive revokes open links and is terminal
  INSERT INTO public.autospy_studio_links (snapshot_id, demo_id, token_hash, expires_at)
    VALUES ('snap-live', r->>'demoId', repeat('a', 64), now() + interval '7 days'),
           ('snap-live', r->>'demoId', repeat('b', 64), now() + interval '7 days');
  UPDATE public.autospy_studio_links SET revoked_at = now() - interval '1 day' WHERE token_hash = repeat('b', 64);
  r := public.autospy_studio_campaign_save_candidate(admin, cid, 3, '{"status":"archived"}');
  ASSERT r->>'status' = 'archived' AND r->>'archivedAt' IS NOT NULL, 'archived'; ok := ok + 1;
  ASSERT (SELECT count(*) FROM public.autospy_studio_links WHERE demo_id = r->>'demoId' AND revoked_at IS NULL) = 0, 'links revoked';
  ASSERT (SELECT revoked_by FROM public.autospy_studio_links WHERE token_hash = repeat('a', 64)) = admin, 'revoked by actor';
  ASSERT (SELECT revoked_at < now() - interval '1 hour' FROM public.autospy_studio_links WHERE token_hash = repeat('b', 64)), 'earlier revocation kept'; ok := ok + 3;
  BEGIN
    PERFORM public.autospy_studio_campaign_save_candidate(admin, cid, 4, '{"status":"draft"}');
    RAISE EXCEPTION 'expected campaign_archived';
  EXCEPTION WHEN raise_exception THEN RAISE; WHEN OTHERS THEN ASSERT SQLERRM = 'campaign_archived', SQLERRM; ok := ok + 1;
  END;
  ASSERT jsonb_array_length(public.autospy_studio_campaign_list_candidate(admin, false)) = 0, 'archived hidden';
  ASSERT jsonb_array_length(public.autospy_studio_campaign_list_candidate(admin, true)) = 1, 'archived listed on request'; ok := ok + 2;

  -- revisions: one per accepted save, with actor and patch, append-only
  SELECT count(*), max(version) INTO n, v FROM public.autospy_studio_campaign_revisions WHERE campaign_id = cid;
  ASSERT n = 4 AND v = 4, format('revisions %s/%s', n, v);
  ASSERT NOT EXISTS (SELECT 1 FROM public.autospy_studio_campaign_revisions WHERE campaign_id = cid AND actor <> admin), 'actor recorded'; ok := ok + 2;
  BEGIN
    UPDATE public.autospy_studio_campaign_revisions SET change = '{}' WHERE campaign_id = cid;
    RAISE EXCEPTION 'expected append-only';
  EXCEPTION WHEN raise_exception THEN RAISE; WHEN OTHERS THEN ok := ok + 1;
  END;

  -- privileges
  ASSERT NOT has_table_privilege('authenticated', 'public.autospy_studio_campaigns', 'SELECT')
     AND NOT has_table_privilege('anon', 'public.autospy_studio_campaign_revisions', 'SELECT'), 'no client table access';
  ASSERT NOT has_function_privilege('authenticated', 'public.autospy_studio_campaign_save_candidate(uuid,uuid,integer,jsonb)', 'EXECUTE')
     AND has_function_privilege('service_role', 'public.autospy_studio_campaign_save_candidate(uuid,uuid,integer,jsonb)', 'EXECUTE')
     AND NOT has_function_privilege('service_role', 'public.autospy_studio_campaign_view_candidate(uuid)', 'EXECUTE'), 'service-only entry'; ok := ok + 2;
  RAISE NOTICE 'ok studio campaigns % checks', ok;
END $$;
ROLLBACK;
