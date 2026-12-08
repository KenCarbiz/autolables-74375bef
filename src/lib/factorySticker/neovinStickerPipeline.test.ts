// The production sticker path end to end, on provider-shaped responses:
// NeoVIN response → structuredSheet → listing mc_attributes →
// normalizeForSticker → planGeneration (the shared MSRP audit) → render data.
// No provider call, no I/O: the fixtures are synthetic copies of real shapes.

import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { structuredSheet } from "../../../supabase/functions/_shared/neovinSheet.ts";
import {
  PACKAGES_AND_EDGE_PRICES, QX80_PARTIAL_BUILD_SPECS,
} from "../../../supabase/tests/edgeShared/__fixtures__/neovinResponses.ts";
import { normalizeForSticker } from "../../../supabase/functions/factory-sticker-orchestrate/normalize.ts";
import {
  generationFingerprintPayload, planGeneration, sourceCaptureUnconfirmed, sourceProvenanceOf, staleSheetReasons,
  type GenerationPlan,
} from "./generationPlan";
import { NEOVIN_PARSER_VERSION } from "../../../supabase/functions/_shared/neovinExtract.ts";
import { adaptRenderData, type FactoryStickerTheme } from "./render/contract";
import { normalizeNeovin } from "./normalizeNeovin";
import { validateStickerData } from "./validate";
import { evaluateAutoPublish } from "./autoPublish";
import { buildListing, loadFixture, newStore, publishedDocs, runOrchestrate } from "./__acceptance__/harness";

const EPA_GASOLINE = {
  city: 16, highway: 21, combined: 18, annualFuelCost: 3350, ghgScore: 3, fuelType: "Premium Gasoline",
  co2TailpipeGpm: 491, rangeMiles: null,
};

const listingFor = (payload: unknown, ymm: string, trim: string, mc: Record<string, unknown> = {}) => {
  const sheet = structuredSheet(payload);
  if (!sheet) throw new Error("fixture produced no sheet");
  const vin = String((payload as { vin: string }).vin);
  return {
    id: `veh-${vin}`, vin, slug: vin.toLowerCase(), ymm, trim, condition: "new",
    mc_attributes: { specs_source: "neovin", make: ymm.split(" ")[1], ...mc, build_sheet: sheet },
    epa_economy: EPA_GASOLINE,
  };
};

const plan = (listing: ReturnType<typeof listingFor>) => {
  const normalized = normalizeForSticker(listing, {}, `https://autolabels.io/v/${listing.slug}`, "Factory Window Sticker");
  const p = planGeneration({
    vin: listing.vin, condition: "new", corroboratingCondition: null, corroboratingMake: null,
    manufacturer: null, stickerSettings: {}, dealerSettings: {}, normalized,
    templateVersion: "1.0.0", storedOverride: null,
  });
  return { normalized, plan: p };
};

const ready = (p: GenerationPlan) => {
  if (p.kind !== "ready") throw new Error(`plan is ${p.kind}`);
  return p;
};

