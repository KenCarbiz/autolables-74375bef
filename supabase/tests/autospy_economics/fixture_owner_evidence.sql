-- Scratch-only. Fixture directory rows are treated as operator-verified
-- MarketCheck rooftop IDs and fixture licensing terms as owner-verified, so the
-- fixtures written before supabase/proposed/autospy_v2_syndication_economics.sql
-- still exercise the rest of their contract. Never apply to a hosted database.
CREATE OR REPLACE FUNCTION public.zz_fixture_verified_rooftop() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF NEW.provider_id_type = 'unverified' THEN
    NEW.provider_id_type := 'mc_rooftop_id'; NEW.provider_id_evidence_ref := 'synthetic-mapping';
    NEW.provider_id_verified_by := 'fixture-ops'; NEW.provider_id_verified_at := now() - interval '1 minute';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS zz_fixture_verified_rooftop ON public.autospy_directory;
CREATE TRIGGER zz_fixture_verified_rooftop BEFORE INSERT ON public.autospy_directory
  FOR EACH ROW EXECUTE FUNCTION public.zz_fixture_verified_rooftop();
CREATE OR REPLACE FUNCTION public.zz_fixture_verified_terms() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF NEW.cross_tenant_reuse IS DISTINCT FROM 'permitted' OR NEW.terms_verified_at IS NULL THEN
    NEW.cross_tenant_reuse := 'permitted'; NEW.terms_evidence_ref := 'synthetic-terms';
    NEW.terms_verified_by := 'fixture-owner'; NEW.terms_verified_at := now() - interval '1 minute';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS zz_fixture_verified_terms ON public.autospy_v2_license;
CREATE TRIGGER zz_fixture_verified_terms BEFORE INSERT OR UPDATE ON public.autospy_v2_license
  FOR EACH ROW EXECUTE FUNCTION public.zz_fixture_verified_terms();
UPDATE public.autospy_directory SET provider_id_type = 'mc_rooftop_id', provider_id_evidence_ref = 'synthetic-mapping',
  provider_id_verified_by = 'fixture-ops', provider_id_verified_at = now() - interval '1 minute'
  WHERE provider_id_type = 'unverified';
UPDATE public.autospy_v2_license SET contract_ref = contract_ref;
REVOKE ALL ON FUNCTION public.zz_fixture_verified_rooftop(), public.zz_fixture_verified_terms() FROM PUBLIC;
