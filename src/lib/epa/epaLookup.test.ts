import { describe, it, expect } from "vitest";
import { epaLookupDue, lookupEpa, EPA_RETRY_MS } from "../../../supabase/functions/_shared/epaLookup.ts";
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
  it("repairs an already verified EV record once without disturbing verified gas", () => {
    const lastMatch = ago(1000);
    const ev = { ...verified, fuelType: "Electricity", checkedAt: lastMatch };
    expect(epaLookupDue({ epa_economy: ev, epa_checked_at: lastMatch }, null, NOW)).toBe(true);
    expect(epaLookupDue({ epa_economy: ev, epa_checked_at: ago(500) }, null, NOW)).toBe(false);
    expect(epaLookupDue({ epa_economy: ev, epa_checked_at: ago(EPA_RETRY_MS) }, null, NOW + EPA_RETRY_MS)).toBe(true);
    expect(epaLookupDue({ epa_economy: { ...ev, kwhPer100Miles: null, chargeTimeHours: null }, epa_checked_at: lastMatch }, null, NOW)).toBe(false);
    expect(epaLookupDue({ epa_economy: { ...verified, fuelType: "Premium Gasoline", checkedAt: lastMatch }, epa_checked_at: lastMatch }, null, NOW)).toBe(false);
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
      expect(r).not.toHaveProperty("kwhPer100Miles");
      expect(r).not.toHaveProperty("chargeTimeHours");
    }
  });

  it("refuses rather than guesses when the engine is unknown and the options disagree", async () => {
    const r = await lookupEpa({ ymm: "2018 INFINITI Q50", trim: null, mc: { drivetrain: "RWD" } }, q50);
    expect("error" in r).toBe(true);
  });

  it("records unavailable EV metrics as null rather than printing zero or inventing values", async () => {
    const ev = client({ "EQS 450 Plus": [{
      option: "Automatic (A1)", id: "44785",
      v: { atvType: "EV", fuelType: "Electricity", comb08: "97", combE: "0.0", charge240: "" },
    }] });
    const r = await lookupEpa({ ymm: "2022 Mercedes-Benz EQS 450 Plus", trim: "450 Plus", mc: { fuel_type: "Electricity" } }, ev);
    expect(r).toMatchObject({ kwhPer100Miles: null, chargeTimeHours: null });
  });

  it("reports a network failure as timeout_or_network", async () => {
    const broken: EpaClient = { models: async () => { throw new Error("down"); }, options: async () => [], vehicle: async () => null };
    expect(await lookupEpa({ ymm: "2018 INFINITI Q50", trim: null, mc: {} }, broken)).toEqual({ error: "timeout_or_network" });
  });
});
