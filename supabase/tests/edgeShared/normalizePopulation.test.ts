// @vitest-environment node
// Population of the sticker data from a saved EPA row, NHTSA record and
// NeoVIN sheet (both normalize.ts copies): every figure EPA gives, for every
// make, each on its own basis, and nothing EPA did not give. The EPA rows are
// placeholders (invented ids and figures), never written to data/reference.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { normalizeForSticker } from "../../functions/factory-sticker-orchestrate/normalize.ts";
import { normalizeForSticker as instantNormalize } from "../../functions/instant-vin/normalize.ts";
import { NHTSA_SAFETY_VERSION } from "../../functions/_shared/nhtsaSafety.ts";
import { INFINITI_QX_REFERENCES } from "../../../src/lib/factorySticker/__acceptance__/infinitiQx/references.ts";
import { referenceListing } from "../../../src/lib/factorySticker/__acceptance__/infinitiQx/fixture.ts";

const CHECKED = "2026-12-23T00:00:00.000Z";
const row = (o: Record<string, unknown>) => ({ vehicleId: 9930001, matchedOption: "placeholder", checkedAt: CHECKED, source: "fueleconomy.gov", matcherVersion: "epa-match-v8", ...o });
const listing = (ymm: string, epa: Record<string, unknown> | null, extra: Record<string, unknown> = {}) =>
  ({ vin: "1TESTVIN000000000", ymm, trim: null, condition: "new", mc_attributes: {}, epa_economy: epa, ...extra });
