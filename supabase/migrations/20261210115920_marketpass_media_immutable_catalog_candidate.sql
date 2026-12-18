-- Draft hardening following independent media-governance review.
-- No grants, storage writes or hosted application.
BEGIN;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['mp_media_objects','mp_vehicle_masters','mp_background_masters','mp_media_renditions','mp_media_review_decisions','mp_media_delivery_versions','mp_media_budget_events'] LOOP
  EXECUTE format('REVOKE ALL ON public.%I FROM public,anon,authenticated,service_role',t);
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
   EXECUTE format('REVOKE ALL ON public.%I FROM sandbox_exec',t);
  END IF;
  EXECUTE format('DROP TRIGGER IF EXISTS mp_immutable_catalog_rows ON public.%I',t);
  EXECUTE format('CREATE TRIGGER mp_immutable_catalog_rows BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.mp_reject_media_review_mutation()',t);
  EXECUTE format('DROP TRIGGER IF EXISTS mp_immutable_catalog_truncate ON public.%I',t);
  EXECUTE format('CREATE TRIGGER mp_immutable_catalog_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.mp_reject_media_review_mutation()',t);
 END LOOP;
END $$;
-- Owners can still disable triggers; this is defense in depth, not protection
-- against a malicious database administrator. Future garbage collection needs
-- a separately reviewed tombstone/retention procedure, not mutable identities.
COMMIT;
