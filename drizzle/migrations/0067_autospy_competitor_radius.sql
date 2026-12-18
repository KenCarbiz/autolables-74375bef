-- Expand only the competitor discovery preference. Does not modify any
-- entitlement, territory, watchlist membership, provider, spend, or release gate.
ALTER TABLE public.autospy_watchlists
  DROP CONSTRAINT IF EXISTS autospy_watchlists_radius_miles_check,
  ADD CONSTRAINT autospy_watchlists_radius_miles_check CHECK (radius_miles BETWEEN 1 AND 500);
