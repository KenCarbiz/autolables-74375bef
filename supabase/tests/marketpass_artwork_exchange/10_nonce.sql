-- Nonce store: single-session behaviour. Concurrency is in 11_nonce_concurrency.sh.
\set ON_ERROR_STOP 1
\ir ../marketpass_media_integration/02_helpers.sql
BEGIN;
CREATE FUNCTION pg_temp.ms(p_offset_s numeric) RETURNS bigint LANGUAGE sql AS
 $$ SELECT floor(extract(epoch FROM clock_timestamp())*1000 + p_offset_s*1000)::bigint $$;
DO $$
DECLARE n uuid:=gen_random_uuid(); r integer; k integer;
BEGIN
 SET LOCAL ROLE service_role;
 PERFORM pg_temp.ok(public.mp_claim_artwork_exchange_nonce('autofilm-server',n,pg_temp.ms(15)),'first claim is true');
 PERFORM pg_temp.ok(NOT public.mp_claim_artwork_exchange_nonce('autofilm-server',n,pg_temp.ms(15)),'a replay of the same nonce is false');
 PERFORM pg_temp.ok(NOT public.mp_claim_artwork_exchange_nonce('autofilm-server',gen_random_uuid(),pg_temp.ms(-1)),'an expiry in the past is false');
 PERFORM pg_temp.ok(NOT public.mp_claim_artwork_exchange_nonce('autofilm-server',gen_random_uuid(),pg_temp.ms(0)),'an expiry of now is false');
 PERFORM pg_temp.ok(NOT public.mp_claim_artwork_exchange_nonce('autofilm-server',gen_random_uuid(),pg_temp.ms(61)),'an expiry more than 60 seconds ahead is false');
 PERFORM pg_temp.ok(public.mp_claim_artwork_exchange_nonce('autofilm-server',gen_random_uuid(),pg_temp.ms(59)),'an expiry 59 seconds ahead is accepted');
 PERFORM pg_temp.ok(NOT public.mp_claim_artwork_exchange_nonce('autolabels-server',gen_random_uuid(),pg_temp.ms(15)),'another issuer is false');
 PERFORM pg_temp.ok(NOT public.mp_claim_artwork_exchange_nonce('AUTOFILM-SERVER',gen_random_uuid(),pg_temp.ms(15)),'the issuer match is exact');
 PERFORM pg_temp.ok(NOT public.mp_claim_artwork_exchange_nonce(NULL,gen_random_uuid(),pg_temp.ms(15)),'a null issuer is false');
 PERFORM pg_temp.ok(NOT public.mp_claim_artwork_exchange_nonce('autofilm-server',NULL,pg_temp.ms(15)),'a null nonce is false');
 PERFORM pg_temp.ok(NOT public.mp_claim_artwork_exchange_nonce('autofilm-server',gen_random_uuid(),NULL),'a null expiry is false');
 PERFORM pg_temp.ok(NOT public.mp_claim_artwork_exchange_nonce('autofilm-server',gen_random_uuid(),9223372036854775807),'a huge expiry is false, not an error');
 PERFORM pg_temp.ok(NOT public.mp_claim_artwork_exchange_nonce('autofilm-server',gen_random_uuid(),-5),'a negative expiry is false, not an error');
 RESET ROLE;
 SELECT count(*) INTO k FROM public.mp_artwork_exchange_nonces;
 PERFORM pg_temp.ok(k=2,'only the two accepted claims are stored');
 PERFORM pg_temp.ok((SELECT expires_at>clock_timestamp() AND claimed_at IS NOT NULL AND issuer='autofilm-server' FROM public.mp_artwork_exchange_nonces WHERE nonce=n),'the stored row carries issuer, expiry and claim time');

 -- Purge removes only rows more than five minutes past expiry, bounded by the limit.
 INSERT INTO public.mp_artwork_exchange_nonces(issuer,nonce,expires_at)
  SELECT 'autofilm-server',gen_random_uuid(),clock_timestamp()-interval '10 minutes'-(g||' seconds')::interval FROM generate_series(1,5) g;
 INSERT INTO public.mp_artwork_exchange_nonces(issuer,nonce,expires_at) VALUES
  ('autofilm-server',gen_random_uuid(),clock_timestamp()-interval '4 minutes'),
  ('autofilm-server',gen_random_uuid(),clock_timestamp()-interval '1 second'),
  ('autofilm-server',gen_random_uuid(),clock_timestamp()+interval '1 minute');
 SET LOCAL ROLE service_role;
 r:=public.mp_purge_artwork_exchange_nonces(3);
 RESET ROLE;
 PERFORM pg_temp.ok(r=3,'purge deletes at most the limit');
 SELECT count(*) INTO k FROM public.mp_artwork_exchange_nonces WHERE expires_at<clock_timestamp()-interval '5 minutes';
 PERFORM pg_temp.ok(k=2,'two purgeable rows are left after a limit of 3 against 5');
 PERFORM pg_temp.ok(public.mp_purge_artwork_exchange_nonces(0)=0 AND public.mp_purge_artwork_exchange_nonces(-1)=0 AND public.mp_purge_artwork_exchange_nonces(NULL)=0,'a zero, negative or null limit deletes nothing');
 r:=public.mp_purge_artwork_exchange_nonces(1000);
 PERFORM pg_temp.ok(r=2,'a second purge removes the remaining purgeable rows');
 SELECT count(*) INTO k FROM public.mp_artwork_exchange_nonces;
 PERFORM pg_temp.ok(k=5,'unexpired rows and rows expired under five minutes ago are kept (2 claims + 3 inserted)');
 PERFORM pg_temp.ok(NOT public.mp_claim_artwork_exchange_nonce('autofilm-server',n,pg_temp.ms(15)),'a kept nonce is still refused after a purge');
END $$;
ROLLBACK;
