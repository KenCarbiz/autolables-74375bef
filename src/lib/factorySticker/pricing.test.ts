import { describe, expect, it } from "vitest";
import {
  auditFactoryMsrp,
  derivePriceStatus,
  MATCHED_MAX_DIFF,
  MINOR_VARIATION_MAX_DIFF,
  PricingInputError,
  reconcileMsrp,
  type MsrpAuditInput,
  type MsrpAuditItem,
  type MsrpReconciliationInput,
} from "./pricing";

const base = (over: Partial<MsrpReconciliationInput> = {}): MsrpReconciliationInput => ({
  baseMsrp: 89450,
  destinationCharge: 1995,
  sourceReportedTotalMsrp: 95695,
  packages: [],
  options: [
    { name: "Illuminated Kick Plates", price: 500, priceStatus: "PRICED" },
    { name: "Welcome Lighting", price: 425, priceStatus: "PRICED" },
    { name: "Roof Rail Crossbars", price: 375, priceStatus: "PRICED" },
    { name: "Cargo Package", price: 450, priceStatus: "PRICED" },
    { name: "22-Inch Dark Forged Wheels", price: 2500, priceStatus: "PRICED" },
  ],
  ...over,
});

describe("reconcileMsrp benchmark", () => {
  it("matches the INFINITI benchmark: 89450 + 4250 + 1995 = 95695", () => {
    const r = reconcileMsrp(base());
    expect(r.baseMsrp).toBe(89450);
    expect(r.optionsTotal).toBe(4250);
    expect(r.factoryInstalledTotal).toBe(4250);
    expect(r.destinationCharge).toBe(1995);
    expect(r.calculatedTotalMsrp).toBe(95695);
    expect(r.sourceReportedTotalMsrp).toBe(95695);
    expect(r.reconciliationDifference).toBe(0);
    expect(r.reconciliationStatus).toBe("MATCHED");
    expect(r.currency).toBe("USD");
  });

  it("port-installed accessories participate in the calculated total, separate from factory options", () => {
    const r = reconcileMsrp(base({
      sourceReportedTotalMsrp: 95995,
      portOptions: [
        { name: "All-Weather Floor Liners", price: 200, priceStatus: "PRICED" },
        { name: "Cargo Net", price: 100, priceStatus: "PRICED" },
      ],
    }));
    expect(r.portOptionsTotal).toBe(300);
    expect(r.factoryInstalledTotal).toBe(4250);
    expect(r.calculatedTotalMsrp).toBe(95995);
    expect(r.reconciliationStatus).toBe("MATCHED");
  });

  it("omitting port options changes nothing about existing reconciliation", () => {
    const r = reconcileMsrp(base());
    expect(r.portOptionsTotal).toBeUndefined();
    expect(r.calculatedTotalMsrp).toBe(95695);
  });
});

describe("reconciliation thresholds", () => {
  const withDiff = (diff: number) => reconcileMsrp(base({ sourceReportedTotalMsrp: 95695 - diff }));

  it("|diff| 0 is MATCHED", () => expect(withDiff(0).reconciliationStatus).toBe("MATCHED"));
  it("|diff| 5 is MATCHED", () => expect(withDiff(5).reconciliationStatus).toBe("MATCHED"));
  it("|diff| -5 is MATCHED", () => expect(withDiff(-5).reconciliationStatus).toBe("MATCHED"));
  it("|diff| 6 is MINOR_VARIATION", () => expect(withDiff(6).reconciliationStatus).toBe("MINOR_VARIATION"));
  it("|diff| 100 is MINOR_VARIATION", () => expect(withDiff(100).reconciliationStatus).toBe("MINOR_VARIATION"));
  it("|diff| -100 is MINOR_VARIATION", () => expect(withDiff(-100).reconciliationStatus).toBe("MINOR_VARIATION"));
  it("|diff| 101 is REVIEW_REQUIRED", () => expect(withDiff(101).reconciliationStatus).toBe("REVIEW_REQUIRED"));
  it("|diff| 1050 is REVIEW_REQUIRED", () => expect(withDiff(1050).reconciliationStatus).toBe("REVIEW_REQUIRED"));

  it("records the signed difference", () => {
    expect(withDiff(55).reconciliationDifference).toBe(55);
    expect(withDiff(-55).reconciliationDifference).toBe(-55);
  });

  it("exports the documented threshold constants", () => {
    expect(MATCHED_MAX_DIFF).toBe(5);
    expect(MINOR_VARIATION_MAX_DIFF).toBe(100);
  });
});

