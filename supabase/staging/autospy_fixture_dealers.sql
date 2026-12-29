-- STAGING ONLY. Never apply to production. Adds the three fixture INFINITI
-- dealers that the autospy-jobs fixture provider (AUTOSPY_PROVIDER=fixture)
-- answers for, placed around a staging rooftop so competitor discovery finds
-- them. Set :lat and :lng to the staging rooftop's coordinates, for example
--   psql -v lat=41.7658 -v lng=-72.6734 -f supabase/staging/autospy_fixture_dealers.sql
-- Idempotent.
INSERT INTO public.autospy_directory (id, provider, provider_dealer_id, name, address, city, state, zip, domain, franchises, lat, lng, coverage)
VALUES
  ('fixture-infiniti-a', 'fixture', 'fixture-infiniti-a', 'Fixture INFINITI A', '1 Fixture Way', 'Fixture City', 'CT', '00001', 'fixture.invalid', ARRAY['INFINITI'], :lat + 0.10, :lng + 0.05, 'available'),
  ('fixture-infiniti-b', 'fixture', 'fixture-infiniti-b', 'Fixture INFINITI B', '2 Fixture Way', 'Fixture City', 'CT', '00002', 'fixture.invalid', ARRAY['INFINITI'], :lat - 0.12, :lng + 0.08, 'available'),
  ('fixture-infiniti-c', 'fixture', 'fixture-infiniti-c', 'Fixture INFINITI C', '3 Fixture Way', 'Fixture City', 'CT', '00003', 'fixture.invalid', ARRAY['INFINITI'], :lat + 0.04, :lng - 0.15, 'available')
ON CONFLICT (id) DO NOTHING;
