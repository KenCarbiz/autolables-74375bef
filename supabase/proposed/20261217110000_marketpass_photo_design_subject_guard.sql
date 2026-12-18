-- PROPOSED, never applied to a hosted database. Requires 20261215220000.
-- Every building revision is an INFINITI building (oem infiniti). The only exception is a scratch pipeline fixture: a
-- synthetic-* subject, accepted only while the session sets mp.scratch_fixture to on (the scratch e2e test does; nothing in
-- the product does, and PostgREST does not let a client set it). So nothing non-INFINITI is certified under a product
-- subject, and a synthetic subject cannot be proposed outside a scratch test. Customer Room per-layout camera profiles
-- (cr-g01-dusk, cr-g02-daylight) and an OEM-specific steering calibration authority (scoped by OEM, vehicle configuration,
-- photographic profile, calibration revision and independently approved evidence; not an 18 deg entry in the global Sport
-- list) are left to the owner of 20261215220000.
CREATE OR REPLACE FUNCTION public.mp_photo_design_subject_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE scratch boolean:=coalesce(current_setting('mp.scratch_fixture',true),'')='on';
BEGIN
 IF NEW.subject LIKE 'synthetic-%' AND NOT scratch THEN
  RAISE EXCEPTION 'synthetic subjects exist only in scratch tests' USING ERRCODE='22023';
 END IF;
 IF NEW.kind='building' AND NEW.spec->>'oem' IS DISTINCT FROM 'infiniti' AND NOT (scratch AND NEW.subject LIKE 'synthetic-%') THEN
  RAISE EXCEPTION 'a building revision must carry oem infiniti' USING ERRCODE='22023';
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