describe("PRICED-only totals", () => {
  it("sums only PRICED packages into packagesTotal", () => {
    const r = reconcileMsrp(
      base({
        packages: [
          { name: "Tow Package", price: 2200, priceStatus: "PRICED" },
          { name: "Equipment Group", priceStatus: "INCLUDED" },
          { name: "Floor Liners", price: 0, priceStatus: "NO_CHARGE" },
          { name: "Mystery Package", priceStatus: "UNAVAILABLE" },
        ],
        sourceReportedTotalMsrp: 97895,
      }),
    );
    expect(r.packagesTotal).toBe(2200);
    expect(r.calculatedTotalMsrp).toBe(97895);
    // Was MATCHED. "Mystery Package" has no price, so the agreement cannot
    // show it was free; the arithmetic still matches and is reported as such.
    expect(r.reconciliationStatus).toBe("REVIEW_REQUIRED");
    expect(r.reconciliationReasons).toEqual(["installed_item_unpriced"]);
    expect(r.audit.comparisons.find((c) => c.label === "combined_msrp")?.status).toBe("MATCHED");
    expect(r.audit.items.noCharge).toEqual(["Equipment Group", "Floor Liners"]);
  });

  it("leaves packagesTotal undefined when no package is PRICED", () => {
    const r = reconcileMsrp(base({ packages: [{ name: "Equipment Group", priceStatus: "INCLUDED" }] }));
    expect(r.packagesTotal).toBeUndefined();
  });

  it("leaves optionsTotal undefined when no option is PRICED (never 0)", () => {
    const r = reconcileMsrp(base({ options: [{ name: "Unpriced Option", priceStatus: "UNAVAILABLE" }] }));
    expect(r.optionsTotal).toBeUndefined();
    expect(r.factoryInstalledTotal).toBeUndefined();
  });

  it("excludes UNAVAILABLE options from the total but keeps PRICED ones", () => {
    const r = reconcileMsrp(
      base({
        options: [
          { name: "Roof Crossbars", price: 800, priceStatus: "PRICED" },
          { name: "All-Season Floor Mats", priceStatus: "UNAVAILABLE" },
        ],
        baseMsrp: 41000,
        destinationCharge: 1395,
        sourceReportedTotalMsrp: 43250,
      }),
    );
    expect(r.optionsTotal).toBe(800);
    expect(r.calculatedTotalMsrp).toBe(43195);
    expect(r.reconciliationDifference).toBe(-55);
    // Was MINOR_VARIATION. The $55 gap may well be the unpriced floor mats;
    // a near miss with an unknown price in it is a review, not a variance.
    expect(r.reconciliationStatus).toBe("REVIEW_REQUIRED");
    expect(r.reconciliationReasons).toEqual(["installed_item_unpriced", "combined_total_differs"]);
    expect(r.audit.items.unpriced).toEqual(["All-Season Floor Mats"]);
  });
});

describe("missing baseMsrp", () => {
  it("is INSUFFICIENT_DATA with no calculated total", () => {
    const r = reconcileMsrp(base({ baseMsrp: undefined }));
    expect(r.reconciliationStatus).toBe("INSUFFICIENT_DATA");
    expect(r.calculatedTotalMsrp).toBeUndefined();
    expect(r.reconciliationDifference).toBeUndefined();
    expect(r.notes.join(" ")).toMatch(/baseMsrp unavailable/);
  });

  it("still reports the component totals it can compute", () => {
    const r = reconcileMsrp(base({ baseMsrp: undefined }));
    expect(r.optionsTotal).toBe(4250);
  });
});

describe("missing destinationCharge", () => {
  it("keeps destinationCharge undefined, never 0", () => {
    const r = reconcileMsrp(base({ destinationCharge: undefined, sourceReportedTotalMsrp: 93700 }));
    expect(r.destinationCharge).toBeUndefined();
    expect(r.calculatedTotalMsrp).toBe(93700);
    expect(r.reconciliationStatus).toBe("MATCHED");
  });

  it("goes REVIEW_REQUIRED when the reported total cannot be explained without it", () => {
    const r = reconcileMsrp(base({ destinationCharge: undefined }));
    expect(r.calculatedTotalMsrp).toBe(93700);
    expect(r.reconciliationDifference).toBe(-1995);
    expect(r.reconciliationStatus).toBe("REVIEW_REQUIRED");
    expect(r.notes.join(" ")).toMatch(/destination/);
  });
});

