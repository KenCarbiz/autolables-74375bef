-- AutoFilm review requests: requester shape and one open request per vehicle.
DO $$
DECLARE t uuid := gen_random_uuid(); l uuid := gen_random_uuid(); ok boolean;
BEGIN
  INSERT INTO public.tenants (id) VALUES (t);
  INSERT INTO public.autospy_review_requests (tenant_id, rooftop_id, listing_id, requested_via, external_requester_id, requester_name)
  VALUES (t, 'store-0', l, 'autofilm', 'af-user-1', 'Pat Rep');
  RAISE NOTICE 'ok  autofilm request with requester saved';
  ok := false;
  BEGIN
    INSERT INTO public.autospy_review_requests (tenant_id, rooftop_id, listing_id, requested_via, external_requester_id, requester_name)
    VALUES (t, 'store-0', l, 'autofilm', 'af-user-2', 'Sam Rep');
  EXCEPTION WHEN unique_violation THEN ok := true; END;
  IF ok THEN RAISE NOTICE 'ok  second open request for one vehicle refused'; ELSE RAISE NOTICE 'ERROR second open request accepted'; END IF;
  ok := false;
  BEGIN
    INSERT INTO public.autospy_review_requests (tenant_id, rooftop_id, listing_id, requested_via)
    VALUES (t, 'store-0', gen_random_uuid(), 'autofilm');
  EXCEPTION WHEN check_violation THEN ok := true; END;
  IF ok THEN RAISE NOTICE 'ok  autofilm request without requester refused'; ELSE RAISE NOTICE 'ERROR anonymous autofilm request accepted'; END IF;
  ok := false;
  BEGIN
    INSERT INTO public.autospy_review_requests (tenant_id, rooftop_id, listing_id) VALUES (t, 'store-0', gen_random_uuid());
  EXCEPTION WHEN check_violation THEN ok := true; END;
  IF ok THEN RAISE NOTICE 'ok  autolabels request without user refused'; ELSE RAISE NOTICE 'ERROR autolabels request without user accepted'; END IF;
END $$;
