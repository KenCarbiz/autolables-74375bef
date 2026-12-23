// Field coverage of every OEM template, measured from what the renderer draws
// (see __fixtures__/templateCoverage.ts). templateCoverage.json is generated:
// CERTIFICATION_WRITE=1 regenerates it, CERTIFICATION_REPORT_FILE=<path> also
// writes the readable matrix. Any drift from the committed file fails.

import { describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildTemplateCoverage, coverageMarkdown, REQUIRED_FIELDS, type TemplateCoverageReport } from "./__fixtures__/templateCoverage";

const FILE = join(__dirname, "templateCoverage.json");

describe("OEM template field coverage", () => {
  let report: TemplateCoverageReport;

  it("regenerates exactly the committed templateCoverage.json", () => {
    report = buildTemplateCoverage();
    const body = `${JSON.stringify(report, null, 2)}\n`;
    if (process.env.CERTIFICATION_WRITE) writeFileSync(FILE, body);
    if (process.env.CERTIFICATION_REPORT_FILE) writeFileSync(process.env.CERTIFICATION_REPORT_FILE, coverageMarkdown(report));
    expect(JSON.parse(body)).toEqual(JSON.parse(readFileSync(FILE, "utf8")));
  }, 120_000);

  it("inventories every catalog template, master and brand layout, and renders every routable one on one page", () => {
    expect(report.totals.byFamily).toEqual({ catalog: 34, master: 7, generic_brand_layout: 30 });
    for (const t of report.templates.filter((x) => x.routable)) {
      expect(t.rendered, t.id).toBe(true);
      expect(t.route, t.id).not.toBe("generic_layout");
    }
    for (const t of report.templates.filter((x) => x.rendered)) expect(Object.keys(t.fields).sort(), t.id).toEqual([...REQUIRED_FIELDS].sort());
  });

  it("prints the identity, colors, pricing and disclosure fields on every routable template that has a place for them", () => {
    const routable = report.templates.filter((t) => t.routable && t.rendered);
    for (const f of ["vin", "model", "trim", "exterior_color", "standard_equipment", "options_and_packages", "package_contents",
      "base_msrp", "option_prices", "destination_charge", "total_msrp", "reproduction_disclosure_every_page", "instant_vin_disclosure_every_page"] as const) {
      const missing = routable.filter((t) => t.fields[f]!.status !== "printed").map((t) => t.id);
      const allowed: Record<string, string[]> = {
        vin: ["hyundai-2026-santa-fe-hybrid-se-awd", "jeep-2024-grand-cherokee-4xe-phev", "ford-2025-transit-250-cargo-rwd-e85-carb"],
      };
      expect(missing, f).toEqual(allowed[f] ?? []);
    }
  });

  it("records the instant-vin data-flow gaps it measured", () => {
    const flow = report.instantVinFlow;
    expect(flow.vins).toBe(10);
    for (const k of ["identity", "exterior_color", "interior_color", "options_and_packages", "base_msrp", "destination_charge", "total_msrp",
      "standard_equipment", "epa_fuel_economy", "co2_g_per_mile", "greenhouse_gas_rating", "smog_rating", "nhtsa", "warranty"]) {
      expect(flow.filled[k], k).toBe(10);
    }
    expect(flow.filled.parts_content).toBe(0);
    expect(flow.hybridPowertrain.normalizerMarksHybridWhenGiven).toBe(true);
  });
});
