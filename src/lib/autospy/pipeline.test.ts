import { describe, expect, it } from "vitest";
import { collectWatchlist, attachImpacts } from "./collect";
import { FIXTURE_DEALERS, fixtureTransport } from "./fixtureTransport";
import type { Observation } from "./diff";
import { buildMorningReport, reportCoverage } from "./report";
import { DEFAULT_SETTINGS } from "./settings";
import type { PriceChange } from "./contracts";

// The whole competitor pipeline on the staging fixture: three runs of the real
// collect, diff and report code against an in-memory observation store.
describe("fixture collection pipeline (MarketCheck stand-in)", () => {
  const members = FIXTURE_DEALERS.map((d) => ({ rooftopId: d.providerDealerId, providerDealerId: d.providerDealerId, state: "active" as const }));
  const store = new Map<string, Map<string, Observation>>();
  const runs = new Map<string, number>();
  const own = [{ listingInstanceId: "own-qx60-1", build: { year: 2026, make: "INFINITI", model: "QX60", trim: "SPORT", drivetrain: "AWD", powertrain: "gas", body: "SUV", options: null } }];

  async function runOnce(day: number) {
    const res = await collectWatchlist(members, {
      transport: fixtureTransport((id) => runs.get(id) ?? 0),
      provider: "fixture",
      admit: async () => true,
      previous: async (id) => store.get(id) ?? new Map(),
      now: new Date(Date.UTC(2026, 11, 1 + day, 11, 30)),
    });
    for (const [id, r] of Object.entries(res)) {
      runs.set(id, (runs.get(id) ?? 0) + 1);
      const m = store.get(id) ?? new Map<string, Observation>();
      for (const row of r.rows) m.set(row.observation.listingInstanceId, row.observation);
      store.set(id, m);
    }
    const events: PriceChange[] = Object.values(res).flatMap((r) => r.events);
    const buildByVin = new Map(Object.values(res).flatMap((r) => r.rows.map((row) => [row.observation.vin, row.build] as const)));
    const report = buildMorningReport({
      tenantId: "t", rooftopId: "own", oem: "INFINITI", generatedAt: new Date(Date.UTC(2026, 11, 1 + day, 12)), settings: { ...DEFAULT_SETTINGS, thresholdCents: 0 },
      selectedDealerIds: members.map((m) => m.rooftopId), dealerStatus: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v.status])),
      events: attachImpacts(events, buildByVin, own),
    });
    return { res, events, report };
  }

  it("run 1 sets a baseline only: no events, no all-clear", async () => {
    const { res, events, report } = await runOnce(0);
    expect(Object.values(res).map((r) => r.status)).toEqual(["baseline_pending", "baseline_pending", "baseline_pending"]);
    expect(events).toEqual([]);
    expect(report.allClear).toBe(false);
    expect(report.coverage).not.toBe("complete");
    expect([...store.values()].flatMap((m) => [...m.values()]).every((o) => o.provider === "fixture")).toBe(true);
  });

  it("run 2: one $800 drop at one dealer creates exactly one event, tied to our matching car", async () => {
    const { events, report } = await runOnce(1);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ classification: "price_decrease", decreaseCents: 80_000, vin: "5N1DL1FS1TC000101", competitorRooftopId: "fixture-infiniti-a" });
    expect(report.coverage).toBe("complete");
    expect(report.events).toHaveLength(1);
    expect(report.distinctAffectedOwnListingIds).toEqual(["own-qx60-1"]);
    expect(report.allClear).toBe(false);
  });

  it("run 3: the same price again is not a second event, and a 429 dealer blocks any all-clear", async () => {
    const { res, events, report } = await runOnce(2);
    expect(events).toEqual([]);
    expect(res["fixture-infiniti-c"]).toMatchObject({ status: "failed", reason: "rate_limited" });
    expect(reportCoverage(members.map((m) => m.rooftopId), Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v.status]))).coverage).toBe("partial");
    expect(report).toMatchObject({ coverage: "partial", allClear: false });
  });
});
