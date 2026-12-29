import { describe, expect, it } from "vitest";
import { fuelClassFor, prepareSticker, stickerFacts } from "./prepare";
import { FIXTURE_VINS, fixtureReport } from "./fixtures/v1";
import type { VinIntelligenceReport } from "./contract";
import { layoutToSvg } from "@/lib/factorySticker/render/previewSvg.ts";

const reportFor = async (vin: string): Promise<VinIntelligenceReport> => {
  const report = fixtureReport(vin);
  if (!report) throw new Error(`no fixture report for ${vin}`);
  return report;
};

const value = (rows: Array<{ label: string; value: string | null }>, label: string) => rows.find((r) => r.label === label)?.value;

describe("prepareSticker template selection", () => {
  it.each([
    ["gasoline", FIXTURE_VINS.gasoline, "infiniti-2026-qx60-sport-awd", "gasoline", 792, 612],
    ["diesel", FIXTURE_VINS.diesel, "chevrolet_2026_silverado_2500_high_country", "diesel", 1224, 792],
    ["hybrid", FIXTURE_VINS.hybrid, "hyundai-2026-santa-fe-hybrid-se-awd", "hybrid", 1224, 792],
    ["plug-in hybrid", FIXTURE_VINS.phev, "jeep-2024-grand-cherokee-4xe-phev", "phev", 1224, 792],
    ["electric", FIXTURE_VINS.ev, "cadillac_2026_escalade_iql_premium_sport", "ev", 1224, 792],
  ] as const)("draws a %s vehicle on its approved template at the template's own page size", async (_name, vin, key, fuel, width, height) => {
    const report = await reportFor(vin);
    if (fuel === "ev") Object.assign(report.renderData, { bodyClass: "SUV", identity: { ...report.renderData.identity, model: "Escalade IQL", trim: "Premium Sport" } });
    const prepared = prepareSticker(report);
    expect(prepared.kind).toBe("ready");
    if (prepared.kind !== "ready") return;
    expect(prepared.route.key).toBe(key);
    expect(prepared.facts.fuelClass).toBe(fuel);
    expect([prepared.model.width, prepared.model.height]).toEqual([width, height]);
    expect(prepared.model.pages).toHaveLength(1);
    expect(layoutToSvg(prepared.model)).toContain(vin);
  });

  it("refuses an electric Cadillac that is not the Escalade IQL, whose layout carries its own emissions panel", async () => {
    const prepared = prepareSticker(await reportFor(FIXTURE_VINS.ev));
    expect(prepared.kind).toBe("unsupported_template");
  });

  it("refuses a make with no approved template instead of using a generic or borrowed layout", async () => {
    const prepared = prepareSticker(await reportFor(FIXTURE_VINS.unsupported));
    expect(prepared.kind).toBe("unsupported_template");
    expect(prepared.kind === "unsupported_template" && prepared.missing.join(" ")).toMatch(/no approved TESLA template/);
  });

  it("refuses a typical-for-trim record, because it is not this VIN's own build", async () => {
    const report = await reportFor(FIXTURE_VINS.gasoline);
    report.renderData.generic = true;
    const prepared = prepareSticker(report);
    expect(prepared.kind).toBe("unsupported_template");
    expect(prepared.kind === "unsupported_template" && prepared.missing.join(" ")).toMatch(/generic trim match/);
  });

  it("refuses a record with no fuel type rather than guessing a fuel panel", async () => {
    const report = await reportFor(FIXTURE_VINS.hybrid);
    report.renderData.epa = null;
    const prepared = prepareSticker(report);
    expect(prepared.kind).toBe("unsupported_template");
    expect(prepared.facts.fuelClass).toBeNull();
  });

  it("keeps a long equipment list on one page of the approved template", async () => {
    const prepared = prepareSticker(await reportFor(FIXTURE_VINS.long));
    expect(prepared.kind).toBe("ready");
    if (prepared.kind !== "ready") return;
    expect(prepared.model.pages).toHaveLength(1);
    expect(prepared.model.fit.ok).toBe(true);
  });
});

describe("stickerFacts", () => {
  it("shows MPG, cost and ratings for a gasoline vehicle from the record", async () => {
    const { economy, safety } = stickerFacts((await reportFor(FIXTURE_VINS.gasoline)).renderData);
    expect(value(economy, "Combined")).toBe("17 MPG");
    expect(value(economy, "Annual fuel cost")).toBe("$3,250");
    expect(value(economy, "Five-year fuel cost against the average new vehicle")).toBe("Spends $5,000 more");
    expect(value(economy, "Greenhouse gas rating")).toBe("3 of 10");
    expect(value(economy, "Smog rating")).toBe("5 of 10");
    expect(value(safety, "Rollover")).toBe("5 of 5 stars");
  });

  it("shows MPGe and electric range for an electric vehicle, and no gallons row", async () => {
    const { economy } = stickerFacts((await reportFor(FIXTURE_VINS.ev)).renderData);
    expect(value(economy, "Combined")).toBe("89 MPGe");
    expect(value(economy, "Electric range")).toBe("307 miles");
    expect(economy.some((r) => r.label === "Fuel use")).toBe(false);
  });

  it("shows MPGe, gasoline-only MPG and electric range for a plug-in hybrid", async () => {
    const { economy } = stickerFacts((await reportFor(FIXTURE_VINS.phev)).renderData);
    expect(value(economy, "Electricity and gasoline")).toBe("56 MPGe");
    expect(value(economy, "Gasoline only")).toBe("23 MPG");
    expect(value(economy, "Electric range")).toBe("26 miles");
  });

  it("leaves missing EPA and NHTSA values empty and names what is missing", async () => {
    const facts = stickerFacts((await reportFor(FIXTURE_VINS.partial)).renderData);
    expect(value(facts.economy, "Combined")).toBe("17 MPG");
    expect(value(facts.economy, "Annual fuel cost")).toBeNull();
    expect(value(facts.economy, "Tailpipe CO2")).toBeNull();
    expect(value(facts.economy, "Greenhouse gas rating")).toBeNull();
    expect(value(facts.safety, "Overall")).toBeNull();
    expect(value(facts.safety, "Frontal crash, driver")).toBe("4 of 5 stars");
    expect(facts.gaps).toContain("5 of 9 fuel economy and environment values were not provided.");
    expect(facts.gaps).toContain("4 of 6 crash-test categories are not rated.");
  });

  it("says there is no EPA record and that NHTSA has not rated the vehicle, without rows of invented values", async () => {
    const facts = stickerFacts((await reportFor(FIXTURE_VINS.diesel)).renderData);
    expect(facts.fuelClass).toBe("diesel");
    expect(facts.economy).toEqual([]);
    expect(facts.safety).toEqual([]);
    expect(facts.economyNote).toMatch(/No EPA fuel economy record/);
    expect(facts.safetyNote).toBe("NHTSA lists this vehicle as not rated.");
  });

  it("says when no verified crash-test rating came back", async () => {
    const facts = stickerFacts((await reportFor(FIXTURE_VINS.hybrid)).renderData);
    expect(facts.safety).toEqual([]);
    expect(facts.safetyNote).toMatch(/No verified NHTSA crash-test ratings/);
  });

  it("reads a gasoline-and-electricity fuel name as a plug-in hybrid", async () => {
    const data = (await reportFor(FIXTURE_VINS.gasoline)).renderData;
    data.epa = { ...data.epa!, fuelType: "Premium Gasoline and Electricity" };
    expect(fuelClassFor(data)).toBe("phev");
  });
});
