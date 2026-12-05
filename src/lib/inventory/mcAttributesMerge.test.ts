import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DECODE_OWNED_KEYS, DECODED_FACT_FIELDS, mergeFeedMcAttributes, sameFact,
} from "../../../supabase/functions/_shared/mcAttributesMerge.ts";
import { structuredSheet } from "../../../supabase/functions/_shared/neovinSheet.ts";
import { liftedFromSheet } from "../../../supabase/functions/_shared/neovinRecovery.ts";
import { QX80_PARTIAL_BUILD_SPECS } from "../../../supabase/functions/_shared/__fixtures__/neovinResponses.ts";

const NOW = "2026-12-02T03:00:00.000Z";
const LATER = "2026-12-03T03:00:00.000Z";

// A decoded listing as marketcheck-specs / saved-response recovery leave it.
const decodedPrior = (): Record<string, unknown> => {
  const sheet = {
    ...structuredSheet(QX80_PARTIAL_BUILD_SPECS)!,
    source_snapshot: {
      id: "snap-qx80", payload_hash: "abc123", endpoint: "/v2/decode/car/neovin/{vin}/specs",
      request_tier: "neovin_strict", fetched_at: "2026-09-06T00:00:00.000Z", capture_status: "stored",
    },
    reviewed_overrides: { exterior_color: { name: "Dynamic Metal", by: "manager" } },
  };
  return {
    ...liftedFromSheet(sheet),
    build_sheet: sheet,
    decoded_facts: {
      engine: "3.5L V6 Twin Turbo", engine_size: 3.5, cylinders: 6, transmission: "9-Speed Automatic",
      drivetrain: "4WD", fuel_type: "Premium Unleaded", body_type: "SUV", doors: 4, seating_capacity: 7,
      std_seating: 7, city_mpg: 16, highway_mpg: 21, combined_mpg: 18,
      source: "neovin", source_snapshot_id: "snap-qx80", parser_version: 2, decoded_at: "2026-09-06T00:00:00.000Z",
    },
    specs_source: "neovin", specs_decoded_at: "2026-09-06T00:00:00.000Z", specs_attempts: 1,
    specs_last_outcome: { code: "rebuilt_from_snapshot", at: "2026-12-01T00:00:00.000Z" },
    options: ["INFINITI Radiant Silver Illuminated Kick Plates", "Premium Paint"],
    features: ["Adaptive Cruise Control"],
    engine: "3.5L V6 Twin Turbo", drivetrain: "4WD", city_mpg: 16,
    msrp: 99000, dom: 10,
  };
};

// What marketcheck-sync builds from one feed row: the build object spread, aliases, listing facts.
const feedRow = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  year: 2027, make: "INFINITI", model: "QX80", trim: "Luxe",
  msrp: 101000, exterior_color: "Dynamic Metal", interior_color: "Sepia",
  engine: "3.5L V6 Twin Turbo", transmission: "Automatic", drivetrain: "4WD", fuel_type: "Premium Unleaded",
  body_type: "SUV", doors: 4, cylinders: 6, city_mpg: 16, highway_mpg: 21, engine_size: 3.5,
  seating: 7, std_seating: 7, dom: 11, vdp_url: "https://dealer.example/qx80",
  features: null, options: null,
  ...over,
});

describe("mergeFeedMcAttributes: a feed refresh cannot remove what the decode owns", () => {
  it("keeps the build sheet with its canonical record, option metadata, pricing, warranty, source snapshot and overrides", () => {
    const prior = decodedPrior();
    const merged = mergeFeedMcAttributes(prior, feedRow(), NOW);
    expect(merged.build_sheet).toEqual(prior.build_sheet);
    const sheet = merged.build_sheet as Record<string, unknown>;
    expect((sheet.canonical as { installed: unknown[] }).installed).toHaveLength(3);
    expect((sheet.options as Array<Record<string, unknown>>).find((o) => o.code === "E10"))
      .toMatchObject({ msrp: 695, verified: true, provider_type: "O" });
    expect(sheet.pricing).toEqual({ base_msrp: 94590, destination_charge: 2245, total_msrp: 98205 });
    expect(sheet.warranty).toBeTruthy();
    expect(sheet.source_snapshot).toMatchObject({ id: "snap-qx80", payload_hash: "abc123", capture_status: "stored" });
    expect(sheet.parser_version).toBe(2);
    expect(sheet.reviewed_overrides).toEqual(prior.build_sheet && (prior.build_sheet as Record<string, unknown>).reviewed_overrides);
  });

  it("keeps the lifted factory pricing, warranty, MSRP variants and decode provenance", () => {
    const prior = decodedPrior();
    const merged = mergeFeedMcAttributes(prior, feedRow(), NOW);
    for (const k of ["base_msrp", "delivery_charges", "total_msrp", "installed_options_msrp", "factory_warranty",
      "msrp_variants", "msrp_label", "neovin_confidence", "taxonomy", "specs_source", "specs_decoded_at",
      "specs_attempts", "specs_last_outcome", "decoded_facts"]) {
      expect(merged[k], k).toEqual(prior[k]);
    }
    expect((merged.decoded_facts as Record<string, unknown>).source_snapshot_id).toBe("snap-qx80");
  });

  it("names every key the decode lifts to the top level", () => {
    const sheet = { ...structuredSheet(QX80_PARTIAL_BUILD_SPECS)!, dimensions_raw: { length: 1 }, country: "USA", electric_range: 1 };
    const lifted = Object.keys(liftedFromSheet(sheet));
    expect(lifted.length).toBeGreaterThan(5);
    for (const k of lifted) expect(DECODE_OWNED_KEYS as readonly string[], k).toContain(k);
  });

  it("takes listing facts from the feed", () => {
    const merged = mergeFeedMcAttributes(decodedPrior(), feedRow(), NOW);
    expect(merged.msrp).toBe(101000);
    expect(merged.dom).toBe(11);
    expect(merged.vdp_url).toBe("https://dealer.example/qx80");
  });

  it("keeps decoded equipment lists when the feed sends its own", () => {
    const merged = mergeFeedMcAttributes(decodedPrior(), feedRow({ options: ["Feed Option"], features: ["Feed Feature"] }), NOW);
    expect(merged.options).toEqual(["INFINITI Radiant Silver Illuminated Kick Plates", "Premium Paint"]);
    expect(merged.features).toEqual(["Adaptive Cruise Control"]);
  });
});