describe("QX80 JN8AZ3BEXV9730011 (partial build specs): end to end through the production path", () => {
  const { normalized, plan: p } = plan(listingFor(QX80_PARTIAL_BUILD_SPECS, "2027 INFINITI QX80", "Luxe"));
  const rec = ready(p).reconciliation;
  const audit = rec.audit;

  it("itemizes 1,370, equal to the provider subtotal", () => {
    expect(audit.itemizedMsrp).toBe(1370);
    expect(normalized.optionsTotal).toBe(1370);
    const sub = audit.comparisons.find((c) => c.label === "installed_options_msrp")!;
    expect(sub).toMatchObject({ stated: 1370, calculated: 1370, status: "MATCHED" });
    expect(audit.subtotalBasis).toBe("msrp");
  });

  it("calculates 98,205, equal to the combined total", () => {
    expect(audit.calculatedTotal).toBe(98205);
    expect(audit.comparisons.find((c) => c.label === "combined_msrp")).toMatchObject({ stated: 98205, status: "MATCHED" });
  });

  it("reports the build-spec and MarketCheck reference totals 3,300 above it, by label", () => {
    const byLabel = Object.fromEntries(audit.comparisons.map((c) => [c.label, c]));
    expect(byLabel.build_specs_msrp).toMatchObject({ stated: 101505, difference: 3300, status: "REVIEW_REQUIRED", msrpLabel: true });
    expect(byLabel.mc_msrp).toMatchObject({ stated: 101505, difference: 3300, status: "REVIEW_REQUIRED" });
    expect(byLabel.original_msrp).toMatchObject({ stated: 102360, difference: 4155, status: "REVIEW_REQUIRED" });
  });

  it("is REVIEW_REQUIRED with the reference and partial-record reasons, never MATCHED", () => {
    expect(rec.status).toBe("REVIEW_REQUIRED");
    expect(audit.reasons).toEqual(expect.arrayContaining([
      "reference_total_differs:build_specs_msrp",
      "reference_total_differs:mc_msrp",
      "provider_record_partial",
    ]));
    expect(audit.reasons).not.toContain("combined_total_differs");
    expect(audit.reasons).not.toContain("options_subtotal_differs");
  });

  it("counts E10 Premium Paint once: the exterior color's 695 is a reference, never added", () => {
    expect(audit.paint).toEqual({ exteriorColorMsrp: 695, itemized: true });
    expect(audit.reasons).not.toContain("paint_charge_not_itemized");
    expect(normalized.data.options.filter((o) => /paint/i.test(o.name))).toHaveLength(1);
  });

  it("holds the sticker with a review reason that names the references", () => {
    const d = evaluateAutoPublish({
      hasBuildSheet: true, eligibility: { eligible: true, status: "eligible_new", reasons: [] },
      selection: { selectionStatus: "selected", downgrades: [], conflictingFields: [], hasTemplateDefinition: true },
      templateOverrideActive: false, reconciliation: rec, confidence: "HIGH",
      canonicalPassportUrl: "https://autolabels.io/v/x", qaChecks: {},
      completeness: { pass: true, code: "OK", missing: [], miscounted: [] },
      geometry: { pass: true, code: "OK", reasons: [] },
    });
    expect(d.autoPublish).toBe(false);
    expect(d.reviewReason).toMatch(/reference_total_differs:build_specs_msrp \(build_specs_msrp \$101,505\.00 vs calculated \$98,205\.00, \+\$3,300\.00\)/);
    expect(d.reviewReason).toContain("provider_record_partial");
  });

  it("exposes the same audit on the normalized output the orchestrator stores", () => {
    expect(normalized.msrpAudit).toEqual(audit);
  });

  it("carries the original factory warranty terms into the render contract", () => {
    expect(normalized.data.warranty).toEqual({
      basic: "Basic: 48 months / 60,000 miles",
      powertrain: "Powertrain: 72 months / 70,000 miles",
      corrosion: "Corrosion: 84 months / unlimited miles",
      roadside: "Roadside Assistance benefit: 48 months / unlimited miles",
      emissions: null,
    });
    expect(adaptRenderData(normalized.data).data.warranty?.sourceVerified).toBe(true);
  });
});

