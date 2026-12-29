import { describe, it, expect } from "vitest";
import { enrichEpaRecord, epaEnrichmentDue, epaLookupDue, lookupEpa, EPA_EMISSIONS_VERSION, EPA_RETRY_MS } from "../../../supabase/functions/_shared/epaLookup.ts";
import { EPA_MATCHER_VERSION, type EpaClient } from "../../../supabase/functions/_shared/epaMatch.ts";

const NOW = Date.parse("2026-12-01T22:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const verified = { matcherVersion: EPA_MATCHER_VERSION, combined: 24 };

describe("epaLookupDue", () => {
  it("looks up a car that was never checked", () => {
    expect(epaLookupDue({ epa_economy: null, epa_checked_at: null }, null, NOW)).toBe(true);
  });
  it("skips a car with a verified record", () => {
    expect(epaLookupDue({ epa_economy: verified, epa_checked_at: ago(40 * 86400000) }, ago(1000), NOW)).toBe(false);
  });
  it("re-checks a record from an unverified matcher", () => {
    expect(epaLookupDue({ epa_economy: { matcherVersion: "epa-match-v1" }, epa_checked_at: ago(1000) }, null, NOW)).toBe(true);
  });
  it("waits a day after a refusal", () => {
    expect(epaLookupDue({ epa_economy: null, epa_checked_at: ago(EPA_RETRY_MS - 60000) }, null, NOW)).toBe(false);
    expect(epaLookupDue({ epa_economy: null, epa_checked_at: ago(EPA_RETRY_MS) }, null, NOW)).toBe(true);
  });
  it("retries at once when a decode landed after the refusal", () => {
    expect(epaLookupDue({ epa_economy: null, epa_checked_at: ago(3600000) }, ago(60000), NOW)).toBe(true);
    expect(epaLookupDue({ epa_economy: null, epa_checked_at: ago(60000) }, ago(3600000), NOW)).toBe(false);
  });
});

const client = (menu: Record<string, { option: string; id: string; v: Record<string, unknown> }[]>): EpaClient => ({
  models: async () => Object.keys(menu).map((m) => ({ text: m, value: m })),
  options: async (_y, _mk, model) => (menu[model] || []).map((o) => ({ text: o.option, value: o.id })),
  vehicle: async (id) => {
    for (const opts of Object.values(menu)) for (const o of opts) if (o.id === id) return { id, ...o.v } as never;
    return null;
  },
});

describe("lookupEpa", () => {
  const gas = { atvType: null, fuelType: "Premium", fuelType1: "Premium Gasoline" };
  const q50 = client({
    "Q50": [
      { option: "Auto (S7), 6 cyl, 3.0 L, Turbo", id: "a", v: { ...gas, city08: 20, highway08: 29, comb08: 23 } },
      { option: "Auto (S7), 4 cyl, 2.0 L, Turbo", id: "b", v: { ...gas, city08: 23, highway08: 30, comb08: 26 } },
    ],
    "Q50 AWD": [
      { option: "Auto (S7), 6 cyl, 3.0 L, Turbo", id: "c", v: { ...gas, city08: 19, highway08: 27, comb08: 22 } },
    ],
  });

  it("matches with the decoded engine and drive, and records the fuel type", async () => {
    const r = await lookupEpa({ ymm: "2018 INFINITI Q50", trim: "3.0t LUXE", mc: { engine: "3.0L V6", drivetrain: "AWD", transmission: "Automatic", fuel_type: "Premium Unleaded" } }, q50);
    expect("error" in r).toBe(false);
    if (!("error" in r)) {
      expect(r.combined).toBe(22);
      expect(r.fuelType).toBe("Premium");
      expect(r.matcherVersion).toBe(EPA_MATCHER_VERSION);
    }
  });

  it("refuses rather than guesses when the engine is unknown and the options disagree", async () => {
    const r = await lookupEpa({ ymm: "2018 INFINITI Q50", trim: null, mc: { drivetrain: "RWD" } }, q50);
    expect("error" in r).toBe(true);
  });

  it("reports a network failure as timeout_or_network", async () => {
    const broken: EpaClient = { models: async () => { throw new Error("down"); }, options: async () => [], vehicle: async () => null };
    expect(await lookupEpa({ ymm: "2018 INFINITI Q50", trim: null, mc: {} }, broken)).toEqual({ error: "timeout_or_network" });
  });

  // Relevant fields of fueleconomy.gov vehicle 44785; the service returns strings.
  const eqs = (v: Record<string, unknown>) => client({ "EQS 450 Plus": [{
    option: "Automatic (A1)", id: "44785",
    v: { atvType: "EV", fuelType: "Electricity", fuelType1: "Electricity", comb08: "97", range: "350", ...v },
  }] });
  const eqsListing = { ymm: "2022 Mercedes-Benz EQS 450 Plus", trim: "450 Plus", mc: { fuel_type: "Electricity" } };

  it("matches an EV whose only powertrain evidence is EPA's fuel spelling, and saves its consumption and charge time", async () => {
    const r = await lookupEpa(eqsListing, eqs({ combE: "35.0", charge240: "12.5" }));
    expect(r).toMatchObject({ vehicleId: 44785, combinedMpge: 97, kwhPer100Miles: 35, chargeTimeHours: 12.5, rangeMiles: 350, matcherVersion: EPA_MATCHER_VERSION });
  });

  it("records unavailable EV metrics as null rather than printing zero or inventing values", async () => {
    const r = await lookupEpa(eqsListing, eqs({ combE: "0.0", charge240: "" }));
    expect(r).toMatchObject({ vehicleId: 44785, kwhPer100Miles: null, chargeTimeHours: null });
  });
});

describe("a saved EV record from before the consumption and charge fields", () => {
  const legacy = {
    vehicleId: 44785, combined: 97, rangeMiles: 350, fuelType: "Electricity", atvType: "EV",
    matcherVersion: EPA_MATCHER_VERSION, checkedAt: ago(20 * 86400000),
  };
  const byId = (vehicle: EpaClient["vehicle"]): EpaClient => ({ models: async () => [], options: async () => [], vehicle });
  const up = byId(async () => ({ id: "44785", atvType: "EV", comb08: "97", combE: "35.0", charge240: "12.5", range: "350" }));
  const down = byId(async () => { throw new Error("fueleconomy_503"); });

  it("is read again by EPA id on the next sticker run, without a re-match and keeping what was saved", async () => {
    expect(epaLookupDue({ epa_economy: legacy, epa_checked_at: legacy.checkedAt }, null, NOW)).toBe(false);
    expect(epaEnrichmentDue(legacy, NOW)).toBe(true);
    const r = await enrichEpaRecord(legacy, up);
    expect(r).toMatchObject({ ...legacy, kwhPer100Miles: 35, chargeTimeHours: 12.5, emissionsVersion: EPA_EMISSIONS_VERSION });
    expect(epaEnrichmentDue(r, NOW)).toBe(false);
  });

  it("keeps the saved record when the read fails and tries again after a day, not on every run", async () => {
    const failed = await enrichEpaRecord(legacy, down) as Record<string, unknown>;
    expect(failed).toMatchObject(legacy);
    expect(failed).not.toHaveProperty("kwhPer100Miles");
    const at = Date.parse(String(failed.enrichFailedAt));
    expect(epaEnrichmentDue(failed, at + EPA_RETRY_MS - 1)).toBe(false);
    expect(epaEnrichmentDue(failed, at + EPA_RETRY_MS)).toBe(true);
    const repaired = await enrichEpaRecord(failed as typeof legacy, up);
    expect(repaired).toMatchObject({ kwhPer100Miles: 35, chargeTimeHours: 12.5 });
    expect(epaEnrichmentDue(repaired, at + 2 * EPA_RETRY_MS)).toBe(false);
  });
});
