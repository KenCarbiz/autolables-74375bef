-- Disposable database only, after the combined migration chain and
-- 30_media_catalog.sql. Uses synthetic catalog records, not actual bytes.
\set ON_ERROR_STOP 1
BEGIN;
DO $$
DECLARE ta uuid:='a0000000-0000-4000-8000-000000000001';
 tb uuid:='b0000000-0000-4000-8000-000000000002';
 h text:=encode(sha256(convert_to('storage-register-fixture','UTF8')),'hex');
 a uuid; b uuid; ts timestamptz;
BEGIN
 a:=public.mp_register_verified_media_candidate(ta,h,'image/webp',1000,1200,675);
 PERFORM pg_temp.ok(a IS NOT NULL,'first verified catalog registration');
 SELECT verified_at INTO ts FROM public.mp_media_objects WHERE id=a;
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(ta,h,'image/webp',1000,1200,675)=a,'identical registration returns same ID');
 PERFORM pg_temp.ok((SELECT verified_at=ts FROM public.mp_media_objects WHERE id=a),'original verification timestamp immutable');
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(ta,h,'image/webp',1001,1200,675) IS NULL,'same digest different size refused');
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(ta,h,'image/png',1000,1200,675) IS NULL,'same digest different MIME refused');
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(ta,h,'image/webp',1000,1201,675) IS NULL,'same digest different dimensions refused');
 b:=public.mp_register_verified_media_candidate(tb,h,'image/webp',1000,1200,675);
 PERFORM pg_temp.ok(b IS NOT NULL AND b<>a,'tenant isolation');
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(ta,'invalid','image/webp',1000,1200,675) IS NULL,'invalid digest');
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(ta,h,'image/svg+xml',1000,1200,675) IS NULL,'invalid MIME');
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(ta,h,'image/webp',0,1200,675) IS NULL,'invalid byte count');
 PERFORM pg_temp.ok(public.mp_register_verified_media_candidate(ta,h,'image/webp',1000,16000,16000) IS NULL,'pixel budget');
 PERFORM pg_temp.ok(NOT has_function_privilege('service_role','public.mp_register_verified_media_candidate(uuid,text,text,bigint,integer,integer)','EXECUTE'),'service role not granted registration');
 PERFORM pg_temp.ok(NOT has_function_privilege('authenticated','public.mp_register_verified_media_candidate(uuid,text,text,bigint,integer,integer)','EXECUTE'),'authenticated not granted registration');
 PERFORM pg_temp.ok(NOT has_function_privilege('anon','public.mp_register_verified_media_candidate(uuid,text,text,bigint,integer,integer)','EXECUTE'),'anon not granted registration');
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 PERFORM pg_temp.ok(NOT has_function_privilege('sandbox_exec','public.mp_register_verified_media_candidate(uuid,text,text,bigint,integer,integer)','EXECUTE'),'sandbox not granted registration');
 END IF;
END $$;
ROLLBACK;
