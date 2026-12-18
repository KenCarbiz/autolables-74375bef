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
-- Restore the intended 0007 ACL (service_role only), not whatever extra grants
-- the original had collected.
DO $$
DECLARE g record;
BEGIN
  FOR g IN SELECT DISTINCT a.grantee FROM pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) a
    WHERE p.oid = 'public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb)'::pg_catalog.regprocedure
      AND a.grantee <> p.proowner LOOP
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb) FROM %s',
      CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.quote_ident(pg_catalog.pg_get_userbyid(g.grantee)) END);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.provider_reserve(text,text,text,text,integer,uuid,uuid,text,text,numeric,boolean,bigint,integer,jsonb) TO service_role;
