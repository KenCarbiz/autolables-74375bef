-- Rollback for the proposed generation queue. Refuses once any output exists,
-- because outputs and their audit trail are evidence that must be kept.
DO $$ BEGIN
 IF to_regclass('public.mp_gen_output') IS NOT NULL AND EXISTS (SELECT 1 FROM public.mp_gen_output) THEN
  RAISE EXCEPTION 'rollback refused: generation outputs exist';
 END IF;
END $$;
DO $$ DECLARE f text; BEGIN
 FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'mp\_gen\_%' LOOP
  EXECUTE 'DROP FUNCTION '||f||' CASCADE';
 END LOOP;
END $$;
DROP TABLE IF EXISTS public.mp_gen_output,public.mp_gen_spend,public.mp_gen_job,public.mp_gen_audit,public.mp_gen_historical_digest,
 public.mp_gen_owner_authorization,public.mp_gen_control;
