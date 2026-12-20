// NeoVIN decode responses for tests.
//
// SYNTHETIC. Every fixture here was written by hand. The field names, value
// types and nesting copy the saved production responses read on 2026-12-01
// (prices as strings, `options_packages` as a comma-separated string, item
// `verified` true/false/null, features keyed by option code with "STANDARD"
// for standard equipment, warranty `{ duration, distance }`), so the parser is
// tested against the shape it actually receives. Values are invented except
// where a comment says otherwise. No fixture is a stored payload.

/** Mirrors the audited 2027 INFINITI QX80 response shape and figures: three
 *  itemized options totalling 1,370, a combined MSRP built from them, and a
 *  provider build-spec reference 3,300 higher. Feature and equipment lists are
 *  trimmed. The figures are audit expectations only, never production values. */
export const QX80_PARTIAL_BUILD_SPECS = {
  vin: "JN8AZ3BEXV9730011",
  year: "2027",
  make: "INFINITI",
  model: "QX80",
  trim: "Luxe",
  version: "Luxe 4WD",
  msrp: "94590",
  delivery_charges: "2245",
  combined_msrp: "98205",
  installed_options_msrp: "1370",
  mc_msrp: "101505",
  build_specs_msrp: "101505",
  original_msrp: "102360",
  msrp_label: "build_specs_msrp",
  record_source: "partial_build_specs",
  record_confidence: "95",
  listing_confidence: "mc_build_specs",
  trim_confidence: "spec_data",
  decode_version: "2",
  country: "USA",
  options_packages: "N10,H92,E10",
  installed_options_details: [
    { code: "N10", confidence: "High", msrp: "580", name: "INFINITI Radiant Silver Illuminated Kick Plates", rule: "Unspecified", sale_price: "580", type: "O", verified: null },
    { code: "H92", confidence: "High", msrp: "95", name: "USB Charging Cable Set (PIO)", rule: "Unspecified", sale_price: "95", type: "O", verified: null },
    { code: "E10", confidence: "High", msrp: "695", name: "Premium Paint", rule: "Excludes", sale_price: "695", type: "O", verified: true },
  ],
  exterior_color: { base: "Gray", code: "KCN", confidence: "1.0", msrp: "695", name: "Dynamic Metal" },
  interior_color: { base: "Brown", code: "P", confidence: "0.76", msrp: "", name: "Sepia Brown Perforated Leather" },
  features: {
    STANDARD: [
      { category: "Exterior", description: "Door Entry Light", feature_type: "Illuminated" },
      { category: "Infotainment", description: "14 Speakers", feature_type: "Audio Speakers" },
      { category: "Comfort & Convenience", description: "Adaptive Cruise Control", feature_type: "Cruise Control" },
    ],
    N10: [{ category: "Interior", description: "Door Sill Protector", feature_type: "Illuminated" }],
  },
  high_value_features: {
    STANDARD: [{ category: "Exterior", description: "Upgrade Paint" }],
  },
  warranty: {
    total: { distance: 60000, duration: 48 },
    powertrain: { distance: 70000, duration: 72 },
    anti_corrosion: { distance: 9999999, duration: 84 },
    roadside_assistance: { distance: 9999999, duration: 48 },
  },
  rating: { rollover: 3, roof_strength: "-", safety: { front: 3, overall: 4, side: 5 } },
  installed_equipment: {
    STANDARD: [{ item: "Cruise control", value: "ProPILOT Assist 1.1", category: "Comfort & Convenience", location: "", attribute: "manufacturer's name" }],
  },
};

/** Packages as `type: "P"` rows with no nested contents; contents arrive in
 *  `features[code]`. A discount rule with a separate sale price, a credit, an
 *  explicit $0 item, an unpriced item, a dealer-installed item and a code that
 *  `options_packages` lists without a detail row. */
export const PACKAGES_AND_EDGE_PRICES = {
  vin: "5N1AL1FS0SC000001",
  msrp: "61250",
  delivery_charges: "1450",
  combined_msrp: "69420",
  installed_options_msrp: "6220",
  options_packages: "P02,H01,X99,U99,44H,ALLL,CPA,ZZ9",
  installed_options_details: [
    { code: "P02", confidence: "High", msrp: "2650", name: "Sensory Package", rule: "Requires And Excludes", sale_price: "2650", type: "P", verified: true },
    { code: "H01", confidence: "High", msrp: "7000", name: "Premium Package", rule: "Discount", sale_price: "6500", type: "P", verified: true },
    { code: "X99", confidence: "Low", msrp: "320", name: "Cargo Net", rule: "Unspecified", sale_price: "320", type: "O", verified: false },
    { code: "U99", confidence: "Medium", msrp: "-1900", name: "Hybrid Discount", rule: "Unspecified", sale_price: "-1900", type: "O", verified: null },
    { code: "44H", confidence: "Medium", msrp: "0", name: "Ten-Speed Automatic Transmission", rule: "Unspecified", sale_price: "0", type: "O", verified: null },
    { code: "ALLL", confidence: "Medium", msrp: "", name: "Beige Leather", rule: "Excludes", sale_price: "", type: "Interior", verified: true },
  ],
  installed_options: [
    { code: "CPA", name: "Cargo Package", msrp: "320", sale_price: "320", type: "O", dio: true },
  ],
  features: {
    STANDARD: [{ category: "Interior", description: "Front Seat Reclining", feature_type: "Front Seats Adjustment" }],
    P02: [
      { category: "Infotainment", description: "16 Speakers", feature_type: "Audio Speakers" },
      { category: "Interior", description: "Driver Seat Memory", feature_type: "Front Seats Adjustment" },
    ],
    H01: [{ category: "Safety", description: "Surround View Monitor", feature_type: "Camera" }],
  },
};

/** The same item in two collections with different prices: a conflict to surface, not to sum. */
export const OVERLAPPING_COLLECTIONS = {
  vin: "1HGCM82633A000002",
  msrp: "30000",
  options_packages: "A1,B2",
  installed_options_details: [
    { code: "A1", name: "Roof Rails", msrp: "400", type: "O", verified: true },
  ],
  installed_options: [
    { code: "A1", name: "Roof Rails", msrp: "450", type: "O", verified: true },
    { code: "B2", name: "Splash Guards", msrp: "150", type: "O" },
    { name: "Roof Rails", msrp: "400" },
  ],
};

/** Warranty and colors with no equipment and no factory pricing. */
export const FACTS_ONLY = {
  vin: "1HGCM82633A000003",
  warranty: { total: { distance: 36000, duration: 36 }, powertrain: { distance: 60000, duration: 60 } },
  exterior_color: { code: "NH731P", name: "Crystal Black Pearl", msrp: "0" },
  record_source: "used_mc_listing",
};

/** Available options only: must never become installed equipment. */
export const AVAILABLE_ONLY = {
  vin: "1HGCM82633A000004",
  msrp: "28000",
  available_options_details: [{ code: "SR1", name: "Sunroof", msrp: "1200", type: "O" }],
};