const epaOf = (ymm: string, epa: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => {
  const a = normalizeForSticker(listing(ymm, epa, extra), {}, "", "t").data;
  const b = instantNormalize(listing(ymm, epa, extra), {}, "", "t").data;
  expect(b).toEqual(a);
  return a.epa as Record<string, unknown> | null;
};

const PHEV = row({
  city: 38, highway: 36, combined: 37, annualFuelCost: 1300, co2TailpipeGpm: 112, ghgScore: 9, rangeMiles: 42, fuelType: "Regular Gas or Electricity", atvType: "Plug-in Hybrid",
  combinedMpge: 94, gasCombinedMpg: 37, kwhPer100Miles: 36, chargeTimeHours: 4.5, electricRangeMiles: 42, totalRangeMiles: null, smogScore: 7, smogStatus: "verified",
});
const EV = row({
  city: 121, highway: 101, combined: 111, annualFuelCost: 650, co2TailpipeGpm: 0, ghgScore: 10, rangeMiles: 301, fuelType: "Electricity", atvType: "EV",
  combinedMpge: 111, gasCombinedMpg: null, kwhPer100Miles: 30, chargeTimeHours: 7, electricRangeMiles: 301, totalRangeMiles: 301, fiveYearCostDifference: 5250,
});
const HYBRID = row({ city: 41, highway: 42, combined: 43, annualFuelCost: 950, co2TailpipeGpm: 205, ghgScore: 8, fuelType: "Regular", atvType: "Hybrid", fiveYearCostDifference: 3000 });
const DIESEL = row({ city: 21, highway: 27, combined: 23, annualFuelCost: 2300, co2TailpipeGpm: 440, ghgScore: 4, fuelType: "Diesel", atvType: "Diesel", fiveYearCostDifference: -2000 });

describe("EPA figures on the sticker", () => {
  it("passes a plug-in hybrid's MPGe, kWh, electric range and charge time for every make, not only catalog makes", () => {
    for (const ymm of ["2025 Mazda CX-90", "2025 BMW X5", "2025 INFINITI QX60", "2025 Jeep Grand Cherokee"]) {
      expect(epaOf(ymm, PHEV), ymm).toMatchObject({ combinedMpge: 94, gasCombinedMpg: 37, kwhPer100Miles: 36, chargeTimeHours: 4.5, electricRangeMiles: 42, rangeMiles: 42 });
      expect(epaOf(ymm, PHEV), ymm).not.toHaveProperty("totalRangeMiles");
    }
  });

  it("keeps a plug-in's two bases apart: electricity+gasoline MPGe in combinedMpge, gasoline-only MPG in gasCombinedMpg", () => {
    const e = epaOf("2025 Mazda CX-90", PHEV)!;
    expect([e.combinedMpge, e.gasCombinedMpg, e.combined]).toEqual([94, 37, 37]);
    // A row saved before gasCombinedMpg was kept: EPA's combined figure for a plug-in is the gasoline-only one, so it is named as that.
    const { gasCombinedMpg: _g, combinedMpge: _m, ...old } = PHEV;
    const o = epaOf("2018 Chevrolet Volt", { ...old, combined: 42, fuelType: "Regular Gas or Electricity", atvType: null })!;
    expect(o).toMatchObject({ combined: 42, gasCombinedMpg: 42 });
    expect(o).not.toHaveProperty("combinedMpge");
    // Never the other way round: a gasoline car gets no MPGe and no gasoline-only label.
    expect(epaOf("2025 Mazda CX-5", row({ city: 26, highway: 31, combined: 28, fuelType: "Regular" }))).not.toHaveProperty("gasCombinedMpg");
  });

  it("an EV keeps MPGe, kWh/100 mi and range, a tailpipe CO2 of 0, and no gallons per 100 miles", () => {
    expect(epaOf("2025 BMW iX", EV)).toMatchObject({ combined: 111, combinedMpge: 111, kwhPer100Miles: 30, electricRangeMiles: 301, totalRangeMiles: 301, co2TailpipeGpm: 0, gallonsPer100Miles: null });
  });

  it("hybrid and diesel keep their own figures, with gallons per 100 miles from EPA's combined MPG", () => {
    expect(epaOf("2025 Mazda CX-50", HYBRID)).toMatchObject({ city: 41, highway: 42, combined: 43, co2TailpipeGpm: 205, ghgScore: 8, gallonsPer100Miles: 2.3 });
    expect(epaOf("2025 Ram 2500", DIESEL)).toMatchObject({ city: 21, highway: 27, combined: 23, fuelType: "Diesel", co2TailpipeGpm: 440, ghgScore: 4 });
  });

  it("prints nothing EPA did not give: no inferred CO2, no guessed GHG or smog rating", () => {
    const bare = epaOf("2025 Mazda CX-5", row({ city: 26, highway: 31, combined: 28, fuelType: "Regular", co2TailpipeGpm: null, ghgScore: null }))!;
    expect(bare.co2TailpipeGpm).toBeNull();
    expect(bare.ghgScore).toBeNull();
    expect(bare).not.toHaveProperty("smogScore");
    expect(epaOf("2025 Mazda CX-5", row({ combined: 28, fuelType: "Regular", co2TailpipeGpm: -1, ghgScore: -1 }))).toMatchObject({ co2TailpipeGpm: null, ghgScore: null });
    expect(epaOf("2025 Mazda CX-5", row({ combined: 28, fuelType: "Regular", smogScore: 6, smogStatus: "unresolved" }))).not.toHaveProperty("smogScore");
    expect(epaOf("2025 Mazda CX-5", null)).toBeNull();
  });
});

describe("NHTSA ratings and option names", () => {
  it("prints the verified seats and nothing for an unverified record", () => {
    const rec = (status: string, ratings: unknown) => ({ status, version: NHTSA_SAFETY_VERSION, source: "api.nhtsa.gov", checkedAt: CHECKED, ratings, safetyConcerns: [], vehicleIds: [22602], vehicleDescriptions: [], matchEvidence: "single_variant" });
    const r = { overall: "not_rated", frontalDriver: 4, frontalPassenger: 4, sideFront: "not_rated", sideRear: "not_rated", rollover: 4 };
    const d = normalizeForSticker(listing("2027 INFINITI QX60", null, { nhtsa_safety: rec("verified", r) }), {}, "", "t").data as { safety?: unknown };
    expect(d.safety).toEqual({ overall: null, frontalDriver: 4, frontalPassenger: 4, sideFront: null, sideRear: null, rollover: 4 });
    expect((normalizeForSticker(listing("2027 INFINITI QX80", null, { nhtsa_safety: rec("not_rated", null) }), {}, "", "t").data as { nhtsaNotRated?: boolean }).nhtsaNotRated).toBe(true);
    expect(normalizeForSticker(listing("2027 INFINITI QX60", null, { nhtsa_safety: rec("manual_review", null) }), {}, "", "t").data).not.toHaveProperty("safety");
  });

  it("drops the decoder's port-installed marker from option names, keeping code and price", () => {
    const sheet = { source: "neovin", options: [{ code: "M92", name: "Cargo Package (PIO)", msrp: 365 }, { code: "B10", name: "Splash Guards", msrp: 220 }, { code: "X1", name: "Illuminated Kick Plates ( PIO )", msrp: 580 }], packages: [{ code: "P1", name: "Protection Package (PIO)", msrp: 455, contents: [] }] };
    const d = normalizeForSticker(listing("2027 INFINITI QX60", null, { mc_attributes: { build_sheet: sheet } }), {}, "", "t").data;
    expect(d.options.map((o) => [o.code, o.name, o.msrp])).toEqual([["M92", "Cargo Package", 365], ["B10", "Splash Guards", 220], ["X1", "Illuminated Kick Plates", 580]]);
    expect(d.packages.map((p) => p.name)).toEqual(["Protection Package"]);
  });

  it("on the ten INFINITI label copies, no printed name keeps the marker and twice as many options read exactly as the label", () => {
    let exact = 0, total = 0, marked = 0;
    const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
    for (const ref of INFINITI_QX_REFERENCES) {
      const d = normalizeForSticker(referenceListing(ref), {}, "", "t").data;
      const names = [...d.packages.map((p) => p.name), ...d.options.map((o) => o.name)];
      marked += names.filter((n) => /\(\s*PIO\s*\)/i.test(n)).length;
      for (const o of ref.options) { total++; if (names.some((n) => norm(n) === norm(o.name))) exact++; }
    }
    expect([marked, exact, total]).toEqual([0, 22, 42]);
  });
});

describe("the two normalizer copies", () => {
  it("are byte for byte identical", () => {
    const read = (dir: string) => readFileSync(resolve(__dirname, "../../functions", dir, "normalize.ts"), "utf8");
    expect(read("instant-vin")).toBe(read("factory-sticker-orchestrate"));
  });
});
