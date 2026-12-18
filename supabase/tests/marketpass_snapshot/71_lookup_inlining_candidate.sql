-- Disposable database only. No private lookup is exposed by optimization.
\set ON_ERROR_STOP 1
DO $test$
DECLARE f regprocedure;
BEGIN
 FOREACH f IN ARRAY ARRAY['public.mp_media_control_context_candidate(uuid,uuid,uuid,text)'::regprocedure,
 'public.mp_media_controlled_head_candidate(uuid,uuid,uuid,text,text,text)'::regprocedure,
 'public.mp_media_head_lifecycle_candidate(uuid,uuid,uuid,text,text,text)'::regprocedure,
 'public.mp_private_rendition_lookup_candidate(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text)'::regprocedure] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=f AND NOT p.prosecdef AND p.proconfig IS NULL)
   OR EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','sandbox_exec') AND has_function_privilege(r.oid,f::oid,'EXECUTE'))
  THEN RAISE EXCEPTION 'FAILED: private inlinable lookup %',f; END IF;
 END LOOP;
 RAISE NOTICE 'ok  four optimized lookup functions remain invoker and private';
END $test$;
