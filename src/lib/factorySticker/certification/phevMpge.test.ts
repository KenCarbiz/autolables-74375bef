// A saved EPA row for a plug-in hybrid carries two different figures:
// combined is fueleconomy.gov's comb08 (gasoline only) and combinedMpge is
// combA08 (electricity + gasoline). The MPGe slot must print the MPGe figure.

import { describe, expect, it } from "vitest";
import { approvedTemplateRoute, buildRenderLayout, type FactoryStickerRenderData } from "../render/contract";
import { themeFor } from "../render/__fixtures__/renderData";
import { completeRecord } from "./__fixtures__/completeRecord";

const theme = themeFor(null);
const jeep4xe = (): FactoryStickerRenderData => completeRecord({
  year: 2024, make: "JEEP", model: "Grand Cherokee 4xe", trim: "4xe", bodyClass: "Sport Utility", fuelClass: "phev", drivetrain: "4WD",
});
// As readEpa hands a saved fueleconomy.gov plug-in row to the normalizer.
const savedRow = (d: FactoryStickerRenderData, mpge: number | undefined): FactoryStickerRenderData => ({
  ...d,
  epa: { ...d.epa!, combined: 23, city: 22, highway: 25, gasCombinedMpg: 23, ...(mpge === undefined ? { combinedMpge: undefined } : { combinedMpge: mpge }) },
});
const after = (strings: string[], label: string): string[] =>
  strings.flatMap((s, i) => (strings[i + 1] === label ? [s] : []));

describe("plug-in hybrid MPGe slot", () => {
  it("the approved Jeep 4xe master prints EPA's MPGe, not the gasoline-only MPG, in the Electricity + Gasoline box", () => {
    const d = savedRow(jeep4xe(), 56);
    expect(approvedTemplateRoute(d, theme)).toMatchObject({ key: "jeep-2024-grand-cherokee-4xe-phev", kind: "exact_variant" });
    const m = buildRenderLayout(d, theme);
    expect(m.fit.ok).toBe(true);
    expect(after(m.drawnStrings, "MPGe")).toEqual(["56"]);
    expect(after(m.drawnStrings, "MPG")).toEqual(["23"]);
    // The record's city/highway are gasoline-only figures: never printed beside the MPGe (FID-2).
    expect(after(m.drawnStrings, "city")).not.toContain("22");
    expect(after(m.drawnStrings, "hwy")).not.toContain("25");
  });

  it("the generic layout prints EPA's MPGe for a plug-in and keeps the gasoline-only figure as such", () => {
    const d = { ...savedRow(jeep4xe(), 56), identity: { year: "2026", make: "Mazda", model: "CX-90 PHEV", trim: "Premium" }, neovin: undefined };
    expect(approvedTemplateRoute(d, theme)).toBeNull();
    const m = buildRenderLayout(d, theme);
    expect(m.fit.ok).toBe(true);
    expect(after(m.drawnStrings, "MPGe")).toEqual(["56"]);
    expect(m.drawnStrings.join(" ")).toContain("23 MPG gasoline only");
    expect(after(m.drawnStrings, "city")).not.toContain("22");
    expect(after(m.drawnStrings, "highway")).not.toContain("25");
  });

  it("a record without a separate MPGe figure prints Not Available in the MPGe slot, never the gasoline-only MPG", () => {
    const m = buildRenderLayout(savedRow(jeep4xe(), undefined), theme);
    expect(after(m.drawnStrings, "MPGe")).toEqual([]);
    expect(m.drawnStrings).toContain("Not Available");
    expect(after(m.drawnStrings, "MPG")).toEqual(["23"]);
    const gas = buildRenderLayout(completeRecord({ year: 2026, make: "Mazda", model: "CX-50", trim: "Premium", bodyClass: "Sport Utility", fuelClass: "gasoline", drivetrain: "AWD" }), theme);
    expect(after(gas.drawnStrings, "MPG")).toContain("26");
    expect(gas.drawnStrings).not.toContain("MPGe");
  });
});