describe("packages, credits, $0, unknown prices, unverified and dealer-installed items through the production consumer", () => {
  const listing = listingFor(PACKAGES_AND_EDGE_PRICES, "2025 NISSAN Pathfinder", "Platinum");
  const { normalized, plan: p } = plan(listing);
  const audit = ready(p).reconciliation.audit;

  it("prints P packages once with their contents and the MSRP, never the sale price", () => {
    expect(normalized.data.packages.map((x) => [x.code, x.name, x.msrp, x.contents])).toEqual([
      ["P02", "Sensory Package", 2650, ["16 Speakers", "Driver Seat Memory"]],
      ["H01", "Premium Package", 7000, ["Surround View Monitor"]],
    ]);
  });

  it("keeps a credit negative, an explicit $0 at 0 and an unknown price unknown", () => {
    const byCode = Object.fromEntries(normalized.data.options.map((o) => [o.code, o]));
    expect(byCode.U99.msrp).toBe(-1900);
    expect(byCode["44H"].msrp).toBe(0);
    expect(byCode.ALLL.msrp).toBeNull();
    const printed = Object.fromEntries(adaptRenderData(normalized.data).data.equipment.options.map((o) => [o.code, o]));
    expect(printed.U99).toMatchObject({ price: -1900, priceStatus: "PRICED" });
    expect(printed["44H"]).toMatchObject({ price: 0, priceStatus: "PRICED" });
    expect(printed.ALLL.priceStatus).toBe("UNAVAILABLE");
    expect(printed.ALLL.price).toBeUndefined();
  });

  it("never prints an unverified or dealer-installed item, and lists both", () => {
    const codes = [...normalized.data.packages, ...normalized.data.options].map((x) => x.code);
    expect(codes).not.toContain("X99");
    expect(codes).not.toContain("CPA");
    expect(normalized.unverifiedOptions).toEqual(["Cargo Net"]);
    expect(normalized.dealerInstalledItems).toEqual(["Cargo Package"]);
    expect(audit.items.unverified).toEqual(["X99 Cargo Net"]);
    expect(audit.items.dealerInstalled).toEqual([{ item: "CPA Cargo Package", msrp: 320 }]);
  });

  it("itemizes MSRP 7,750 and sale price 7,250; neither is the provider's 6,220", () => {
    expect(audit.itemizedMsrp).toBe(7750);
    expect(audit.itemizedSalePrice).toBe(7250);
    expect(audit.subtotalBasis).toBe("neither");
    expect(audit.calculatedTotal).toBe(70450);
    expect(normalized.optionsTotal).toBe(7750);
  });

  it("names every gap as an actionable reason", () => {
    expect(audit.status).toBe("REVIEW_REQUIRED");
    expect(audit.reasons).toEqual([
      "installed_item_unpriced", "installed_code_without_detail", "unverified_items_present",
      "options_subtotal_differs", "combined_total_differs",
    ]);
    expect(audit.items.unpriced).toEqual(["ALLL Beige Leather"]);
    expect(audit.items.codesWithoutDetail).toEqual(["ZZ9"]);
  });

  it("prints an unpriced package as not priced, never INCLUDED", () => {
    const withUnpriced = { ...listing, mc_attributes: { ...listing.mc_attributes } };
    const sheet = { ...(withUnpriced.mc_attributes.build_sheet as Record<string, unknown>) };
    sheet.packages = [{ name: "Mystery Package", code: "M1", contents: [] }];
    withUnpriced.mc_attributes.build_sheet = sheet;
    const n = normalizeForSticker(withUnpriced, {}, "https://autolabels.io/v/x", "t");
    expect(n.data.packages[0]).toMatchObject({ msrp: null, unpriced: true });
    expect(adaptRenderData(n.data).data.equipment.packages[0].priceStatus).toBe("UNAVAILABLE");
  });
});

describe("decoded facts are read before the feed's top-level copies", () => {
  it("prints the decoded drivetrain and engine when the feed disagrees", () => {
    const listing = listingFor(QX80_PARTIAL_BUILD_SPECS, "2027 INFINITI QX80", "Luxe", {
      drivetrain: "FWD", engine: "2.0L I4",
      decoded_facts: { drivetrain: "4WD", engine: "3.5L V6 Twin Turbo", source: "neovin" },
    });
    const n = normalizeForSticker(listing, {}, "https://autolabels.io/v/x", "t");
    expect(n.data.mechanical?.engine).toBe("3.5L V6 Twin Turbo");
    expect(n.data.mechanical?.drivetrain).not.toBe("FWD");
  });
});

describe("library normalizer (normalizeNeovin) reads the new build sheet the same way", () => {
  const input = (payload: unknown, ymm: string) => ({
    listing: {
      id: "veh-1", vin: String((payload as { vin: string }).vin), ymm, condition: "new",
      mc_attributes: { specs_source: "neovin", options: [], build_sheet: structuredSheet(payload) as Record<string, unknown> },
    },
    dealer: { tenantId: "t1", name: "Dealer" },
    document: {
      documentId: "d1", passportUrl: "https://autolabels.io/v/x", templateVersion: "1.0.0",
      rendererVersion: "1.0.0", dataVersion: "1", generatedAt: "2026-12-01T00:00:00.000Z",
    },
  });

  it("keeps credits, $0 and unknown prices, excludes unverified and dealer-installed items, and validates", () => {
    const data = normalizeNeovin(input(PACKAGES_AND_EDGE_PRICES, "2025 NISSAN Pathfinder"));
    const opts = Object.fromEntries(data.equipment.options.map((o) => [o.code, o]));
    expect(opts.U99).toMatchObject({ price: -1900, priceStatus: "PRICED" });
    expect(opts["44H"]).toMatchObject({ price: 0, priceStatus: "NO_CHARGE" });
    expect(opts.ALLL.priceStatus).toBe("UNAVAILABLE");
    expect(opts.X99).toBeUndefined();
    expect(opts.CPA).toBeUndefined();
    expect(data.pricing.reconciliationStatus).toBe("REVIEW_REQUIRED");
    expect(data.pricing.reconciliationReasons).toEqual(expect.arrayContaining([
      "installed_item_unpriced", "installed_code_without_detail", "options_subtotal_differs",
    ]));
    expect(validateStickerData(data).errors).toEqual([]);
  });

  it("reaches the same QX80 verdict and carries the warranty", () => {
    const data = normalizeNeovin(input(QX80_PARTIAL_BUILD_SPECS, "2027 INFINITI QX80"));
    expect(data.pricing.calculatedTotalMsrp).toBe(98205);
    expect(data.pricing.reconciliationStatus).toBe("REVIEW_REQUIRED");
    expect(data.pricing.reconciliationReasons).toEqual(expect.arrayContaining([
      "reference_total_differs:build_specs_msrp", "reference_total_differs:mc_msrp", "provider_record_partial",
    ]));
    expect(data.warranty).toMatchObject({
      basic: "Basic: 48 months / 60,000 miles", corrosion: "Corrosion: 84 months / unlimited miles", sourceVerified: true,
    });
  });
});

