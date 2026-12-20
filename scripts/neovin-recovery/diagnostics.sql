-- Read-only NeoVIN pipeline diagnostics. SELECT only; run with a read-only
-- role. Replace :tenant_id and :vin (psql variables) before running.
-- Nothing here calls a provider or writes a row.

-- 1. One VIN, raw response → build sheet → sticker record (tenant-scoped).
--    Shows every saved response for the VIN, the extracted sheet on the
--    listing, and the sticker record's stored pricing and reconciliation.
SELECT s.id, s.fetched_at, s.http_status, s.endpoint, s.payload_hash,
       s.payload->>'record_source'          AS record_source,
       s.payload->>'country'                AS record_country,
       s.payload->>'record_confidence'      AS record_confidence,
       s.payload->>'options_packages'       AS options_packages,
       s.payload->'installed_options_details' AS installed_options_details,
       s.payload->>'msrp'                   AS base_msrp,
       s.payload->>'delivery_charges'       AS destination,
       s.payload->>'installed_options_msrp' AS options_subtotal,
       s.payload->>'combined_msrp'          AS combined_msrp,
       s.payload->>'build_specs_msrp'       AS build_specs_msrp,
       s.payload->>'mc_msrp'                AS mc_msrp,
       s.payload->>'original_msrp'          AS original_msrp,
       s.payload->>'msrp_label'             AS msrp_label
FROM public.neovin_snapshots s
WHERE s.tenant_id = :'tenant_id' AND s.vin = :'vin'
ORDER BY s.fetched_at;

SELECT l.id, l.status, l.mc_attributes->'build_sheet'->>'parser_version' AS parser_version,
       l.mc_attributes->'build_sheet'->'source_snapshot' AS source_snapshot,
       l.mc_attributes->'build_sheet'->'packages' AS packages,
       l.mc_attributes->'build_sheet'->'options' AS options,
       l.mc_attributes->'build_sheet'->'pricing' AS pricing,
       l.epa_economy->>'annualFuelCost' AS epa_annual_fuel_cost,
       l.epa_economy->>'checkedAt' AS epa_checked_at,
       l.epa_economy->>'source' AS epa_source,
       l.epa_economy->>'vehicleId' AS epa_vehicle_id
FROM public.vehicle_listings l
WHERE l.tenant_id = :'tenant_id' AND l.vin = :'vin';

SELECT r.id, r.generation_status, r.published_at, r.reconciliation_status, r.reconciliation_difference,
       r.confidence_level, r.normalized_data_json->'pricing' AS printed_pricing,
       r.normalized_data_json->'packages' AS printed_packages,
       r.normalized_data_json->'options' AS printed_options
FROM public.factory_sticker_records r
JOIN public.vehicle_listings l ON l.id = r.vehicle_id
WHERE r.tenant_id = :'tenant_id' AND l.vin = :'vin';

-- 2. Where a named item appears in the saved response (e.g. :'needle' = 'ProPILOT').
SELECT s.id, k.key AS top_level_key
FROM public.neovin_snapshots s, jsonb_each(s.payload) k
WHERE s.tenant_id = :'tenant_id' AND s.vin = :'vin'
  AND position(:'needle' in k.value::text) > 0;

-- 3. Fleet impact for one tenant, using the highest-confidence then newest
--    saved response per VIN (an approximation of the recovery's choice).
WITH latest AS (
  SELECT DISTINCT ON (s.vin) s.vin, s.payload p
  FROM public.neovin_snapshots s
  WHERE s.tenant_id = :'tenant_id' AND s.endpoint LIKE '%/neovin/%'
  ORDER BY s.vin, (NULLIF(s.payload->>'record_confidence', ''))::numeric DESC NULLS LAST, s.fetched_at DESC
), j AS (
  SELECT l.id, l.mc_attributes->'build_sheet' bs, latest.p,
    (SELECT count(*) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(latest.p->'installed_options_details') = 'array'
       THEN latest.p->'installed_options_details' ELSE '[]' END) e WHERE e->>'type' = 'P') AS p_rows,
    (SELECT count(*) FROM jsonb_array_elements(COALESCE(l.mc_attributes->'build_sheet'->'packages', '[]')) e) AS sheet_packages,
    NULLIF(latest.p->>'build_specs_msrp', '')::numeric AS build_specs_msrp,
    NULLIF(latest.p->>'combined_msrp', '')::numeric AS combined_msrp,
    r.reconciliation_status, r.generation_status
  FROM public.vehicle_listings l
  JOIN latest ON latest.vin = l.vin
  LEFT JOIN public.factory_sticker_records r ON r.vehicle_id = l.id
  WHERE l.tenant_id = :'tenant_id' AND l.mc_attributes ? 'build_sheet'
)
SELECT count(*) AS listings,
       count(*) FILTER (WHERE bs->>'parser_version' IS NULL) AS stale_sheets,
       count(*) FILTER (WHERE p_rows > 0 AND sheet_packages = 0) AS packages_filed_as_options,
       count(*) FILTER (WHERE abs(build_specs_msrp - combined_msrp) > 100) AS build_spec_reference_differs,
       count(*) FILTER (WHERE abs(build_specs_msrp - combined_msrp) > 100 AND reconciliation_status = 'MATCHED') AS differs_but_matched,
       count(*) FILTER (WHERE abs(build_specs_msrp - combined_msrp) > 100 AND reconciliation_status = 'MATCHED'
                        AND generation_status = 'PUBLISHED') AS differs_matched_published,
       count(*) FILTER (WHERE (p->>'record_source') LIKE 'partial%') AS partial_provider_records
FROM j;