describe("mergeFeedMcAttributes: mechanical facts belong to the decode; disagreements are recorded", () => {
  it("keeps the decoded value and records the feed's in field_conflicts", () => {
    const merged = mergeFeedMcAttributes(decodedPrior(), feedRow({ drivetrain: "AWD", city_mpg: 15 }), NOW);
    expect(merged.drivetrain).toBe("4WD");
    expect(merged.city_mpg).toBe(16);
    expect(merged.field_conflicts).toEqual({
      drivetrain: { decoded: "4WD", feed: "AWD", observed_at: NOW },
      city_mpg: { decoded: 16, feed: 15, observed_at: NOW },
      transmission: { decoded: "9-Speed Automatic", feed: "Automatic", observed_at: NOW },
    });
  });

  it("keeps the first observed_at for an unchanged conflict, so a nightly sync rewrites nothing", () => {
    const first = mergeFeedMcAttributes(decodedPrior(), feedRow({ drivetrain: "AWD" }), NOW);
    const second = mergeFeedMcAttributes(first, feedRow({ drivetrain: "AWD" }), LATER);
    expect((second.field_conflicts as Record<string, { observed_at: string }>).drivetrain.observed_at).toBe(NOW);
    expect(second).toEqual(first);
    const changed = mergeFeedMcAttributes(first, feedRow({ drivetrain: "FWD" }), LATER);
    expect((changed.field_conflicts as Record<string, unknown>).drivetrain).toEqual({ decoded: "4WD", feed: "FWD", observed_at: LATER });
  });

  it("clears a conflict once the feed agrees, and ignores formatting differences", () => {
    const first = mergeFeedMcAttributes(decodedPrior(), feedRow({ drivetrain: "AWD" }), NOW);
    const agreed = mergeFeedMcAttributes(first, feedRow({ drivetrain: "4wd", transmission: "9-speed automatic", city_mpg: "16" }), LATER);
    expect(agreed.field_conflicts).toBeUndefined();
    expect(sameFact(3.5, "3.5")).toBe(true);
    expect(sameFact("All-Wheel Drive", "AWD")).toBe(false);
  });

  it("fills a mechanical fact the feed omitted from the decode, without a conflict", () => {
    const merged = mergeFeedMcAttributes(decodedPrior(), feedRow({ combined_mpg: undefined, transmission: null }), NOW);
    expect(merged.combined_mpg).toBe(18);
    expect(merged.transmission).toBe("9-Speed Automatic");
    expect(merged.field_conflicts).toBeUndefined();
  });

  it("leaves a listing without decoded facts on the feed's values, as before", () => {
    const prior = decodedPrior();
    delete prior.decoded_facts;
    const merged = mergeFeedMcAttributes(prior, feedRow({ drivetrain: "AWD" }), NOW);
    expect(merged.drivetrain).toBe("AWD");
    expect(merged.field_conflicts).toBeUndefined();
    expect(merged.build_sheet).toEqual(prior.build_sheet);
  });

  it("never drops field_conflicts it does not recompute", () => {
    const other = { exterior_color: { decoded: "Dynamic Metal", feed: "Gray", observed_at: NOW } };
    const merged = mergeFeedMcAttributes({ ...decodedPrior(), field_conflicts: other }, feedRow({ drivetrain: "AWD" }), LATER);
    expect(merged.field_conflicts).toMatchObject({ ...other, drivetrain: { decoded: "4WD", feed: "AWD", observed_at: LATER } });
    const legacy = decodedPrior();
    delete legacy.decoded_facts;
    expect(mergeFeedMcAttributes({ ...legacy, field_conflicts: other }, feedRow(), LATER).field_conflicts).toEqual(other);
  });

  it("covers every decoded_facts field the contract names", () => {
    expect([...DECODED_FACT_FIELDS]).toEqual([
      "engine", "engine_size", "cylinders", "transmission", "drivetrain", "fuel_type", "body_type",
      "doors", "seating_capacity", "std_seating", "city_mpg", "highway_mpg", "combined_mpg",
    ]);
  });
});

describe("the nightly sync writes mc_attributes only through the merge", () => {
  const src = readFileSync(join(__dirname, "../../../supabase/functions/marketcheck-sync/index.ts"), "utf8");
  it("builds the feed attributes and merges them, never spreading its own decode-owned copy", () => {
    expect(src).toContain('import { mergeFeedMcAttributes } from "../_shared/mcAttributesMerge.ts"');
    expect(src).toMatch(/const mcAttrs = mergeFeedMcAttributes\(priorMc, feedAttrs, new Date\(\)\.toISOString\(\)\)/);
    expect(src).not.toMatch(/const DECODE_OWNED_KEYS/);
    expect(src.match(/mc_attributes: /g)?.length).toBe(1);
  });
});