describe("generation fingerprint follows the parser and the saved response", () => {
  const { normalized, plan: p } = plan(listingFor(QX80_PARTIAL_BUILD_SPECS, "2027 INFINITI QX80", "Luxe"));
  const r = ready(p);
  const sheetWith = (over: Record<string, unknown>) => ({
    ...(normalizedSheet()), ...over,
  });
  function normalizedSheet(): Record<string, unknown> {
    return { parser: "neovin-sheet", parser_version: 2, source_snapshot: { id: "snap-1", payload_hash: "h1", capture_status: "stored" } };
  }
  const fp = (sheet: Record<string, unknown>) => createHash("sha256").update(JSON.stringify(generationFingerprintPayload({
    data: normalized.data, templateFamilyId: r.profileFamily, templateVersion: "1.0.0", rendererVersion: "1.5.0",
    theme: r.theme as FactoryStickerTheme, passportUrl: "https://autolabels.io/v/x", templateOverride: null, sheet,
  }))).digest("hex");

  it("is stable for identical inputs", () => {
    expect(fp(sheetWith({}))).toBe(fp(sheetWith({})));
  });

  it("changes with the parser version", () => {
    expect(fp(sheetWith({ parser_version: 3 }))).not.toBe(fp(sheetWith({})));
    expect(fp(sheetWith({ parser_version: undefined }))).not.toBe(fp(sheetWith({})));
  });

  it("changes with the source snapshot id or payload hash", () => {
    expect(fp(sheetWith({ source_snapshot: { id: "snap-2", payload_hash: "h1", capture_status: "stored" } }))).not.toBe(fp(sheetWith({})));
    expect(fp(sheetWith({ source_snapshot: { id: "snap-1", payload_hash: "h2", capture_status: "stored" } }))).not.toBe(fp(sheetWith({})));
  });

  it("reads provenance from the build sheet as stored", () => {
    expect(sourceProvenanceOf(sheetWith({}))).toEqual({
      parser: "neovin-sheet", parser_version: 2, source_snapshot_id: "snap-1", payload_hash: "h1", capture_status: "stored",
    });
  });
});

describe("source capture gate (source_capture_unconfirmed)", () => {
  it("holds a new sticker whose sheet has no source snapshot or a failed capture", () => {
    expect(sourceCaptureUnconfirmed({}, false)).toBe(true);
    expect(sourceCaptureUnconfirmed({ source_snapshot: { capture_status: "failed" } }, false)).toBe(true);
    expect(sourceCaptureUnconfirmed({ source_snapshot: { capture_status: "stored" } }, false)).toBe(false);
    expect(sourceCaptureUnconfirmed({ source_snapshot: { capture_status: "deduplicated" } }, false)).toBe(false);
    expect(sourceCaptureUnconfirmed({ source_snapshot: { capture_status: "legacy_unknown" } }, false)).toBe(false);
  });

  it("never holds (or unpublishes) a vehicle that already has a published document", () => {
    expect(sourceCaptureUnconfirmed({}, true)).toBe(false);
    expect(sourceCaptureUnconfirmed({ source_snapshot: { capture_status: "failed" } }, true)).toBe(false);
  });

  it("holds a real-inventory sticker built from an unconfirmed sheet, then lets a published one regenerate", async () => {
    const fx = loadFixture();
    const vehicle = fx.vehicles.find((v) => {
      if (!v.bs) return false;
      const ext = ((v.bs.colors ?? {}) as { exterior?: { msrp?: number } }).exterior;
      return !ext?.msrp;
    })!;
    const base = buildListing(fx, vehicle);
    const clean = await runOrchestrate(base, newStore());
    if (clean.kind !== "filed" || !clean.autoPublish) throw new Error("expected a publishable fixture vehicle");

    const unconfirmed = {
      ...base,
      mc_attributes: { ...base.mc_attributes, build_sheet: { ...(base.mc_attributes.build_sheet as Record<string, unknown>), source_snapshot: undefined } },
    };
    const store = newStore();
    const held = await runOrchestrate(unconfirmed, store);
    expect(held.autoPublish).toBe(false);
    if (held.kind !== "filed") throw new Error("expected a filed document");
    expect(held.assessment.decision.blockers.map((b) => b.code)).toEqual(["source_capture_unconfirmed"]);

    const published = newStore();
    await runOrchestrate(base, published);
    expect(publishedDocs(published)).toHaveLength(1);
    const again = await runOrchestrate(unconfirmed, published, { regeneration: { reasonCode: "pdf_or_layout_problem" } });
    if (again.kind !== "filed") throw new Error("expected a filed document");
    expect(again.assessment.decision.blockers.map((b) => b.code)).not.toContain("source_capture_unconfirmed");
    expect(publishedDocs(published)).toHaveLength(1);
  }, 120_000);
});

