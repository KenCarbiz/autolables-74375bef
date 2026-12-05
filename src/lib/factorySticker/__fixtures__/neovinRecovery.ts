// Recovery fixtures for tests.
//
// SYNTHETIC. Built from the hand-written responses in neovinResponses.ts; no
// value here is a stored payload or a production row. The QX80 pair mirrors
// the audited case: an earlier Canadian record (record confidence 0, Canadian
// MSRP, one package code) and a later US record (confidence 95), both saved
// for the same tenant and VIN.

import { QX80_PARTIAL_BUILD_SPECS } from "../../../../supabase/functions/_shared/__fixtures__/neovinResponses.ts";

export const QX80_VIN = QX80_PARTIAL_BUILD_SPECS.vin;
export const TENANT = "3f0f97f5-0000-4000-8000-000000000001";
export const OTHER_TENANT = "9a9a9a9a-0000-4000-8000-000000000002";
export const LISTING_ID = "54f4b9a8-0000-4000-8000-000000000003";

/** The earlier Canadian decode record for the same VIN. */
export const QX80_CANADIAN_RECORD = {
  vin: QX80_VIN,
  year: "2027",
  make: "INFINITI",
  model: "QX80",
  trim: "Luxe",
  msrp: "107995",
  delivery_charges: "2595",
  combined_msrp: "110590",
  record_source: "build_specs",
  record_confidence: "0",
  country: "CA",
  options_packages: "P10",
  installed_options_details: [
    { code: "P10", confidence: "Low", msrp: "", name: "Luxe Package", rule: "Unspecified", sale_price: "", type: "P", verified: null },
  ],
  features: { STANDARD: [{ category: "Exterior", description: "Door Entry Light", feature_type: "Illuminated" }] },
};

/** neovin_snapshots rows: the US record at 95 and the Canadian record at 0. */
export const QX80_SNAPSHOT_US = {
  id: "snap-us-0906", tenant_id: TENANT, vin: QX80_VIN,
  endpoint: `https://api.marketcheck.com/v2/decode/car/neovin/${QX80_VIN}/specs?api_key=***`,
  payload: QX80_PARTIAL_BUILD_SPECS, payload_hash: "hash-us-0906", http_status: 200,
  fetched_at: "2026-09-06T14:02:11Z", request_tier: null,
};
export const QX80_SNAPSHOT_CA = {
  id: "snap-ca-0728", tenant_id: TENANT, vin: QX80_VIN,
  endpoint: `https://api.marketcheck.com/v2/decode/car/neovin/${QX80_VIN}/specs?api_key=***`,
  payload: QX80_CANADIAN_RECORD, payload_hash: "hash-ca-0728", http_status: 200,
  fetched_at: "2026-07-28T09:41:00Z", request_tier: null,
};

/**
 * The listing's sheet as the pre-canonical parser wrote it from the US record:
 * no parser_version, no source_snapshot, the feature map's option code ("N10")
 * and its "STANDARD" group filed as display categories, and no warranty
 * (that parser could not read `{ duration, distance }`). Produced by running
 * the parser at the commit before the canonical extractor on the synthetic
 * QX80 response.
 */
export const QX80_OLD_SHEET = {
  packages: [],
  options: [
    { name: "INFINITI Radiant Silver Illuminated Kick Plates", code: "N10", msrp: 580 },
    { name: "USB Charging Cable Set (PIO)", code: "H92", msrp: 95 },
    { name: "Premium Paint", code: "E10", msrp: 695 },
  ],
  key_features: { STANDARD: ["Upgrade Paint"] },
  standard: {
    STANDARD: ["Door Entry Light", "14 Speakers", "Adaptive Cruise Control"],
    N10: ["Door Sill Protector"],
  },
  generic: false,
  pricing: { base_msrp: 94590, destination_charge: 2245, total_msrp: 98205 },
  colors: {
    exterior: { name: "Dynamic Metal", code: "KCN", msrp: 695 },
    interior: { name: "Sepia Brown Perforated Leather", code: "P" },
  },
  installed_options_msrp: 1370,
  msrp_variants: { mc_msrp: 101505, original_msrp: 102360, build_specs_msrp: 101505 },
  msrp_label: "build_specs_msrp",
  confidence: { record_confidence: "95", listing_confidence: "mc_build_specs", trim_confidence: "spec_data" },
  country: "USA",
  taxonomy: { decode_version: "2", record_source: "partial_build_specs" },
  decoded_at: "2026-09-06T14:02:11.000Z",
  source: "neovin",
  request_tier: "neovin_strict",
};
