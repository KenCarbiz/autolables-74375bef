-- Behaviour of 20261207060000_autofilm_mpi_inbound.sql.
-- Each block raises on failure; the runner stops at the first error.
INSERT INTO public.tenants VALUES ('00000000-0000-0000-0000-0000000000a1', 'Store A'), ('00000000-0000-0000-0000-0000000000b1', 'Store B');
INSERT INTO public.dealer_profiles VALUES ('00000000-0000-0000-0000-0000000000a1', '{"autofilm_mpi_public": true}'), ('00000000-0000-0000-0000-0000000000b1', '{}');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b9', 'used_car_manager');
GRANT SELECT ON public.tenant_members TO authenticated;
INSERT INTO public.vehicles (vin) VALUES ('VIN00000000000001'), ('VIN00000000000002');
INSERT INTO public.vehicle_listings (tenant_id, vin, slug) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'a-one'),
  ('00000000-0000-0000-0000-0000000000b1', 'VIN00000000000002', 'b-two');
SET session_replication_role = replica;
DELETE FROM public.vehicle_instances;
INSERT INTO public.vehicle_instances (id, tenant_id, vin) VALUES ('e1000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001');
SET session_replication_role = origin;

CREATE FUNCTION pg_temp.err(q text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE q; RETURN 'ok'; EXCEPTION WHEN others THEN RETURN SQLERRM; END $$;
CREATE FUNCTION pg_temp.svc() RETURNS void LANGUAGE sql AS $$ SELECT set_config('test.uid', '', false), set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
CREATE FUNCTION pg_temp.view(extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('watchUrl', 'https://autofilm.video/w/abc', 'recordedAt', '2026-12-05T15:00:00Z', 'showCaptions', true,
    'chapters', jsonb_build_array(
      jsonb_build_object('id', 'c2', 'title', 'Brake pads 4 mm', 'startSeconds', 42, 'kind', 'recommended_work', 'completedAt', null),
      jsonb_build_object('id', 'c1', 'title', 'Tires measured', 'startSeconds', 5, 'kind', 'inspection_finding', 'completedAt', null))) || extra $$;
CREATE FUNCTION pg_temp.ing(ev text, typ text, t text, vin text, insp text, at timestamptz, v jsonb, exp timestamptz DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.autofilm_mpi_ingest(ev, typ, t::uuid, vin, insp, at, v, now() - interval '1 day', exp) $$;

DO $$
DECLARE r jsonb; p jsonb;
BEGIN
  PERFORM set_config('test.uid', '00000000-0000-0000-0000-0000000000b9', false);
  IF pg_temp.err($q$SELECT pg_temp.ing('e0', 'mpi.published', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'i1', now(), pg_temp.view())$q$) <> 'not_authorized'
    THEN RAISE EXCEPTION 'FAILED a signed-in member can ingest'; END IF;
  PERFORM pg_temp.svc();
  r := pg_temp.ing('e1', 'mpi.published', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'i1', now() - interval '1 hour',
                   pg_temp.view('{"playback_id": "secret", "customer": {"name": "x"}}'));
  IF r->>'outcome' <> 'published' THEN RAISE EXCEPTION 'FAILED publish: %', r; END IF;
  p := public.autofilm_mpi_public('a-one');
  IF p IS NULL OR p::text ~* 'playback|customer|secret' OR p->'chapters'->0->>'id' <> 'c1' THEN RAISE EXCEPTION 'FAILED public view: %', p; END IF;
  RAISE NOTICE 'ok  operator only; stored view is allowlisted (extra keys dropped) and chapters in video order';
  r := pg_temp.ing('e1', 'mpi.published', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'i1', now() - interval '1 hour', pg_temp.view());
  IF r->>'outcome' <> 'published' OR (r->>'duplicate')::boolean IS NOT TRUE OR (SELECT count(*) FROM public.autofilm_mpi_events) <> 1
    THEN RAISE EXCEPTION 'FAILED retry not idempotent: %', r; END IF;
  r := pg_temp.ing('e1', 'mpi.published', '00000000-0000-0000-0000-0000000000b1', 'VIN00000000000002', 'i9', now(), pg_temp.view());
  IF r->>'outcome' <> 'event_id_reused' THEN RAISE EXCEPTION 'FAILED event id reused across tenants: %', r; END IF;
  RAISE NOTICE 'ok  retries return the first outcome; an event id cannot be replayed against another tenant';
  r := pg_temp.ing('e2', 'mpi.published', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000002', 'i2', now(), pg_temp.view());
  IF r->>'outcome' <> 'rejected_vin_not_in_tenant' THEN RAISE EXCEPTION 'FAILED cross-tenant VIN: %', r; END IF;
  r := pg_temp.ing('e3', 'mpi.published', '00000000-0000-0000-0000-0000000000b1', 'VIN00000000000002', 'i3', now(), pg_temp.view());
  IF r->>'outcome' <> 'rejected_dealer_not_enabled' THEN RAISE EXCEPTION 'FAILED dealer switch: %', r; END IF;
  r := pg_temp.ing('e4', 'mpi.published', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'i4', now(), pg_temp.view(), now() - interval '1 minute');
  IF r->>'outcome' <> 'rejected_expired' THEN RAISE EXCEPTION 'FAILED expired video accepted: %', r; END IF;
  r := pg_temp.ing('e5', 'mpi.published', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'i5', now(), pg_temp.view('{"watchUrl": "http://x.test/a"}'));
  IF r->>'outcome' <> 'rejected_watch_url_not_https' THEN RAISE EXCEPTION 'FAILED http url: %', r; END IF;
  r := pg_temp.ing('e6', 'mpi.published', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'i6', now(),
     pg_temp.view('{"chapters": [{"id": "c", "title": "Done", "startSeconds": 1, "kind": "completed_repair", "completedAt": null}]}'));
  IF r->>'outcome' <> 'rejected_chapter_completion_invalid' THEN RAISE EXCEPTION 'FAILED repair without completion: %', r; END IF;
  RAISE NOTICE 'ok  refuses: VIN of another tenant, dealer not enabled, expired video, non-https link, repair without completion';
  r := pg_temp.ing('e7', 'mpi.withdrawn', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'i1', now() - interval '2 hours', NULL);
  IF r->>'outcome' <> 'ignored_stale' OR public.autofilm_mpi_public('a-one') IS NULL THEN RAISE EXCEPTION 'FAILED stale withdrawal applied: %', r; END IF;
  r := pg_temp.ing('e8', 'mpi.withdrawn', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'i1', now(), NULL);
  IF r->>'outcome' <> 'withdrawn' OR public.autofilm_mpi_public('a-one') IS NOT NULL THEN RAISE EXCEPTION 'FAILED withdrawal: %', r; END IF;
  r := pg_temp.ing('e9', 'mpi.published', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'i1', now() - interval '30 minutes', pg_temp.view());
  IF r->>'outcome' <> 'ignored_stale' OR public.autofilm_mpi_public('a-one') IS NOT NULL THEN RAISE EXCEPTION 'FAILED out-of-order publish resurrected a withdrawal: %', r; END IF;
  RAISE NOTICE 'ok  ordered by occurred_at: stale events ignored, withdrawals stick';
  r := pg_temp.ing('e10', 'mpi.published', '00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'i10', now(), pg_temp.view(), now() + interval '1 hour');
  IF public.autofilm_mpi_public('a-one') IS NULL THEN RAISE EXCEPTION 'FAILED current video hidden'; END IF;
  UPDATE public.autofilm_mpi_videos SET expires_at = now() - interval '1 second' WHERE inspection_id = 'i10';
  IF public.autofilm_mpi_public('a-one') IS NOT NULL THEN RAISE EXCEPTION 'FAILED expired video still public'; END IF;
  UPDATE public.autofilm_mpi_videos SET expires_at = NULL WHERE inspection_id = 'i10';
  UPDATE public.dealer_profiles SET settings = '{}' WHERE tenant_id = '00000000-0000-0000-0000-0000000000a1';
  IF public.autofilm_mpi_public('a-one') IS NOT NULL THEN RAISE EXCEPTION 'FAILED shown after dealer turned it off'; END IF;
  UPDATE public.dealer_profiles SET settings = '{"autofilm_mpi_public": true}' WHERE tenant_id = '00000000-0000-0000-0000-0000000000a1';
  SET session_replication_role = replica;
  UPDATE public.vehicle_instances SET status = 'disposed';
  INSERT INTO public.vehicle_instances (tenant_id, vin, opened_reason) VALUES ('00000000-0000-0000-0000-0000000000a1', 'VIN00000000000001', 'reacquisition');
  SET session_replication_role = origin;
  IF public.autofilm_mpi_public('a-one') IS NOT NULL THEN RAISE EXCEPTION 'FAILED previous stay inspection shown after reacquisition'; END IF;
  RAISE NOTICE 'ok  public read hides expired, dealer-disabled and previous-stay videos';
END $$;

SELECT set_config('test.uid', '00000000-0000-0000-0000-0000000000b9', false), set_config('request.jwt.claims', '', false);
SET ROLE authenticated;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.autofilm_mpi_videos) <> 0 THEN RAISE EXCEPTION 'FAILED other tenant reads videos'; END IF;
  IF pg_temp.err($q$SELECT public.autofilm_mpi_ingest('x', 'mpi.published', '00000000-0000-0000-0000-0000000000b1', 'VIN00000000000002', 'i', now())$q$) NOT LIKE 'permission denied%'
    THEN RAISE EXCEPTION 'FAILED authenticated may call ingest'; END IF;
END $$;
RESET ROLE;
SET ROLE anon;
DO $$ BEGIN
  IF pg_temp.err($q$SELECT count(*) FROM public.autofilm_mpi_videos$q$) NOT LIKE 'permission denied%' THEN RAISE EXCEPTION 'FAILED anon reads table'; END IF;
  PERFORM public.autofilm_mpi_public('b-two');
  RAISE NOTICE 'ok  table is tenant-scoped, ingest is service-only, anon gets only the public function';
END $$;
RESET ROLE;
