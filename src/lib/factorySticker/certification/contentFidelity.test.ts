// Content fidelity of the instant-vin path against ten authentic INFINITI
// copies (see __fixtures__/contentFidelity.ts for the exact scoring).
// CERTIFICATION_FIDELITY_FILE=<path> writes the per-VIN and overall results.
// The floors below are the measured agreement; a change may raise them, never lower them.

import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { measureContentFidelity, type FidelityReport } from "./__fixtures__/contentFidelity";

const FLOOR: Record<string, [number, number]> = {
  title_year: [9, 10], model: [10, 10], trim: [10, 10], drivetrain: [10, 10],
  exterior_color_exact: [4, 10], exterior_color_contains_reference: [9, 10],
  interior_color_exact: [0, 10], interior_color_contains_reference: [9, 10],
  base_msrp: [10, 10], destination: [10, 10], total_msrp: [10, 10],
  option_paired: [40, 42], option_name_exact: [12, 42], option_name_exact_without_pio: [25, 42],
  option_name_similar: [37, 42], option_price: [36, 42], equipment_lines: [2, 59],
  rendered_as_composed: [140, 140], one_page: [10, 10],
};

describe("instant-vin content fidelity against authentic INFINITI label copies", () => {
  let report: FidelityReport;

  it("measures every reference VIN through composeInstantVin and the edge renderer", async () => {
    report = await measureContentFidelity();
    if (process.env.CERTIFICATION_FIDELITY_FILE) writeFileSync(process.env.CERTIFICATION_FIDELITY_FILE, `${JSON.stringify(report, null, 2)}\n`);
    expect(report.perVin).toHaveLength(10);
  }, 120_000);

  it("holds the measured agreement floor", () => {
    expect(Object.keys(report.overall).sort()).toEqual(Object.keys(FLOOR).sort());
    for (const [k, [agree, total]] of Object.entries(FLOOR)) {
      expect(report.overall[k].total, k).toBe(total);
      expect(report.overall[k].agree, k).toBeGreaterThanOrEqual(agree);
    }
  });

  it("prints every composed value it was given and never invents a price", () => {
    for (const v of report.perVin) {
      expect(v.pages, v.vin).toBe(1);
      for (const o of v.options) if (o.decoded === null) expect(o.decodedPrice, `${v.vin} ${o.reference}`).toBeNull();
    }
  });
});
