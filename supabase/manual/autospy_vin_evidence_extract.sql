-- Read-only extract for the AutoSpy VIN evidence dry run.
-- Returns one JSON document: the rooftop's live new inventory, the latest
-- stored decode fields for those VINs, and any OEM/MarketPASS evidence.
-- No writes, no provider calls. Feed it to scripts/autospy-vin-evidence-dryrun.ts.
-- Set the store id in the params CTE.
WITH params AS (SELECT '45cdc1e0-7e88-4b44-9d07-27369d74ab21'::uuid AS store_id),
live AS (
  SELECT si.vin, si.year, si.make, si.model, si.trim, si.drivetrain, si.body, si.engine, si.transmission,
         si.exterior_color, si.interior_color, si.msrp, si.last_seen_at
  FROM public.store_inventory si, params
  WHERE si.store_id = params.store_id AND si.condition = 'new' AND si.presence = 'present' AND si.retired_at IS NULL
),
dec AS (
  SELECT DISTINCT ON (n.vin) n.vin, n.fetched_at,
         jsonb_build_object(
           'vin', n.payload->'vin', 'year', n.payload->'year', 'make', n.payload->'make', 'model', n.payload->'model',
           'trim', n.payload->'trim', 'version', n.payload->'version', 'body_type', n.payload->'body_type',
           'engine', n.payload->'engine', 'transmission', n.payload->'transmission', 'drivetrain', n.payload->'drivetrain',
           'exterior_color', n.payload->'exterior_color', 'interior_color', n.payload->'interior_color',
           'installed_equipment', (SELECT jsonb_object_agg(k, true) FROM jsonb_object_keys(CASE WHEN jsonb_typeof(n.payload->'installed_equipment') = 'object' THEN n.payload->'installed_equipment' ELSE '{}'::jsonb END) k),
           'installed_options_details', (SELECT jsonb_agg(jsonb_build_object('code', o->'code')) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(n.payload->'installed_options_details') = 'array' THEN n.payload->'installed_options_details' ELSE '[]'::jsonb END) o),
           'options_packages', n.payload->'options_packages', 'msrp', n.payload->'msrp', 'installed_options_msrp', n.payload->'installed_options_msrp',
           'delivery_charges', n.payload->'delivery_charges', 'combined_msrp', n.payload->'combined_msrp', 'decode_version', n.payload->'decode_version'
         ) AS payload
  FROM public.neovin_snapshots n JOIN live USING (vin)
  WHERE n.http_status = 200
  ORDER BY n.vin, n.fetched_at DESC
)
SELECT jsonb_build_object(
  'storeId', (SELECT store_id FROM params),
  'extractedAt', now(),
  'vehicles', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'vin', vin, 'year', year, 'make', make, 'model', model, 'trim', trim, 'drivetrain', drivetrain, 'body', body,
      'engine', engine, 'transmission', transmission, 'exteriorColor', exterior_color, 'interiorColor', interior_color,
      'msrp', msrp, 'observedAt', coalesce(last_seen_at, now())) ORDER BY vin) FROM live), '[]'),
  'decodes', coalesce((SELECT jsonb_agg(jsonb_build_object('vin', vin, 'fetchedAt', fetched_at, 'payload', payload) ORDER BY vin) FROM dec), '[]'),
  'marketpassVins', coalesce((SELECT jsonb_agg(DISTINCT m.vin) FROM public.mp_vehicle_masters m JOIN live USING (vin)), '[]'),
  'registryVins', coalesce((SELECT jsonb_agg(r.vin) FROM public.autospy_vin_registry r JOIN live USING (vin)), '[]')
) AS extract;
