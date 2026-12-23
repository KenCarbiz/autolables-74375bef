// The one OEM coverage matrix (see __fixtures__/templateCoverage.ts). Three
// committed files come from the same generator and must agree with it:
// templateCoverage.json, docs/instant-vin/oem-coverage-matrix.json (identical
// to it) and docs/instant-vin/oem-coverage-matrix.md. CERTIFICATION_WRITE=1
// (or `npx vite-node scripts/instant-vin/oem-coverage.ts`) regenerates all three.

import { describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildTemplateCoverage, coverageMarkdown, REQUIRED_FIELDS, type TemplateCoverageReport } from "./__fixtures__/templateCoverage";

const COVERAGE_FILES = {
  json: join(__dirname, "templateCoverage.json"),
  docsJson: join(__dirname, "../../../../docs/instant-vin/oem-coverage-matrix.json"),
  docsMd: join(__dirname, "../../../../docs/instant-vin/oem-coverage-matrix.md"),
};

describe("OEM template coverage matrix", () => {
  let report: TemplateCoverageReport;

  it("regenerates exactly the committed matrix files, which agree with each other", () => {
    report = buildTemplateCoverage();
    const body = `${JSON.stringify(report, null, 2)}\n`;
    const md = coverageMarkdown(report);
    if (process.env.CERTIFICATION_WRITE) {
      writeFileSync(COVERAGE_FILES.json, body);
      writeFileSync(COVERAGE_FILES.docsJson, body);
      writeFileSync(COVERAGE_FILES.docsMd, md);
    }
    expect(JSON.parse(body)).toEqual(JSON.parse(readFileSync(COVERAGE_FILES.json, "utf8")));
    expect(readFileSync(COVERAGE_FILES.docsJson, "utf8")).toBe(readFileSync(COVERAGE_FILES.json, "utf8"));
    expect(readFileSync(COVERAGE_FILES.docsMd, "utf8")).toBe(md);
  }, 300_000);

  it("inventories every catalog template, master and brand layout, and renders every routable one on its approved template on one page", () => {
    expect(report.totals.byFamily).toEqual({ catalog: 34, master: 7, generic_brand_layout: 42 });
    expect(report.totals.routable).toBe(34);
    for (const t of report.templates.filter((x) => x.routable)) {
      expect(t.rendered, t.id).toBe(true);
      expect(t.route, t.id).not.toBe("generic_layout");
      expect(t.fields.one_page_fit!.status, t.id).toBe("printed");
    }
    for (const t of report.templates.filter((x) => x.rendered)) expect(Object.keys(t.fields).sort(), t.id).toEqual([...REQUIRED_FIELDS].sort());
  });

  it("prints identity, colours, pricing and both disclosures on every routable template that has a slot for them", () => {
    const routable = report.templates.filter((t) => t.routable && t.rendered);
    const allowed: Record<string, string[]> = {
      // These masters print the VIN as text; their artwork has no barcode slot.
      vin: ["hyundai-2026-santa-fe-hybrid-se-awd", "jeep-2024-grand-cherokee-4xe-phev", "ford-2025-transit-250-cargo-rwd-e85-carb"],
      model_year: ["chrysler_2026_voyager_lx", "dodge_2026_durango_gt_blacktop"],
      interior_color: ["subaru_2026_forester_wilderness", "lexus_2026_rx_350_awd", "toyota_2026_4runner_trd_sport"],
    };
    for (const f of ["vin", "model_year", "model", "trim", "exterior_color", "interior_color", "factory_equipment", "options_and_packages",
      "base_msrp", "option_prices", "destination", "total_msrp", "reproduction_disclosure", "instant_disclosure", "one_page_fit"] as const) {
      const missing = routable.filter((t) => t.fields[f]!.status !== "printed").map((t) => t.id).sort();
      expect(missing, f).toEqual([...(allowed[f] ?? [])].sort());
    }
    for (const t of routable) expect(t.fields.total_msrp!.detail, t.id).toContain("unreconciled total not printed");
  });

  it("never derives CO2, and classifies CARB scales as Not Available slots with no source (FID-8)", () => {
    for (const t of report.templates.filter((x) => x.rendered)) {
      expect(t.fields.co2!.detail ?? "", t.id).not.toContain("DERIVED");
      if (t.environmentPanel === "carb") {
        expect(t.fields.ghg!.status, t.id).toBe("no_source");
        expect(t.fields.smog!.status, t.id).toBe("no_source");
      }
    }
  });

  it("routes Instant VIN only to approved templates", () => {
    for (const row of report.routing.rows) {
      for (const part of row.byYear.split("; ")) {
        const v = part.replace(/^\d{4}(-\d{4})? /, "");
        expect(/^(catalog_exact|catalog_brand|make_master|exact_variant):|^REFUSED/.test(v), `${row.make} ${row.model} ${row.fuel}: ${v}`).toBe(true);
      }
    }
  });

  it("records the instant-vin data-flow gaps it measured", () => {
    const flow = report.instantVinFlow;
    expect(flow.vins).toBe(10);
    for (const k of ["identity", "exterior_color", "interior_color", "options_and_packages", "base_msrp", "destination_charge", "total_msrp",
      "standard_equipment", "epa_fuel_economy", "co2_g_per_mile", "greenhouse_gas_rating", "smog_rating", "nhtsa", "warranty", "instant_vin_disclosure"]) {
      expect(flow.filled[k], k).toBe(10);
    }
    expect(flow.filled.parts_content).toBe(0);
    expect(flow.hybridPowertrain.normalizerMarksHybridWhenGiven).toBe(true);
  });
});
