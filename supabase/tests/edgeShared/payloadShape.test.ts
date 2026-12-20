import { describe, it, expect } from "vitest";
import { describeShape, detectDrift, detectExtractionLoss, shapeHash } from "../../functions/_shared/payloadShape.ts";

describe("describeShape", () => {
  it("records sorted top-level keys and the type of every dependency", () => {
    const s = describeShape({ vin: "X", features: [], msrp: 49150, options_packages: {} });
    expect(s.keys).toEqual(["features", "msrp", "options_packages", "vin"]);
    expect(s.dependencyTypes.features).toBe("array");
    expect(s.dependencyTypes.msrp).toBe("number");
    expect(s.dependencyTypes.options_packages).toBe("object");
    expect(s.dependencyTypes.installed_options).toBe("absent");
  });

  it("survives a non-object payload rather than throwing", () => {
    expect(describeShape(null).keys).toEqual([]);
    expect(describeShape([1, 2, 3]).keyCount).toBe(0);
  });
});

describe("detectDrift", () => {
  const rich = (extra: Record<string, unknown> = {}) =>
    describeShape({
      vin: "3PCAJ5JR1SF103167", year: 2025, make: "INFINITI", model: "QX55", trim: "Luxe",
      body_type: "SUV", drivetrain: "AWD", engine: "2.0L I4", transmission: "CVT",
      fuel_type: "Premium", doors: 4, cylinders: 4, ...extra,
    });

  it("is silent when the payload parsed cleanly", () => {
    expect(detectDrift(rich({ features: { Safety: ["ABS"] } }), { parsedSheet: true })).toEqual([]);
  });

  it("calls a rich payload that produced nothing a parser failure, not a coverage gap", () => {
    // The exact regression: the provider answered fully, we extracted nothing.
    const findings = detectDrift(rich(), { parsedSheet: false });
    expect(findings.map((f) => f.kind)).toContain("parse_failure");
    expect(findings.find((f) => f.kind === "parse_failure")!.detail).toMatch(/parser gap/);
  });

  it("does NOT cry parser failure on a genuinely thin response", () => {
    // A real coverage gap must stay distinguishable — it needs the opposite
    // response (stop retrying, tell the dealer).
    const thin = describeShape({ vin: "X", year: 2025 });
    expect(detectDrift(thin, { parsedSheet: false }).map((f) => f.kind)).not.toContain("parse_failure");
  });

  it("flags a dependency that changed JSON type", () => {
    const findings = detectDrift(rich({ installed_options_details: "Cargo Package, Splash Guards" }), { parsedSheet: true });
    const hit = findings.find((f) => f.kind === "dependency_retyped");
    expect(hit).toBeDefined();
    expect(hit!.detail).toMatch(/installed_options_details arrived as string/);
  });

  it("accepts options_packages as the comma-separated code string the provider sends", () => {
    // Every saved response that carries options_packages sends a string; the
    // monitor used to report the documented shape as drift.
    const findings = detectDrift(rich({ options_packages: "N10,H92,E10" }), { parsedSheet: true });
    expect(findings.filter((f) => f.kind === "dependency_retyped")).toEqual([]);
  });

  it("accepts both documented shapes for features without complaining", () => {
    for (const features of [[{ description: "ABS" }], { Safety: ["ABS"] }]) {
      const findings = detectDrift(rich({ features }), { parsedSheet: true });
      expect(findings.filter((f) => f.kind === "dependency_retyped")).toEqual([]);
    }
  });

  it("reports added and removed top-level keys against the last accepted shape", () => {
    const shape = describeShape({ vin: "X", msrp: 1, brand_new_key: 2 });
    const findings = detectDrift(shape, { parsedSheet: true, priorKeys: ["vin", "msrp", "gone_key"] });
    const hit = findings.find((f) => f.kind === "shape_changed")!;
    expect(hit.detail).toMatch(/removed: gone_key/);
    expect(hit.detail).toMatch(/added: brand_new_key/);
  });

  it("says nothing about shape when there is no prior shape to compare", () => {
    const findings = detectDrift(describeShape({ vin: "X" }), { parsedSheet: true });
    expect(findings.filter((f) => f.kind === "shape_changed")).toEqual([]);
  });
});

describe("shapeHash", () => {
  it("is stable across key order and changes when a dependency is retyped", async () => {
    const a = await shapeHash(describeShape({ vin: "X", features: [] }));
    const b = await shapeHash(describeShape({ features: [], vin: "X" }));
    const c = await shapeHash(describeShape({ vin: "X", features: {} }));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe("detectExtractionLoss", () => {
  const payload = {
    options_packages: "P02,N10,ZZ9",
    installed_options_details: [
      { code: "P02", name: "Sensory Package", type: "P", msrp: "2650" },
      { code: "N10", name: "Kick Plates", type: "O", msrp: "580" },
    ],
    warranty: { total: { duration: 48, distance: 60000 } },
    msrp: "94590",
  };

  it("is silent when everything supplied reached the sheet", () => {
    const sheet = {
      packages: [{ code: "P02", name: "Sensory Package" }], options: [{ code: "N10", name: "Kick Plates" }],
      warranty: { terms: [] }, pricing: { base_msrp: 94590 },
    };
    expect(detectExtractionLoss(payload, sheet).map((f) => f.reason)).toEqual(["installed_code_without_detail"]);
  });

  it("reports a supplied code that disappeared, a misrouted package and lost warranty and MSRP, with paths and counts", () => {
    // The old parser's output for this payload: P02 filed as an option, N10 lost.
    const sheet = { packages: [], options: [{ code: "P02", name: "Sensory Package" }] };
    const findings = detectExtractionLoss(payload, sheet);
    const by = Object.fromEntries(findings.map((f) => [f.reason, f]));
    expect(by.installed_code_lost).toMatchObject({ kind: "partial_extraction_loss", path: "installed_options_details", count: 1 });
    expect(by.installed_code_lost.detail).toContain("N10");
    expect(by.package_not_routed).toMatchObject({ count: 1 });
    expect(by.warranty_lost).toMatchObject({ path: "warranty" });
    expect(by.base_msrp_lost).toMatchObject({ path: "msrp" });
    expect(JSON.stringify(findings)).not.toMatch(/api_key|94590/);
  });

  it("reports nothing when there is no sheet; parse failure is detectDrift's finding", () => {
    expect(detectExtractionLoss(payload, null)).toEqual([]);
  });
});
