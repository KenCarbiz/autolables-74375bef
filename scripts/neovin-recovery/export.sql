-- Read-only export for the NeoVIN recovery dry run. SELECT only; run it with
-- a read-only role, one tenant per export:
--
--   psql "$READONLY_DATABASE_URL" -At -v tenant_id=<tenant uuid> \
--     -f scripts/neovin-recovery/export.sql > export.json
--
-- Produces one JSON document: the tenant's listings that hold a build sheet or
-- have saved NeoVIN responses, and those responses. Responses are matched on
-- tenant AND VIN, never on VIN alone. to_jsonb(s) is used for the snapshot row
-- so the export works whether or not the capture-metadata migration
-- (request_tier) has been applied.

WITH listings AS (
  SELECT l.id, l.vin, l.tenant_id, l.condition, l.updated_at,
         l.dealer_snapshot->>'country' AS listing_country,
         l.mc_attributes
  FROM public.vehicle_listings l
  WHERE l.tenant_id = :'tenant_id'::uuid
    AND l.archived_at IS NULL
    AND (
      l.mc_attributes ? 'build_sheet'
      OR EXISTS (
        SELECT 1 FROM public.neovin_snapshots s
        WHERE s.tenant_id = l.tenant_id AND s.vin = l.vin
      )
    )
),
snapshots AS (
  SELECT to_jsonb(s) - 'capture_context' - 'raw_key_count' AS row, s.vin, s.fetched_at, s.id
  FROM public.neovin_snapshots s
  WHERE s.tenant_id = :'tenant_id'::uuid
    AND s.vin IN (SELECT vin FROM listings)
)
SELECT json_build_object(
  'tenant_id', :'tenant_id',
  'exported_at', now(),
  'listings', COALESCE((SELECT json_agg(to_jsonb(x) ORDER BY x.id) FROM listings x), '[]'::json),
  'snapshots', COALESCE((SELECT json_agg(row ORDER BY vin, fetched_at, id) FROM snapshots), '[]'::json)
);
