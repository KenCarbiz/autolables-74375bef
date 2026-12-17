-- ROLLBACK for marketcheck_reserve_contract_floor.sql. Removes the wrapper and
-- restores the unchanged coordinator body under its original name and grants.
-- The syndication catalog row is left (inert while 0088 refuses syndication);
-- delete it by hand only if no provider_requests row references it.
DO $$ BEGIN
  IF to_regprocedure('public.provider_reserve_core(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb)') IS NOT NULL THEN
    DROP FUNCTION IF EXISTS public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb);
    ALTER FUNCTION public.provider_reserve_core(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb) RENAME TO provider_reserve;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb) TO service_role;