// Was: MATCHED with a note. A total nothing was compared against is not a
// match, so it is reported as calculated and unverified (and never publishes).
describe("missing sourceReportedTotalMsrp", () => {
  it("calculates from components and reports CALCULATED_UNVERIFIED, never MATCHED", () => {
    const r = reconcileMsrp(base({ sourceReportedTotalMsrp: undefined }));
    expect(r.calculatedTotalMsrp).toBe(95695);
    expect(r.sourceReportedTotalMsrp).toBeUndefined();
    expect(r.reconciliationDifference).toBeUndefined();
    expect(r.reconciliationStatus).toBe("CALCULATED_UNVERIFIED");
    expect(r.notes.join(" ")).toMatch(/sourceReportedTotalMsrp unavailable/);
  });

  // Was REVIEW_REQUIRED; the more precise status now carries destination_missing as its reason.
  it("is CALCULATED_UNVERIFIED with destination_missing when both reported total and destination are missing", () => {
    const r = reconcileMsrp(base({ sourceReportedTotalMsrp: undefined, destinationCharge: undefined }));
    expect(r.reconciliationStatus).toBe("CALCULATED_UNVERIFIED");
    expect(r.reconciliationReasons).toContain("destination_missing");
  });
});

describe("negative and impossible prices", () => {
  it("throws on a negative component price without oemCredit", () => {
    expect(() =>
      reconcileMsrp(base({ options: [{ name: "Discount Line", price: -500, priceStatus: "PRICED" }] })),
    ).toThrow(PricingInputError);
  });

  it("accepts a negative price flagged oemCredit and nets it into the total", () => {
    const r = reconcileMsrp(
      base({
        options: [
          { name: "Roof Crossbars", price: 800, priceStatus: "PRICED" },
          { name: "Package Credit", price: -300, priceStatus: "PRICED", oemCredit: true },
        ],
        sourceReportedTotalMsrp: 91945,
      }),
    );
    expect(r.optionsTotal).toBe(500);
    expect(r.calculatedTotalMsrp).toBe(91945);
    expect(r.reconciliationStatus).toBe("MATCHED");
  });

  it("throws on non-finite component prices", () => {
    expect(() =>
      reconcileMsrp(base({ options: [{ name: "Bad", price: Number.NaN, priceStatus: "PRICED" }] })),
    ).toThrow(PricingInputError);
  });

  it("throws on a negative baseMsrp or destinationCharge", () => {
    expect(() => reconcileMsrp(base({ baseMsrp: -1 }))).toThrow(PricingInputError);
    expect(() => reconcileMsrp(base({ destinationCharge: -1 }))).toThrow(PricingInputError);
  });

  it("rounds currency math to cents deterministically", () => {
    const r = reconcileMsrp(
      base({
        options: [
          { name: "A", price: 0.1, priceStatus: "PRICED" },
          { name: "B", price: 0.2, priceStatus: "PRICED" },
        ],
        sourceReportedTotalMsrp: 91445.3,
      }),
    );
    expect(r.optionsTotal).toBe(0.3);
    expect(r.reconciliationDifference).toBe(0);
    expect(r.reconciliationStatus).toBe("MATCHED");
  });
});

describe("determinism", () => {
  it("returns identical results for identical input", () => {
    expect(reconcileMsrp(base())).toEqual(reconcileMsrp(base()));
  });
});

describe("derivePriceStatus", () => {
  it("maps a positive price to PRICED", () => {
    expect(derivePriceStatus({ price: 500 })).toEqual({ price: 500, priceStatus: "PRICED" });
  });

  it("maps an explicit zero to NO_CHARGE", () => {
    expect(derivePriceStatus({ price: 0 })).toEqual({ price: 0, priceStatus: "NO_CHARGE" });
  });

  it("maps an explicit included flag to INCLUDED, never inventing a price", () => {
    expect(derivePriceStatus({ explicitIncluded: true })).toEqual({ priceStatus: "INCLUDED" });
  });

  it("maps an explicit no-charge flag without a price to NO_CHARGE without inventing 0", () => {
    expect(derivePriceStatus({ explicitNoCharge: true })).toEqual({ priceStatus: "NO_CHARGE" });
  });

  it("maps a missing price to UNAVAILABLE, never 0", () => {
    expect(derivePriceStatus({})).toEqual({ priceStatus: "UNAVAILABLE" });
  });

  it("treats an unflagged negative price as UNAVAILABLE", () => {
    expect(derivePriceStatus({ price: -100 })).toEqual({ priceStatus: "UNAVAILABLE" });
  });

  it("passes through an oemCredit negative price as PRICED", () => {
    expect(derivePriceStatus({ price: -100, oemCredit: true })).toEqual({ price: -100, priceStatus: "PRICED" });
  });
});

