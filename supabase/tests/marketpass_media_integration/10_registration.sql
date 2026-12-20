-- Verified-object registration after 20261210118000: same answers as the
-- candidate for sequential callers, and still owner-only.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
BEGIN;
DO $$
DECLARE t uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid();
 h text:=encode(sha256(convert_to('integration-register','UTF8')),'hex'); a uuid; b uuid; ts timestamptz; n int;
 fn text:='public.mp_register_verified_media_candidate(uuid,text,text,bigint,integer,integer)';
BEGIN
 INSERT INTO public.tenants(id) VALUES(t),(t2);
 a:=public.mp_register_verified_media_candidate(t,h,'image/webp',1000,1200,675);
 PERFORM pg_temp.ok(a IS NOT NULL,'first registration returns an id');
 SELECT verified_at INTO ts FROM public.mp_media_objects WHERE id=a;
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(t,h,'image/webp',1000,1200,675)=a,'identical registration returns the same id');
 PERFORM pg_temp.ok((SELECT verified_at=ts FROM public.mp_media_objects WHERE id=a),'verification time is not rewritten');
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(t,h,'image/webp',1001,1200,675) IS NULL,'different size for the same digest is refused');
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(t,h,'image/png',1000,1200,675) IS NULL,'different MIME for the same digest is refused');
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(t,h,'image/webp',1000,1201,675) IS NULL,'different dimensions for the same digest are refused');
 b:=public.mp_register_verified_media_candidate(t2,h,'image/webp',1000,1200,675);
 PERFORM pg_temp.ok(b IS NOT NULL AND b<>a,'same digest under another tenant is a separate object');
 SELECT count(*) INTO n FROM public.mp_media_objects WHERE sha256=h;
 PERFORM pg_temp.ok(n=2,'exactly one row per tenant and digest');
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(t,'bad','image/webp',1000,1200,675) IS NULL,'invalid digest refused');
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(t,h,'image/svg+xml',1000,1200,675) IS NULL,'invalid MIME refused');
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(t,h,'image/webp',1000,16000,16000) IS NULL,'pixel budget refused');
 PERFORM pg_temp.ok(pg_get_functiondef(fn::regprocedure) ~ 'ON CONFLICT DO NOTHING','the registration insert lets every unique index arbitrate');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role','sandbox_exec']) r WHERE has_function_privilege(r,fn,'EXECUTE')),'registration is executable by no API role and not by sandbox_exec');
END $$;
ROLLBACK;