describe("a decode record from another market", () => {
  // The QX80's earlier saved response is a Canadian record: its MSRP and
  // destination are in that market's terms. Synthetic copy of that shape.
  const canadian = {
    ...QX80_PARTIAL_BUILD_SPECS,
    country: "CA",
    record_confidence: "0",
    msrp: "107995",
    delivery_charges: "2495",
    combined_msrp: "111240",
    installed_options_msrp: "750",
    options_packages: "P10",
    installed_options_details: [
      { code: "P10", confidence: "High", msrp: "750", name: "Metallic Paint", rule: "Excludes", sale_price: "750", type: "O", verified: true },
    ],
    exterior_color: { base: "Gray", code: "KCN", confidence: "0.74", msrp: "750", name: "Dynamic Metal Metallic" },
  };

  it("is held for review even when its own totals agree", () => {
    const { plan: p } = plan(listingFor(canadian, "2027 INFINITI QX80", "Luxe"));
    const rec = ready(p).reconciliation;
    expect(rec.audit.reasons).toContain("provider_record_non_us_market");
    expect(rec.status).toBe("REVIEW_REQUIRED");
  });

  it("does not flag the US record", () => {
    const { plan: p } = plan(listingFor(QX80_PARTIAL_BUILD_SPECS, "2027 INFINITI QX80", "Luxe"));
    expect(ready(p).reconciliation.audit.reasons).not.toContain("provider_record_non_us_market");
  });
});

describe("a sheet written by the old extractor that was not rebuilt", () => {
  // The QX80's stored sheet as the old parser wrote it (synthetic copy of that
  // shape): three options, no packages, combined total only. It drops the
  // build_specs_msrp reference, so its own figures agree and the audit alone
  // cannot see the $3,300 gap.
  const legacySheet = {
    source: "neovin", generic: false, decoded_at: "2026-09-06T03:17:42.084Z",
    options: [
      { code: "N10", name: "INFINITI Radiant Silver Illuminated Kick Plates", msrp: 580 },
      { code: "H92", name: "USB Charging Cable Set (PIO)", msrp: 95 },
      { code: "E10", name: "Premium Paint", msrp: 695 },
    ],
    packages: [],
    pricing: { base_msrp: 94590, destination_charge: 2245, total_msrp: 98205 },
    colors: { exterior: { code: "KCN", name: "Dynamic Metal", msrp: 695 } },
  };

  it("names why it is stale; current and non-NeoVIN sheets are not judged", () => {
    expect(staleSheetReasons(legacySheet, NEOVIN_PARSER_VERSION)).toEqual(["missing_parser_version"]);
    expect(staleSheetReasons({ ...legacySheet, parser_version: 1 }, NEOVIN_PARSER_VERSION)).toEqual(["older_parser_version"]);
    expect(staleSheetReasons(structuredSheet(QX80_PARTIAL_BUILD_SPECS), NEOVIN_PARSER_VERSION)).toEqual([]);
    expect(staleSheetReasons({ ...legacySheet, source: "oem_sticker_upload" }, NEOVIN_PARSER_VERSION)).toEqual([]);
  });

  it("is never published on its own word, even though its figures agree", () => {
    const listing = {
      id: "veh-legacy", vin: "JN8AZ3BEXV9730011", slug: "legacy", ymm: "2027 INFINITI QX80", trim: "Luxe", condition: "new",
      mc_attributes: { specs_source: "neovin", make: "INFINITI", build_sheet: legacySheet },
      epa_economy: EPA_GASOLINE,
    };
    const { plan: p } = plan(listing as ReturnType<typeof listingFor>);
    const rec = ready(p).reconciliation;
    expect(rec.status).toBe("MATCHED");
    const d = evaluateAutoPublish({
      hasBuildSheet: true, eligibility: { eligible: true, status: "eligible_new", reasons: [] },
      selection: { selectionStatus: "selected", downgrades: [], conflictingFields: [], hasTemplateDefinition: true },
      templateOverrideActive: false, reconciliation: rec, confidence: "HIGH",
      canonicalPassportUrl: "https://autolabels.io/v/x", qaChecks: {},
      completeness: { pass: true, code: "OK", missing: [], miscounted: [] },
      geometry: { pass: true, code: "OK", reasons: [] },
      staleSheetReasons: staleSheetReasons(legacySheet, NEOVIN_PARSER_VERSION),
    });
    expect(d.autoPublish).toBe(false);
    expect(d.blockers.map((b) => b.code)).toEqual(["build_sheet_stale"]);
    expect(d.reviewReason).toContain("missing_parser_version");
  });

  it("holds a real-inventory listing kept in its stored form through the production steps", async () => {
    const fx = loadFixture();
    const vehicle = fx.vehicles.find((v) => v.bs);
    if (!vehicle) throw new Error("fixture has no vehicle with a build sheet");
    const out = await runOrchestrate(buildListing(fx, vehicle, { legacyParser: true }), newStore());
    if (out.kind !== "filed") throw new Error(`expected a filed document, got ${out.kind}`);
    expect(out.autoPublish).toBe(false);
    expect(out.assessment.decision.blockers.map((b) => b.code)).toContain("build_sheet_stale");
  }, 120_000);
});

