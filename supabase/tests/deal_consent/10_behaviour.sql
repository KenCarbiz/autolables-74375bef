-- Behaviour of 20261206220000_deal_versions_item_consent.sql.
SET session_replication_role = replica;
INSERT INTO public.addendums (id, tenant_id, vehicle_vin, vehicle_state, vehicle_price, products_snapshot) VALUES
  ('a0000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000a1', '5N1AL1F83VC332076', 'CT', 52000,
   '[{"id":"p-etch","name":"VIN Etch","badge_type":"installed","price":299},
     {"id":"p-ppf","name":"Paint Protection Film","badge_type":"installed","price_in_advertised":false,"price":1295.5},
     {"id":"p-vsc","name":"Vehicle Service Contract","badge_type":"optional","price":2495,"term":"60 months / 75,000 miles"},
     {"id":"p-doc","name":"Documentation Fee","badge_type":"installed","price":85}]');
SET session_replication_role = origin;

CREATE FUNCTION pg_temp.payload(p_over jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('products_snapshot', products_snapshot, 'vehicle_price', vehicle_price,
    'addon_election', jsonb_build_object('disclosure_version', 'ael-2026-06-14')) || p_over
    FROM public.addendums WHERE id = 'a0000000-0000-4000-8000-000000000001' $$;
CREATE FUNCTION pg_temp.sign(p_signer text, p_sel jsonb, p_overrides jsonb DEFAULT '{}', p_payload jsonb DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.record_customer_signing(
    (SELECT signing_token::text FROM public.addendums WHERE id = 'a0000000-0000-4000-8000-000000000001'),
    p_signer, 'Pat Buyer', NULL, NULL, 'sig', 'type', '198.51.100.9', 'test-agent', NULL, 'clienthash', '{}'::jsonb,
    coalesce(p_payload, pg_temp.payload()), jsonb_build_object('optional_selections', p_sel), NULL, p_overrides);
  RETURN 'ok';
EXCEPTION WHEN others THEN RETURN split_part(SQLERRM, ':', 1);
END $$;

DO $$
DECLARE r text;
BEGIN
  r := pg_temp.sign('customer', '{"p-ppf":"accept"}');
  IF r <> 'item_election_missing' THEN RAISE EXCEPTION 'FAILED undecided optional item accepted: %', r; END IF;
  r := pg_temp.sign('customer', '{"p-ppf":"accept","p-vsc":"maybe"}');
  IF r <> 'item_election_missing' THEN RAISE EXCEPTION 'FAILED non accept/decline value: %', r; END IF;
  r := pg_temp.sign('customer', '{"p-ppf":"accept","p-vsc":"decline","p-etch":"decline"}');
  IF r <> 'item_election_unknown' THEN RAISE EXCEPTION 'FAILED choice on an included item: %', r; END IF;
  r := pg_temp.sign('customer', '{"p-ppf":"accept","p-vsc":"decline"}', '{"p-vsc": 2600}');
  IF r <> 'price_override_invalid' THEN RAISE EXCEPTION 'FAILED override raised a price: %', r; END IF;
  r := pg_temp.sign('customer', '{"p-ppf":"accept","p-vsc":"decline"}', '{"p-doc": 50}');
  IF r <> 'price_override_doc_fee' THEN RAISE EXCEPTION 'FAILED doc fee changed at signing: %', r; END IF;
  r := pg_temp.sign('customer', '{"p-ppf":"accept","p-vsc":"decline"}', '{"p-ghost": 1}');
  IF r <> 'price_override_unknown_item' THEN RAISE EXCEPTION 'FAILED override on unknown item: %', r; END IF;
  r := pg_temp.sign('customer', '{"p-ppf":"accept","p-vsc":"decline"}', '{}', pg_temp.payload('{"vehicle_price": 49000}'));
  IF r <> 'terms_changed_reconsent_required' THEN RAISE EXCEPTION 'FAILED stale vehicle price signed: %', r; END IF;
  r := pg_temp.sign('customer', '{"p-ppf":"accept","p-vsc":"decline"}', '{}', pg_temp.payload('{"products_snapshot": []}'));
  IF r <> 'terms_changed_reconsent_required' THEN RAISE EXCEPTION 'FAILED stale product list signed: %', r; END IF;
  IF EXISTS (SELECT 1 FROM public.addendum_signings) OR EXISTS (SELECT 1 FROM public.deal_versions)
     OR EXISTS (SELECT 1 FROM public.consent_item_events) THEN
    RAISE EXCEPTION 'FAILED a refused signing left rows';
  END IF;
  RAISE NOTICE 'ok  refused: undecided or unknown elections, raised or doc-fee overrides, stale terms; nothing written';

  r := pg_temp.sign('customer', '{"p-ppf":"accept","p-vsc":"decline"}', '{"p-ppf": 995}');
  IF r <> 'ok' THEN RAISE EXCEPTION 'FAILED valid customer signing refused: %', r; END IF;
  r := pg_temp.sign('cobuyer', '{"p-ppf":"accept","p-vsc":"decline"}', '{"p-ppf": 995}');
  IF r <> 'ok' THEN RAISE EXCEPTION 'FAILED co-buyer cannot sign after the buyer: %', r; END IF;
  IF (SELECT customer_name FROM public.addendums WHERE id = 'a0000000-0000-4000-8000-000000000001') <> 'Pat Buyer'
     OR (SELECT cobuyer_signed_at FROM public.addendums WHERE id = 'a0000000-0000-4000-8000-000000000001') IS NULL THEN
    RAISE EXCEPTION 'FAILED co-buyer overwrote the buyer or was not recorded';
  END IF;
  r := pg_temp.sign('cobuyer', '{"p-ppf":"accept","p-vsc":"decline"}', '{"p-ppf": 995}');
  IF r = 'ok' THEN RAISE EXCEPTION 'FAILED co-buyer signed twice'; END IF;
  RAISE NOTICE 'ok  co-buyer signs after the buyer, once, without touching the buyer''s record';
END $$;

DO $$
DECLARE v public.deal_versions; e public.consent_item_events;
BEGIN
  IF (SELECT count(*) FROM public.deal_versions) <> 1 THEN RAISE EXCEPTION 'FAILED same terms should share one version'; END IF;
  SELECT * INTO v FROM public.deal_versions;
  IF v.version_no <> 1 OR v.terms_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'FAILED version row: %', row_to_json(v); END IF;
  IF (SELECT (x->>'price_cents')::bigint FROM jsonb_array_elements(v.terms->'products') x WHERE x->>'id' = 'p-ppf') <> 99500
     OR (SELECT (x->>'list_price_cents')::bigint FROM jsonb_array_elements(v.terms->'products') x WHERE x->>'id' = 'p-ppf') <> 129550
     OR (v.terms->>'vehicle_price_cents')::bigint <> 5200000 THEN
    RAISE EXCEPTION 'FAILED terms not in integer cents with the discount applied: %', v.terms;
  END IF;
  IF (SELECT count(*) FROM public.consent_item_events) <> 4
     OR (SELECT count(*) FROM public.consent_item_events WHERE signer_type = 'customer') <> 2 THEN
    RAISE EXCEPTION 'FAILED one event per electable item per signer';
  END IF;
  SELECT * INTO e FROM public.consent_item_events WHERE signer_type = 'customer' AND item_id = 'p-vsc';
  IF e.decision <> 'decline' OR e.item_terms->>'term' <> '60 months / 75,000 miles' OR e.disclosure_version <> 'ael-2026-06-14'
     OR e.deal_version_id <> v.id THEN
    RAISE EXCEPTION 'FAILED item event did not bind the item terms: %', row_to_json(e);
  END IF;
  IF (SELECT count(*) FROM public.addendum_signings WHERE deal_version_id = v.id AND server_payload_hash ~ '^[0-9a-f]{64}$') <> 2 THEN
    RAISE EXCEPTION 'FAILED signings not linked to the version with a server hash';
  END IF;
  RAISE NOTICE 'ok  signed: one version for both signers, cents, discount bound, per-item events with item terms';

  BEGIN
    UPDATE public.consent_item_events SET decision = 'accept' WHERE id = e.id;
    RAISE EXCEPTION 'FAILED consent event was edited';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE '%append-only%' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM public.deal_versions;
    RAISE EXCEPTION 'FAILED deal version was deleted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE '%append-only%' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'ok  deal versions and consent events are append-only';
END $$;

-- A revision with changed terms is a new version in the same lineage; the
-- original signature and version stay.
SET session_replication_role = replica;
UPDATE public.addendums SET revision_required_at = now(), revision_reason = 'VSC price corrected'
 WHERE id = 'a0000000-0000-4000-8000-000000000001';
INSERT INTO public.addendums (id, tenant_id, vehicle_vin, vehicle_state, vehicle_price, products_snapshot, revised_from_id)
SELECT 'a0000000-0000-4000-8000-000000000002', tenant_id, vehicle_vin, vehicle_state, vehicle_price,
       jsonb_set(products_snapshot, '{2,price}', '1995'), id
  FROM public.addendums WHERE id = 'a0000000-0000-4000-8000-000000000001';
SET session_replication_role = origin;
DO $$
DECLARE n int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.deal_reconsent_required WHERE addendum_id = 'a0000000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION 'FAILED flagged deal not listed as needing re-consent';
  END IF;
  PERFORM public.record_customer_signing(
    (SELECT signing_token::text FROM public.addendums WHERE id = 'a0000000-0000-4000-8000-000000000002'),
    'customer', 'Pat Buyer', NULL, NULL, 'sig', 'type', NULL, 'agent', NULL, 'h', '{}'::jsonb,
    (SELECT jsonb_build_object('products_snapshot', products_snapshot, 'vehicle_price', vehicle_price)
       FROM public.addendums WHERE id = 'a0000000-0000-4000-8000-000000000002'),
    '{"optional_selections":{"p-ppf":"decline","p-vsc":"accept"}}'::jsonb, NULL, NULL);
  SELECT max(version_no) INTO n FROM public.deal_versions WHERE lineage_root_id = 'a0000000-0000-4000-8000-000000000001';
  IF n <> 2 THEN RAISE EXCEPTION 'FAILED revision is not version 2 of the same lineage: %', n; END IF;
  IF (SELECT count(*) FROM public.addendum_signings) <> 3 THEN RAISE EXCEPTION 'FAILED earlier signatures lost'; END IF;
  IF EXISTS (SELECT 1 FROM public.deal_reconsent_required WHERE addendum_id = 'a0000000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION 'FAILED re-consent still listed after the revision was signed';
  END IF;
  RAISE NOTICE 'ok  revised terms: new version in the lineage, prior signature kept, re-consent cleared';
END $$;
