-- AutoSpy Premium territory behaviour. Each check raises on failure.
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.ok(p_cond boolean, p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_name; END IF;
  RAISE NOTICE 'ok  %', p_name;
END $$;

INSERT INTO public.autospy_territories (id, oem, name, boundary_version, status) VALUES
 ('11111111-0000-4000-8000-000000000001', 'INFINITI', 'Hartford North', 1, 'draft'),
 ('11111111-0000-4000-8000-000000000002', 'INFINITI', 'Hartford Overlap', 1, 'draft');
INSERT INTO public.autospy_territory_zips VALUES
 ('11111111-0000-4000-8000-000000000001', '06101'), ('11111111-0000-4000-8000-000000000001', '06102'),
 ('11111111-0000-4000-8000-000000000002', '06102'), ('11111111-0000-4000-8000-000000000002', '06103');
UPDATE public.autospy_territories SET status = 'published';

DO $$ BEGIN
  BEGIN
    INSERT INTO public.autospy_territory_zips VALUES ('11111111-0000-4000-8000-000000000001', '06109');
    RAISE EXCEPTION 'FAILED: published boundary edited';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAILED%' THEN RAISE; END IF;
    RAISE NOTICE 'ok  a published boundary is frozen';
  END;
END $$;

INSERT INTO public.autospy_territory_allocations (id, territory_id, oem, tenant_id, rooftop_ids, status) VALUES
 ('22222222-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000001', 'INFINITI', 'a0000000-0000-4000-8000-000000000001', '{store-1}', 'review_requested'),
 ('22222222-0000-4000-8000-000000000002', '11111111-0000-4000-8000-000000000002', 'INFINITI', 'b0000000-0000-4000-8000-000000000002', '{store-9}', 'review_requested');

SELECT pg_temp.ok(public.autospy_territory_hold('22222222-0000-4000-8000-000000000001', 72, NULL) = 'ok', 'operator hold claims every ZIP');
SELECT pg_temp.ok((SELECT count(*) FROM public.autospy_territory_claims) = 2, 'hold writes one claim per ZIP');
SELECT pg_temp.ok(public.autospy_territory_hold('22222222-0000-4000-8000-000000000002', 72, NULL) = 'territory_conflict', 'overlapping hold refused by the database');
SELECT pg_temp.ok((SELECT status FROM public.autospy_territory_allocations WHERE id = '22222222-0000-4000-8000-000000000002') = 'review_requested', 'refused hold leaves the request untouched');
SELECT pg_temp.ok((SELECT count(*) FROM public.autospy_territory_claims WHERE allocation_id = '22222222-0000-4000-8000-000000000002') = 0, 'refused hold leaves no partial claims');
SELECT pg_temp.ok(public.autospy_zip_blocked('infiniti', '06102', 'b0000000-0000-4000-8000-000000000002'), 'held ZIP blocks another tenant');
SELECT pg_temp.ok(NOT public.autospy_zip_blocked('INFINITI', '06102', 'a0000000-0000-4000-8000-000000000001'), 'held ZIP does not block its holder');
SELECT pg_temp.ok(public.autospy_territory_availability('11111111-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002') = 'unavailable', 'overlapping territory previews as unavailable to others');
SELECT pg_temp.ok(public.autospy_territory_availability('11111111-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001') = 'available', 'holder still sees its own territory');
SELECT pg_temp.ok(NOT public.autospy_zip_blocked('NISSAN', '06102', 'b0000000-0000-4000-8000-000000000002'), 'claims are per OEM');

SELECT pg_temp.ok(public.autospy_territory_accept('22222222-0000-4000-8000-000000000001', 'CTR-1', now(), now() + interval '1 year', NULL) = 'premium_entitlement_missing', 'accept requires a paid Premium entitlement');
INSERT INTO public.autospy_entitlements (tenant_id, rooftop_id, oem, plan, status, paid_through, source)
VALUES ('a0000000-0000-4000-8000-000000000001', 'store-1', 'INFINITI', 'autospy_premium', 'active', now() + interval '30 days', 'billing')
ON CONFLICT (tenant_id, rooftop_id, oem) DO UPDATE SET plan = 'autospy_premium', status = 'active', paid_through = EXCLUDED.paid_through;
SELECT pg_temp.ok(public.autospy_territory_accept('22222222-0000-4000-8000-000000000001', 'CTR-1', now(), now() + interval '1 year', NULL) = 'ok', 'accept activates a held territory');
SELECT pg_temp.ok(public.autospy_territory_accept('22222222-0000-4000-8000-000000000001', 'CTR-1', now(), now() + interval '1 year', NULL) = 'ok', 'accept is idempotent on the contract reference');
SELECT pg_temp.ok(public.autospy_territory_accept('22222222-0000-4000-8000-000000000001', 'CTR-2', now(), now() + interval '1 year', NULL) = 'wrong_state', 'a second contract cannot replace an active one');
SELECT pg_temp.ok((SELECT count(*) FROM public.autospy_audit WHERE action LIKE 'territory_%') = 2, 'hold and accept are audited');

UPDATE public.autospy_territory_allocations SET expires_at = now() - interval '1 second', effective_at = now() - interval '1 day' WHERE id = '22222222-0000-4000-8000-000000000001';
SELECT pg_temp.ok(public.autospy_territory_sweep() = 1, 'sweep expires an ended agreement');
SELECT pg_temp.ok((SELECT count(*) FROM public.autospy_territory_claims) = 0, 'expiry releases every claim');
SELECT pg_temp.ok(public.autospy_territory_hold('22222222-0000-4000-8000-000000000002', 1, NULL) = 'ok', 'released ZIPs can be held again');
SELECT pg_temp.ok(public.autospy_territory_release('22222222-0000-4000-8000-000000000002', NULL) = 'ok', 'operator release');
SELECT pg_temp.ok((SELECT status FROM public.autospy_territory_allocations WHERE id = '22222222-0000-4000-8000-000000000002') = 'released', 'released status recorded');

INSERT INTO public.autospy_directory (id, provider, provider_dealer_id, name, franchises, zip) VALUES ('dZ', 'marketcheck', 'Z', 'Dealer Z', '{INFINITI}', '06103')
ON CONFLICT (id) DO UPDATE SET zip = EXCLUDED.zip;
INSERT INTO public.autospy_entitlements (tenant_id, rooftop_id, oem, plan, status, paid_through, source)
VALUES ('b0000000-0000-4000-8000-000000000002', 'dZ', 'INFINITI', 'autospy', 'active', now() + interval '30 days', 'billing')
ON CONFLICT (tenant_id, rooftop_id, oem) DO UPDATE SET status = 'active', paid_through = EXCLUDED.paid_through;
INSERT INTO public.autospy_territory_allocations (id, territory_id, oem, tenant_id, rooftop_ids, status) VALUES
 ('22222222-0000-4000-8000-000000000003', '11111111-0000-4000-8000-000000000002', 'INFINITI', 'a0000000-0000-4000-8000-000000000001', '{store-1}', 'review_requested');
SELECT pg_temp.ok(public.autospy_territory_availability('11111111-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001') = 'unavailable', 'an existing subscriber makes the preview unavailable');
SELECT pg_temp.ok(public.autospy_territory_hold('22222222-0000-4000-8000-000000000003', 24, NULL) = 'existing_subscriber_conflict', 'an existing same-OEM subscriber inside the territory is never displaced');

SELECT pg_temp.ok(NOT has_table_privilege('authenticated', 'public.autospy_territory_claims', 'SELECT'), 'claims are not readable by signed-in users');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.autospy_territory_hold(uuid, integer, uuid)', 'EXECUTE'), 'hold is service-only');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.autospy_zip_blocked(text, text, uuid)', 'EXECUTE'), 'eligibility check is service-only');
