-- Disposable owner-only smoke fixture; positive approved-head integration still required.
\set ON_ERROR_STOP 1
BEGIN;
DO $$
DECLARE rr text;
BEGIN
 IF EXISTS(SELECT 1 FROM public.mp_private_rendition_lookup_candidate(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),
 'marketpass','wide-16x9','p1','mpc1:1:1:1',gen_random_uuid(),'factory',repeat('a',64),repeat('b',64),repeat('c',64)))
 THEN RAISE EXCEPTION 'unknown scope unexpectedly resolved'; END IF;
 IF EXISTS(SELECT 1 FROM public.mp_private_rendition_lookup_candidate(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL))
 THEN RAISE EXCEPTION 'null scope unexpectedly resolved'; END IF;
 FOREACH rr IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=rr) AND has_function_privilege(rr,
  'public.mp_private_rendition_lookup_candidate(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text)','EXECUTE')
  THEN RAISE EXCEPTION 'unexpected gateway lookup privilege: %',rr; END IF;
 END LOOP;
 RAISE NOTICE 'ok private rendition lookup negative scope and role restrictions';
END $$;
ROLLBACK;
