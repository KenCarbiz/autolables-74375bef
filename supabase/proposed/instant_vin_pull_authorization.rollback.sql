-- Rollback for instant_vin_pull_authorization.sql. With the function gone the
-- instant-vin edge function refuses every pull (it fails closed).
DROP FUNCTION IF EXISTS public.instant_vin_authorize_pull(uuid, text, text);
DROP TABLE IF EXISTS public.instant_vin_pulls;
DROP TABLE IF EXISTS public.instant_vin_authorization;
