// SYNTHETIC NeoVIN decode responses for fixture mode (INSTANT_VIN_FIXTURES=on)
// and the shared client fixtures. Written by hand in the provider's shape;
// every VIN, price and option is invented. No entry is a stored payload.
export const INSTANT_VIN_FIXTURES: Record<string, Record<string, unknown>> = {
  // Itemized options that reconcile to the combined MSRP on a full build record.
  "5N1DL1FS7TC000017": {
    vin: "5N1DL1FS7TC000017", year: "2026", make: "INFINITI", model: "QX60", trim: "Luxe", version: "Luxe AWD",
    body_type: "SUV", engine: "2.0L I4 Turbo", engine_size: "2.0", cylinders: "4",
    transmission: "Automatic", drivetrain: "AWD", fuel_type: "Premium Unleaded", doors: "4", std_seating: "7",
    msrp: "58650", delivery_charges: "1395", installed_options_msrp: "1595", combined_msrp: "61640",
    msrp_label: "combined_msrp", record_source: "build_specs", record_confidence: "98", decode_version: "2", country: "USA",
    options_packages: "L92,E10",
    installed_options_details: [
      { code: "L92", confidence: "High", msrp: "900", name: "Cargo Package", rule: "Unspecified", sale_price: "900", type: "P", verified: true },
      { code: "E10", confidence: "High", msrp: "695", name: "Premium Paint", rule: "Unspecified", sale_price: "695", type: "O", verified: true },
    ],
    exterior_color: { base: "Blue", code: "RCF", confidence: "1.0", msrp: "695", name: "Deep Bordeaux" },
    interior_color: { base: "Black", code: "G", confidence: "0.9", msrp: "", name: "Graphite Leather" },
    features: {
      STANDARD: [
        { category: "Safety", description: "Forward Emergency Braking", feature_type: "Collision Mitigation" },
        { category: "Infotainment", description: "12.3 Inch Display", feature_type: "Display" },
        { category: "Comfort & Convenience", description: "Tri-Zone Climate Control", feature_type: "Climate Control" },
      ],
      L92: [{ category: "Exterior", description: "Cargo Area Protector", feature_type: "Cargo" }],
    },
    warranty: { total: { distance: 60000, duration: 48 }, powertrain: { distance: 70000, duration: 72 } },
  },
  // Decodes to a vehicle with no build data: must answer unsupported or partial, never a priced sticker.
  "JN1BJ1CW0LW000029": {
    vin: "JN1BJ1CW0LW000029", year: "2020", make: "NISSAN", model: "Rogue Sport", trim: "SV",
    record_source: "used_mc_listing",
  },
};