describe("a combined option listed beside its parts", () => {
  // Synthetic: the shape two real 2027 QX60 decodes take, where the combined
  // paint option and the options it combines are all listed as installed.
  const payload = {
    ...QX80_PARTIAL_BUILD_SPECS,
    msrp: "60000", delivery_charges: "1500", combined_msrp: "63400", installed_options_msrp: "1900",
    build_specs_msrp: "63400", mc_msrp: "63400", original_msrp: "63400", msrp_label: "build_specs_msrp",
    record_source: "build_specs",
    options_packages: "TTP,TT,SP",
    exterior_color: { base: "White", code: "QAB", confidence: "1.0", msrp: "", name: "Moonbow Blue" },
    installed_options_details: [
      { code: "TTP", name: "Two-Tone + Super Premium Paint", msrp: "1900", sale_price: "1900", type: "O", verified: true, confidence: "High", rule: "Unspecified" },
      { code: "TT", name: "Two-Tone Paint", msrp: "1000", sale_price: "1000", type: "O", verified: true, confidence: "High", rule: "Unspecified" },
      { code: "SP", name: "Super Premium Paint", msrp: "900", sale_price: "900", type: "O", verified: true, confidence: "High", rule: "Unspecified" },
    ],
  };

  it("prints and counts the combined charge once in the orchestrator path", () => {
    const { normalized, plan: p } = plan(listingFor(payload, "2027 INFINITI QX60", "Autograph"));
    const audit = ready(p).reconciliation.audit;
    expect(normalized.data.options.map((o) => o.name)).toEqual(["Two-Tone + Super Premium Paint"]);
    expect(audit.itemizedMsrp).toBe(1900);
    expect(audit.calculatedTotal).toBe(63400);
    expect(audit.status).toBe("MATCHED");
  });

  it("does the same in the library normalizer", () => {
    const data = normalizeNeovin({
      listing: {
        id: "veh-c", vin: String(payload.vin), ymm: "2027 INFINITI QX60", condition: "new",
        mc_attributes: { specs_source: "neovin", options: [], build_sheet: structuredSheet(payload) as Record<string, unknown> },
      },
      dealer: { tenantId: "t1", name: "Dealer" },
      document: {
        documentId: "d1", passportUrl: "https://autolabels.io/v/x", templateVersion: "1.0.0",
        rendererVersion: "1.0.0", dataVersion: "1", generatedAt: "2026-12-01T00:00:00.000Z",
      },
    });
    expect(data.equipment.options.map((o) => o.name)).toEqual(["Two-Tone + Super Premium Paint"]);
    expect(data.pricing.calculatedTotalMsrp).toBe(63400);
  });
});