describe("auditFactoryMsrp: every source figure checked on its own", () => {
  const item = (over: Partial<MsrpAuditItem> & { name: string }): MsrpAuditItem => ({ msrp: null, ...over });
  const qx80Items = (): MsrpAuditItem[] => [
    item({ code: "N10", name: "Illuminated Kick Plates", msrp: 580 }),
    item({ code: "H92", name: "USB Charging Cable Set (PIO)", msrp: 95 }),
    item({ code: "E10", name: "Premium Paint", msrp: 695, verified: true }),
  ];
  const qx80 = (over: Partial<MsrpAuditInput> = {}): MsrpAuditInput => ({
    baseMsrp: 94590, destinationCharge: 2245, items: qx80Items(),
    providerOptionsTotal: 1370, providerCombinedTotal: 98205, exteriorColorMsrp: 695, ...over,
  });

  it("is MATCHED only when the subtotal and the total both agree and nothing is unknown", () => {
    const a = auditFactoryMsrp(qx80());
    expect(a.status).toBe("MATCHED");
    expect(a.itemizedMsrp).toBe(1370);
    expect(a.calculatedTotal).toBe(98205);
    expect(a.reasons).toEqual([]);
    expect(a.comparisons.map((c) => [c.label, c.status])).toEqual([
      ["installed_options_msrp", "MATCHED"], ["combined_msrp", "MATCHED"],
    ]);
  });

  it("is CALCULATED_UNVERIFIED, never MATCHED, when no source total exists", () => {
    const a = auditFactoryMsrp(qx80({ providerCombinedTotal: null }));
    expect(a.status).toBe("CALCULATED_UNVERIFIED");
    expect(a.calculatedTotal).toBe(98205);
    expect(a.differenceCents).toBeNull();
    // The options subtotal alone is not a total.
    expect(a.comparisons.map((c) => c.role)).toEqual(["options_subtotal"]);
  });

  it("reports conflicting totals separately: subtotal and combined each by label", () => {
    const a = auditFactoryMsrp(qx80({ providerOptionsTotal: 1170, providerCombinedTotal: 99000 }));
    expect(a.status).toBe("REVIEW_REQUIRED");
    expect(a.reasons).toEqual(["options_subtotal_differs", "combined_total_differs"]);
    expect(a.comparisons.find((c) => c.label === "installed_options_msrp")?.difference).toBe(-200);
    expect(a.comparisons.find((c) => c.label === "combined_msrp")?.difference).toBe(795);
    expect(a.differenceCents).toBe(79500);
  });

  it("compares each reference total by its own label and never merges or picks one", () => {
    const a = auditFactoryMsrp(qx80({
      referenceTotals: { build_specs_msrp: 101505, mc_msrp: 101505, original_msrp: 102360, oem_msrp: 98205 },
      msrpLabel: "build_specs_msrp",
    }));
    expect(a.status).toBe("REVIEW_REQUIRED");
    const refs = a.comparisons.filter((c) => c.role === "reference_total");
    expect(refs.map((c) => [c.label, c.difference, c.status])).toEqual([
      ["build_specs_msrp", 3300, "REVIEW_REQUIRED"],
      ["mc_msrp", 3300, "REVIEW_REQUIRED"],
      ["oem_msrp", 0, "MATCHED"],
      ["original_msrp", 4155, "REVIEW_REQUIRED"],
    ]);
    expect(refs.find((c) => c.label === "build_specs_msrp")?.msrpLabel).toBe(true);
    expect(a.reasons).toEqual([
      "reference_total_differs:build_specs_msrp", "reference_total_differs:mc_msrp", "reference_total_differs:original_msrp",
    ]);
    // The calculated total is never replaced by a reference that "fits".
    expect(a.calculatedTotal).toBe(98205);
  });

  it("computes the sale-price sum beside the MSRP sum and reports which one the subtotal equals, never substituting", () => {
    const a = auditFactoryMsrp({
      baseMsrp: 61250, destinationCharge: 1450,
      items: [
        item({ code: "P02", name: "Sensory Package", kind: "package", msrp: 2650, salePrice: 2650 }),
        item({ code: "H01", name: "Premium Package", kind: "package", msrp: 7000, salePrice: 6500 }),
      ],
      providerOptionsTotal: 9150, providerCombinedTotal: 72350,
    });
    expect(a.itemizedMsrp).toBe(9650);
    expect(a.itemizedSalePrice).toBe(9150);
    expect(a.subtotalBasis).toBe("sale_price");
    expect(a.reasons).toContain("options_subtotal_differs");
    expect(a.calculatedTotal).toBe(72350);
    const sub = a.comparisons.find((c) => c.role === "options_subtotal")!;
    expect(sub.salePriceMatches).toBe(true);
    expect(sub.difference).toBe(-500);
    expect(a.status).toBe("REVIEW_REQUIRED");
  });

  it("nets a credit as a negative amount and keeps an explicit $0 as no charge", () => {
    const a = auditFactoryMsrp({
      baseMsrp: 40000, destinationCharge: 1000,
      items: [
        item({ code: "A1", name: "Tech Package", kind: "package", msrp: 3000 }),
        item({ code: "U99", name: "Hybrid Discount", kind: "credit", msrp: -1900 }),
        item({ code: "44H", name: "Ten-Speed Automatic", msrp: 0 }),
      ],
      providerOptionsTotal: 1100, providerCombinedTotal: 42100,
    });
    expect(a.status).toBe("MATCHED");
    expect(a.itemizedMsrp).toBe(1100);
    expect(a.items.credits).toEqual([{ item: "U99 Hybrid Discount", amount: -1900 }]);
    expect(a.items.noCharge).toEqual(["44H Ten-Speed Automatic"]);
    expect(a.items.unpriced).toEqual([]);
  });

  it("lists an unknown price and never counts it as $0", () => {
    const a = auditFactoryMsrp(qx80({
      items: [...qx80Items(), item({ code: "ALLL", name: "Beige Leather", kind: "interior", msrp: null })],
    }));
    expect(a.itemizedMsrp).toBe(1370);
    expect(a.items.unpriced).toEqual(["ALLL Beige Leather"]);
    expect(a.reasons).toEqual(["installed_item_unpriced"]);
    // Every total agrees, and it is still not a match: the unknown price is unproven.
    expect(a.comparisons.every((c) => c.status === "MATCHED")).toBe(true);
    expect(a.status).toBe("REVIEW_REQUIRED");
  });

  it("never adds the exterior color charge when an installed paint item carries it", () => {
    const a = auditFactoryMsrp(qx80());
    expect(a.paint).toEqual({ exteriorColorMsrp: 695, itemized: true });
    expect(a.calculatedTotal).toBe(98205);
    expect(a.reasons).not.toContain("paint_charge_not_itemized");
  });

  it("flags a color charge no installed paint item carries, without adding it", () => {
    const noPaint = auditFactoryMsrp(qx80({
      items: qx80Items().filter((i) => i.code !== "E10"), providerOptionsTotal: 675, providerCombinedTotal: 97510,
    }));
    expect(noPaint.calculatedTotal).toBe(97510);
    expect(noPaint.reasons).toEqual(["paint_charge_not_itemized"]);
    expect(noPaint.status).toBe("REVIEW_REQUIRED");
    const otherAmount = auditFactoryMsrp(qx80({ exteriorColorMsrp: 900 }));
    expect(otherAmount.paint).toEqual({ exteriorColorMsrp: 900, itemized: false });
    expect(otherAmount.status).toBe("REVIEW_REQUIRED");
  });

  it("never prices package contents, and holds a content item that also carries its own price", () => {
    const a = auditFactoryMsrp({
      baseMsrp: 30000, destinationCharge: 1000,
      items: [
        item({ code: "CP", name: "Cargo Package", kind: "package", msrp: 400, contents: ["Cargo Net", "Cargo Tray"] }),
        item({ name: "Cargo Net", msrp: null }),
        item({ name: "Cargo Tray", msrp: 150 }),
      ],
      providerCombinedTotal: 31400,
    });
    expect(a.itemizedMsrp).toBe(400);
    expect(a.items.packageContents).toEqual(["Cargo Net", "Cargo Tray"]);
    expect(a.items.unpriced).toEqual([]);
    expect(a.items.conflicts).toEqual(["Cargo Tray"]);
    expect(a.reasons).toEqual(["installed_item_conflict"]);
  });

  it("leaves unverified and dealer-installed items out of the factory subtotal and lists them", () => {
    const a = auditFactoryMsrp(qx80({
      items: [
        ...qx80Items(),
        item({ code: "X99", name: "Cargo Net", msrp: 320, verified: false }),
        item({ code: "CPA", name: "Cargo Package", msrp: 320, dealerInstalled: true }),
      ],
    }));
    expect(a.itemizedMsrp).toBe(1370);
    expect(a.items.unverified).toEqual(["X99 Cargo Net"]);
    expect(a.items.dealerInstalled).toEqual([{ item: "CPA Cargo Package", msrp: 320 }]);
    expect(a.reasons).toEqual(["unverified_items_present"]);
    expect(a.status).toBe("MATCHED");
  });

  it("names a difference that equals the excluded unverified items, without applying it", () => {
    const a = auditFactoryMsrp(qx80({
      items: [...qx80Items(), item({ code: "X99", name: "Cargo Net", msrp: 320, verified: false })],
      providerOptionsTotal: 1690, providerCombinedTotal: 98525,
    }));
    expect(a.comparisons.find((c) => c.role === "options_subtotal")?.explainedBy).toBe("unverified_items");
    expect(a.calculatedTotal).toBe(98205);
    expect(a.status).toBe("REVIEW_REQUIRED");
  });

  it("counts a package listed twice once, and holds two different prices for one code", () => {
    const once = auditFactoryMsrp(qx80({ items: [...qx80Items(), item({ code: "N10", name: "Illuminated Kick Plates", msrp: 580 })] }));
    expect(once.itemizedMsrp).toBe(1370);
    expect(once.items.duplicates).toEqual(["N10 Illuminated Kick Plates"]);
    expect(once.status).toBe("MATCHED");
    const twice = auditFactoryMsrp(qx80({ items: [...qx80Items(), item({ code: "N10", name: "Illuminated Kick Plates", msrp: 600 })] }));
    expect(twice.reasons).toEqual(["installed_item_conflict"]);
    expect(twice.status).toBe("REVIEW_REQUIRED");
  });

  it("holds a partial provider record unless an independent reference total agrees", () => {
    expect(auditFactoryMsrp(qx80({ recordPartial: true })).status).toBe("REVIEW_REQUIRED");
    const confirmed = auditFactoryMsrp(qx80({ recordPartial: true, referenceTotals: { build_specs_msrp: 98205 } }));
    expect(confirmed.reasons).toEqual(["provider_record_partial"]);
    expect(confirmed.status).toBe("MATCHED");
  });

  it("holds codes the provider lists as installed without a detail row", () => {
    const a = auditFactoryMsrp(qx80({ codesWithoutDetail: ["ZZ9"] }));
    expect(a.reasons).toEqual(["installed_code_without_detail"]);
    expect(a.items.codesWithoutDetail).toEqual(["ZZ9"]);
    expect(a.status).toBe("REVIEW_REQUIRED");
  });

  it("adds a labelled gas-guzzler charge to the total and reports other taxes and discounts unapplied", () => {
    const a = auditFactoryMsrp(qx80({
      charges: { gas_guzzler_tax: 1000 }, otherTaxes: { luxury_tax: 2000 }, discounts: { dealer_discount: -500 },
      providerCombinedTotal: 99205,
    }));
    expect(a.calculatedTotal).toBe(99205);
    expect(a.charges).toEqual([{ label: "gas_guzzler_tax", amount: 1000 }]);
    expect(a.otherTaxes).toEqual([{ label: "luxury_tax", amount: 2000 }]);
    expect(a.discounts).toEqual([{ label: "dealer_discount", amount: -500 }]);
    expect(a.status).toBe("MATCHED");
  });

  it("is INSUFFICIENT_DATA without a base MSRP, still listing what it could check", () => {
    const a = auditFactoryMsrp(qx80({ baseMsrp: null, providerOptionsTotal: 1000 }));
    expect(a.status).toBe("INSUFFICIENT_DATA");
    expect(a.reasons).toEqual(["base_msrp_missing", "options_subtotal_differs"]);
    expect(a.calculatedTotal).toBeNull();
  });
});
