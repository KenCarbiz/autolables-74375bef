\set ON_ERROR_STOP 1
BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.expect_error(p_sql text, p_needle text, p_name text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'FAILED: % (no error)', p_name;
EXCEPTION WHEN others THEN
  IF SQLERRM LIKE 'FAILED:%' THEN RAISE; END IF;
  IF position(p_needle in SQLERRM) = 0 THEN
    RAISE EXCEPTION 'FAILED: % (got %)', p_name, SQLERRM;
  END IF;
  RETURN 'ok  ' || p_name;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.check(p_ok boolean, p_name text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF NOT coalesce(p_ok, false) THEN RAISE EXCEPTION 'FAILED: %', p_name; END IF;
  RETURN 'ok  ' || p_name;
END $$;

SELECT pg_temp.expect_error(
  $q$INSERT INTO public.addendums (status, customer_signed_at, customer_signature_data, content_hash, esign_consent)
     VALUES ('signed', now(), 'forged-signature', 'forged-hash', '{}'::jsonb)$q$,
  'customer signing must be recorded through the signing service',
  'direct signed insert rejected'
);

SELECT pg_temp.expect_error(
  $q$INSERT INTO public.addendums (status, price_verified) VALUES ('draft', true)$q$,
  'price verification must be recorded by the server',
  'caller-supplied price verification rejected'
);

INSERT INTO public.addendums (id, status, signing_token)
VALUES ('00000000-0000-0000-0000-00000000ad31', 'draft', '00000000-0000-0000-0000-00000000ad32');

SELECT pg_temp.expect_error(
  $q$UPDATE public.addendums SET status = 'signed', customer_signed_at = now(),
       customer_signature_data = 'forged-signature', content_hash = 'forged-hash', esign_consent = '{}'::jsonb
     WHERE id = '00000000-0000-0000-0000-00000000ad31'$q$,
  'customer signing must be recorded through the signing service',
  'direct signed update rejected'
);

SELECT public.record_customer_signing(
  '00000000-0000-0000-0000-00000000ad32',
  'customer',
  'Test Signer',
  NULL,
  NULL,
  'valid-test-signature',
  'draw',
  NULL,
  'security-regression-test',
  NULL,
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  '{"consented":true}'::jsonb,
  '{"test":true}'::jsonb,
  '{}'::jsonb,
  NULL,
  '{}'::jsonb
);

SELECT pg_temp.check(
  (SELECT status = 'signed'
     AND customer_signed_at IS NOT NULL
     AND customer_signature_data = 'valid-test-signature'
   FROM public.addendums
   WHERE id = '00000000-0000-0000-0000-00000000ad31'),
  'protected token signing succeeds'
);

SELECT pg_temp.check(
  (SELECT count(*) = 1 FROM public.addendum_signings
   WHERE addendum_id = '00000000-0000-0000-0000-00000000ad31'
     AND signer_type = 'customer'),
  'protected signing writes signature evidence'
);

ROLLBACK;
