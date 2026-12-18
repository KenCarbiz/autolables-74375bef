-- PROPOSED, never applied to a hosted database. Requires 20261215220000.
-- An infiniti-* building subject can only carry an INFINITI building: a revision whose spec names any other OEM
-- (a Hyundai pilot value or a synthetic scratch fixture) is refused, so nothing non-INFINITI is certified under an
-- INFINITI subject. Customer Room per-layout camera profiles (cr-g01-dusk, cr-g02-daylight) are left to the owner of
-- 20261215220000.
CREATE OR REPLACE FUNCTION public.mp_photo_design_subject_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.kind='building' AND NEW.subject LIKE 'infiniti-%' AND NEW.spec->>'oem' IS DISTINCT FROM 'infiniti' THEN
  RAISE EXCEPTION 'an infiniti building subject must carry oem infiniti' USING ERRCODE='22023';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_photo_design_subject_guard ON public.mp_photographic_design_revisions;
CREATE TRIGGER mp_photo_design_subject_guard BEFORE INSERT OR UPDATE ON public.mp_photographic_design_revisions
 FOR EACH ROW EXECUTE FUNCTION public.mp_photo_design_subject_guard();
REVOKE ALL ON FUNCTION public.mp_photo_design_subject_guard() FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON FUNCTION public.mp_photo_design_subject_guard() FROM %I',r); END IF;
 END LOOP;
END $$;
