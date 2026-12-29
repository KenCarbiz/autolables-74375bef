-- Scratch checks for supabase/proposed/autospy_studio_setup_claims.sql.
-- Needs the base chain, autospy_studio_onboarding.sql and the claims proposal.
-- has_role is stubbed inside this transaction; everything rolls back.
BEGIN;
DO $$ BEGIN
  IF to_regtype('public.app_role') IS NULL THEN CREATE TYPE public.app_role AS ENUM ('admin', 'user'); END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.user_roles (user_id uuid NOT NULL, role public.app_role NOT NULL);
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role) RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role) $$;

CREATE OR REPLACE FUNCTION pg_temp.as_user(u uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', CASE WHEN u IS NULL THEN '' ELSE json_build_object('sub', u)::text END, true)
$$;
CREATE OR REPLACE FUNCTION pg_temp.refused(q text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE q;
  RETURN 'accepted';
EXCEPTION WHEN OTHERS THEN RETURN SQLERRM;
END $$;

DO $$
DECLARE
  admin uuid := 'a0000000-0000-0000-0000-0000000000a1';
  admin2 uuid := 'a0000000-0000-0000-0000-0000000000a2';
  staff uuid := 'a0000000-0000-0000-0000-0000000000b1';
  tenant uuid := 'c0000000-0000-0000-0000-0000000000c1';
  other_tenant uuid := 'c0000000-0000-0000-0000-0000000000c2';
  store uuid := 'd0000000-0000-0000-0000-0000000000d1';
  sibling uuid := 'd0000000-0000-0000-0000-0000000000d2';
  req uuid; req2 uuid; req3 uuid; link uuid;
  cmd1 uuid := gen_random_uuid(); cmd2 uuid := gen_random_uuid(); cmd3 uuid := gen_random_uuid();
  r jsonb; claim uuid; claim2 uuid; e text; ok int := 0;
BEGIN
  INSERT INTO public.user_roles VALUES (admin, 'admin'), (admin2, 'admin'), (staff, 'user');
  INSERT INTO public.tenants (id) VALUES (tenant), (other_tenant) ON CONFLICT DO NOTHING;
  INSERT INTO public.dealer_stores (id, tenant_id, status) VALUES (store, tenant, 'active'), (sibling, other_tenant, 'active');
  INSERT INTO public.autospy_studio_snapshots (id, fingerprint, body) VALUES ('claim-snap', 'fp', '{"dealer":{"id":"sc-home"},"sample":true}');
  INSERT INTO public.autospy_studio_links (snapshot_id, demo_id, token_hash, expires_at) VALUES ('claim-snap', 'demo-x', repeat('c', 64), now() + interval '7 days') RETURNING id INTO link;
  INSERT INTO public.autospy_studio_onboarding_requests_candidate (command_id, link_id, snapshot_id, demo_id, prospect_dealer_id, dealer_name, oem,
      competitor_ids, sample, contact_name, contact_email, contact_role, consent, canonical_request)
    VALUES (gen_random_uuid(), link, 'claim-snap', 'demo-x', 'sc-home', 'Scranton Chevrolet of Norwich', 'CHEVROLET', '[]', true, 'Pat', 'pat@example.com', 'GM', true, '{}')
    RETURNING id INTO req;
  INSERT INTO public.autospy_studio_onboarding_requests_candidate (command_id, link_id, snapshot_id, demo_id, prospect_dealer_id, dealer_name, oem,
      competitor_ids, sample, contact_name, contact_email, contact_role, consent, canonical_request)
    VALUES (gen_random_uuid(), link, 'claim-snap', 'demo-x', 'sc-other', 'Other Dealer', 'CHEVROLET', '[]', true, 'Sam', 'sam@example.com', 'GM', true, '{}')
    RETURNING id INTO req2;
  INSERT INTO public.autospy_studio_onboarding_requests_candidate (command_id, link_id, snapshot_id, demo_id, prospect_dealer_id, dealer_name, oem,
      competitor_ids, sample, contact_name, contact_email, contact_role, consent, canonical_request, created_at, retain_until)
    VALUES (gen_random_uuid(), link, 'claim-snap', 'demo-x', 'sc-home', 'Old', 'CHEVROLET', '[]', true, 'Old', 'old@example.com', 'GM', true, '{}',
      now() - interval '40 days', now() - interval '10 days')
    RETURNING id INTO req3;

  -- Wrong actors: nobody signed in, a non-admin, and a service-role style call with no JWT.
  PERFORM pg_temp.as_user(NULL);
  e := pg_temp.refused(format('SELECT public.autospy_studio_setup_verify_candidate(%L, %L, %L, %L)', req, cmd1, 'in_person_meeting', 'Met the GM at the store'));
  ASSERT e = 'not_authorized', e;
  PERFORM pg_temp.as_user(staff);
  e := pg_temp.refused(format('SELECT public.autospy_studio_setup_verify_candidate(%L, %L, %L, %L)', req, cmd1, 'in_person_meeting', 'Met the GM at the store'));
  ASSERT e = 'not_authorized', e; ok := ok + 2;

  PERFORM pg_temp.as_user(admin);
  -- Email or domain matching is not a verification method; evidence is required; expired requests are gone.
  e := pg_temp.refused(format('SELECT public.autospy_studio_setup_verify_candidate(%L, %L, %L, %L)', req, gen_random_uuid(), 'email_domain_match', 'pat@example.com matches the dealer domain'));
  ASSERT e = 'invalid_verification_method', e;
  e := pg_temp.refused(format('SELECT public.autospy_studio_setup_verify_candidate(%L, %L, %L, %L)', req, gen_random_uuid(), 'in_person_meeting', 'ok'));
  ASSERT e = 'evidence_required', e;
  e := pg_temp.refused(format('SELECT public.autospy_studio_setup_verify_candidate(%L, %L, %L, %L)', req3, gen_random_uuid(), 'in_person_meeting', 'Met the GM at the store'));
  ASSERT e = 'request_not_found', e;
  e := pg_temp.refused(format('SELECT public.autospy_studio_setup_assign_candidate(%L, %L, 1, %L, %L)', gen_random_uuid(), gen_random_uuid(), tenant, store));
  ASSERT e = 'claim_not_found', e; ok := ok + 4;

  r := public.autospy_studio_setup_verify_candidate(req, cmd1, 'callback_to_published_dealer_number', 'Called the number on the dealer site, GM confirmed');
  claim := (r->>'claimId')::uuid;
  ASSERT r->>'state' = 'verified' AND r->'verification'->>'by' = admin::text AND r->>'replayed' = 'false' AND r->>'version' = '1', 'verified';
  -- Replay returns the same result; reuse with other arguments is refused.
  r := public.autospy_studio_setup_verify_candidate(req, cmd1, 'callback_to_published_dealer_number', 'Called the number on the dealer site, GM confirmed');
  ASSERT r->>'replayed' = 'true' AND (r->>'claimId')::uuid = claim, 'replay';
  e := pg_temp.refused(format('SELECT public.autospy_studio_setup_verify_candidate(%L, %L, %L, %L)', req, cmd1, 'in_person_meeting', 'Different evidence entirely'));
  ASSERT e = 'command_conflict', e;
  e := pg_temp.refused(format('SELECT public.autospy_studio_setup_verify_candidate(%L, %L, %L, %L)', req, gen_random_uuid(), 'in_person_meeting', 'Second verification attempt'));
  ASSERT e = 'already_claimed', e;
  -- Another administrator cannot replay someone else's command id.
  PERFORM pg_temp.as_user(admin2);
  e := pg_temp.refused(format('SELECT public.autospy_studio_setup_verify_candidate(%L, %L, %L, %L)', req, cmd1, 'callback_to_published_dealer_number', 'Called the number on the dealer site, GM confirmed'));
  ASSERT e = 'command_conflict', e; ok := ok + 5;

  -- Assignment: the store must belong to the tenant.
  e := pg_temp.refused(format('SELECT public.autospy_studio_setup_assign_candidate(%L, %L, 1, %L, %L)', claim, gen_random_uuid(), tenant, sibling));
  ASSERT e = 'store_not_in_tenant', e;
  e := pg_temp.refused(format('SELECT public.autospy_studio_setup_assign_candidate(%L, %L, 1, %L, %L)', claim, gen_random_uuid(), gen_random_uuid(), store));
  ASSERT e = 'tenant_not_found', e;
  e := pg_temp.refused(format('SELECT public.autospy_studio_setup_assign_candidate(%L, %L, 7, %L, %L)', claim, gen_random_uuid(), tenant, store));
  ASSERT e = 'version_conflict', e; ok := ok + 3;
  r := public.autospy_studio_setup_assign_candidate(claim, cmd2, 1, tenant, store);
  ASSERT r->>'state' = 'assigned' AND r->'assignment'->>'storeId' = store::text AND r->'assignment'->>'membership' = 'invite_required'
     AND r->'assignment'->>'by' = admin2::text AND r->>'version' = '2', 'assigned';
  r := public.autospy_studio_setup_assign_candidate(claim, cmd2, 1, tenant, store);
  ASSERT r->>'replayed' = 'true' AND r->>'state' = 'assigned', 'assign replay';
  e := pg_temp.refused(format('SELECT public.autospy_studio_setup_reject_candidate(%L, %L, 2, %L)', claim, gen_random_uuid(), 'changed mind'));
  ASSERT e = 'claim_not_verified', e; ok := ok + 3;

  -- A store already linked to one prospect cannot be claimed for another.
  r := public.autospy_studio_setup_verify_candidate(req2, cmd3, 'in_person_meeting', 'Met the owner at the showroom');
  claim2 := (r->>'claimId')::uuid;
  e := pg_temp.refused(format('SELECT public.autospy_studio_setup_assign_candidate(%L, %L, 1, %L, %L)', claim2, gen_random_uuid(), tenant, store));
  ASSERT e = 'store_assigned_to_other_prospect', e;
  r := public.autospy_studio_setup_reject_candidate(claim2, gen_random_uuid(), 1, 'Not the dealership we demoed');
  ASSERT r->>'state' = 'rejected' AND r->'rejection'->>'by' = admin2::text, 'rejected'; ok := ok + 2;

  -- Nothing was created in tenancy; events are append-only and carry actors.
  ASSERT (SELECT count(*) FROM public.tenant_members WHERE tenant_id IN (tenant, other_tenant)) = 0, 'no membership created';
  ASSERT (SELECT count(*) FROM public.autospy_studio_setup_claim_events_candidate) = 4, 'four accepted commands';
  ASSERT (SELECT array_agg(DISTINCT actor ORDER BY actor) FROM public.autospy_studio_setup_claim_events_candidate) = ARRAY[admin, admin2], 'actors';
  e := pg_temp.refused('UPDATE public.autospy_studio_setup_claim_events_candidate SET actor = ' || quote_literal(staff));
  ASSERT e LIKE '%append-only%', e;
  ASSERT NOT has_function_privilege('service_role', 'public.autospy_studio_setup_assign_candidate(uuid,uuid,integer,uuid,uuid)', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.autospy_studio_setup_verify_candidate(uuid,uuid,text,text)', 'EXECUTE')
     AND NOT has_table_privilege('service_role', 'public.autospy_studio_setup_claims_candidate', 'SELECT'), 'installed disabled';
  ok := ok + 5;
  RAISE NOTICE 'ok studio setup claims % checks', ok;
END $$;
ROLLBACK;
