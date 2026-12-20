-- Behaviour of 20261206200000_install_proof_fail_closed.sql. Each check
-- raises on failure; the runner stops at the first error.
INSERT INTO public.vehicle_listings (tenant_id, vin, install_token) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'VINA', '11111111-1111-4111-8111-111111111111'),
  ('00000000-0000-0000-0000-0000000000b2', 'VINB', '22222222-2222-4222-8222-222222222222');
INSERT INTO public.products (id, name, tenant_id, is_active) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'PPF', '00000000-0000-0000-0000-0000000000a1', true),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'Other store tint', '00000000-0000-0000-0000-0000000000b2', true),
  ('aaaaaaaa-0000-4000-8000-000000000003', 'Retired etch', '00000000-0000-0000-0000-0000000000a1', false);
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('install-proofs', '11111111-1111-4111-8111-111111111111/p.jpg'),
  ('install-proofs', '22222222-2222-4222-8222-222222222222/p.jpg');

CREATE FUNCTION pg_temp.try(_product uuid, _name text, _at timestamptz, _photo text, _sig text, _type text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.record_install_proof('11111111-1111-4111-8111-111111111111', _product, 'client says Ceramic',
    _name, ' Shop ', _at, _photo, NULL, _sig, _type, NULL);
  RETURN 'ok';
EXCEPTION WHEN others THEN RETURN SQLERRM;
END $$;

SET ROLE anon;
DO $$
DECLARE r text; good_photo text := '11111111-1111-4111-8111-111111111111/p.jpg';
        ppf uuid := 'aaaaaaaa-0000-4000-8000-000000000001';
BEGIN
  BEGIN
    PERFORM public.record_install_proof('11111111-1111-4111-8111-111111111111', NULL, 'x', 'y', NULL, now(), good_photo, NULL);
    RAISE EXCEPTION 'FAILED: anon can still run the legacy 8-arg overload';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  legacy 8-arg overload denied to anon';
  END;

  r := pg_temp.try(NULL, 'Jane', now(), good_photo, 'sig', 'draw');
  IF r <> 'catalog product required' THEN RAISE EXCEPTION 'FAILED null product: %', r; END IF;
  r := pg_temp.try('aaaaaaaa-0000-4000-8000-000000000002', 'Jane', now(), good_photo, 'sig', 'draw');
  IF r <> 'product not in this dealer catalog' THEN RAISE EXCEPTION 'FAILED other tenant product: %', r; END IF;
  r := pg_temp.try('aaaaaaaa-0000-4000-8000-000000000003', 'Jane', now(), good_photo, 'sig', 'draw');
  IF r <> 'product not in this dealer catalog' THEN RAISE EXCEPTION 'FAILED inactive product: %', r; END IF;
  r := pg_temp.try(ppf, '  ', now(), good_photo, 'sig', 'draw');
  IF r <> 'installer name required' THEN RAISE EXCEPTION 'FAILED blank name: %', r; END IF;
  r := pg_temp.try(ppf, 'Jane', now(), good_photo, '', 'draw');
  IF r <> 'installer signature required' THEN RAISE EXCEPTION 'FAILED empty signature: %', r; END IF;
  r := pg_temp.try(ppf, 'Jane', now(), good_photo, 'sig', 'stamp');
  IF r <> 'installer signature required' THEN RAISE EXCEPTION 'FAILED bad signature type: %', r; END IF;
  r := pg_temp.try(ppf, 'Jane', now(), NULL, 'sig', 'draw');
  IF r <> 'installation photo required' THEN RAISE EXCEPTION 'FAILED null photo: %', r; END IF;
  r := pg_temp.try(ppf, 'Jane', now(), '11111111-1111-4111-8111-111111111111/missing.jpg', 'sig', 'draw');
  IF r <> 'installation photo required' THEN RAISE EXCEPTION 'FAILED photo never uploaded: %', r; END IF;
  r := pg_temp.try(ppf, 'Jane', now(), '22222222-2222-4222-8222-222222222222/p.jpg', 'sig', 'draw');
  IF r <> 'installation photo required' THEN RAISE EXCEPTION 'FAILED photo from another token: %', r; END IF;
  r := pg_temp.try(ppf, 'Jane', now() + interval '1 hour', good_photo, 'sig', 'draw');
  IF r NOT LIKE 'installed time%' THEN RAISE EXCEPTION 'FAILED future time: %', r; END IF;
  r := pg_temp.try(ppf, 'Jane', NULL, good_photo, 'sig', 'draw');
  IF r NOT LIKE 'installed time%' THEN RAISE EXCEPTION 'FAILED null time: %', r; END IF;
  BEGIN
    PERFORM public.record_install_proof('99999999-9999-4999-8999-999999999999', ppf, 'x', 'Jane', NULL, now(), good_photo, NULL, 'sig', 'draw', NULL);
    RAISE EXCEPTION 'FAILED: unknown token accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'invalid install token' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'ok  every missing or foreign input is refused';

  r := pg_temp.try(ppf, 'Jane', now() - interval '2 hours', good_photo, 'sig', 'type');
  IF r <> 'ok' THEN RAISE EXCEPTION 'FAILED valid proof refused: %', r; END IF;
  RAISE NOTICE 'ok  complete proof accepted';

  IF (SELECT count(*) FROM public.install_token_catalog('11111111-1111-4111-8111-111111111111')) <> 1
     OR (SELECT name FROM public.install_token_catalog('11111111-1111-4111-8111-111111111111')) <> 'PPF' THEN
    RAISE EXCEPTION 'FAILED catalog should list only this tenant''s active products';
  END IF;
  IF EXISTS (SELECT 1 FROM public.install_token_catalog('99999999-9999-4999-8999-999999999999')) THEN
    RAISE EXCEPTION 'FAILED unknown token lists products';
  END IF;
  RAISE NOTICE 'ok  catalog scoped to the token''s dealer, active only';
END $$;
RESET ROLE;

DO $$
DECLARE p public.install_proofs;
BEGIN
  IF (SELECT count(*) FROM public.install_proofs) <> 1 THEN RAISE EXCEPTION 'FAILED refused calls left rows'; END IF;
  SELECT * INTO p FROM public.install_proofs;
  IF p.product_name <> 'PPF' THEN RAISE EXCEPTION 'FAILED product name not taken from catalog: %', p.product_name; END IF;
  IF p.tenant_id <> '00000000-0000-0000-0000-0000000000a1' OR p.vehicle_vin <> 'VINA' THEN RAISE EXCEPTION 'FAILED tenant/vin'; END IF;
  IF p.installer_company <> 'Shop' OR p.verified_at IS NULL THEN RAISE EXCEPTION 'FAILED company trim or verified_at'; END IF;
  IF p.created_at < p.installed_at THEN RAISE EXCEPTION 'FAILED receipt time before install time'; END IF;
  RAISE NOTICE 'ok  stored row: catalog name, tenant, VIN, server receipt time';
END $$;
