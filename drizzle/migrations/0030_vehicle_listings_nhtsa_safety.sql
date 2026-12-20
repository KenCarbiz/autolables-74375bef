-- Cache for the NHTSA 5-Star Safety Ratings read by factory-sticker-orchestrate
-- (supabase/functions/_shared/nhtsaSafety.ts). The sticker uses the ratings it
-- just read even before this column exists; the column only saves repeat calls.
ALTER TABLE public.vehicle_listings
  ADD COLUMN IF NOT EXISTS nhtsa_safety jsonb;

COMMENT ON COLUMN public.vehicle_listings.nhtsa_safety IS
  'NHTSA SafetyRatings match for the generated window sticker: status, seat ratings, VehicleIds, match evidence, checkedAt, version.';

NOTIFY pgrst, 'reload schema';
