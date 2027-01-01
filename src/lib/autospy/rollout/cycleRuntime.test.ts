import { describe, expect, it } from "vitest";
import { buildCycleDeps, type CycleConfig, type CycleIO } from "./cycleRuntime.ts";
import { memoryCycleStore, runDailyCycle } from "./orchestrator.ts";
import { fleet, mockInventoryTransport } from "./testTransport.ts";
import { AT, RUN_DAY, watchlist } from "./testHarness.ts";
import type { NormalizedObservation } from "./types.ts";

const own = (): NormalizedObservation[] => fleet("900000", 20, { price: 55000 }).map((l, i) => ({
  provider: "sftp_feed", providerListingId: `FEED-${i}`, rooftopId: "RT-0", providerRooftopId: "900000", vin: l.vin, condition: "new", available: true, stock: `S${i}`,
  modelYear: 2027, make: "INFINITI", model: "QX60", trim: "LUXE", drivetrain: "AWD", powertrain: null, body: null, msrpCents: 6_000_000, advertisedCents: 5_500_000,
  mandatoryFeesOutsideCents: 0, dealerAddOnsOutsideCents: 0, conditionalIncentivesEmbeddedCents: 0, destinationIncluded: true, observedAt: AT, fetchedAt: AT, sourceUrl: null,
  fieldSources: { identity: "dealer_feed" }, duplicateCount: 0, duplicateConflict: false,
}));
const competitors = () => [1, 2, 3, 4, 5].flatMap((i) => fleet(String(900000 + i), 20, { price: 55000 + i * 100 }));
const cfg = (over: Partial<CycleConfig> = {}): CycleConfig => ({
  rooftopId: "RT-0", tenantId: "T1", runDay: RUN_DAY, timezone: "America/New_York", asOf: AT, environment: "local",
  contractRevision: "c1", budgetRevision: "b1", pageMicrousd: 1_000_000, maxPagesPerRun: 2,
  licensing: { inventoryRetentionSeconds: 86_400 * 90, factoryEvidenceRetention: "permitted", crossTenantReuse: "unknown", customerDisplay: "limited" }, ...over,
});
function io(over: Partial<CycleIO> = {}) {
  const published: string[] = [], reports: string[] = [];
  const ownRows = own();
  const value: CycleIO = {
    watchlist: async () => watchlist(5, { ownInventory: { mode: "sftp", feedHealthy: true } }),
    ownVehicles: async () => ownRows,
    expectedListings: async () => ({ "RT-1": 20, "RT-2": 20, "RT-3": 20, "RT-4": 20, "RT-5": 20 }),
    storedEvidence: async (vins) => ({
      decodes: vins.slice(0, 15).map((vin) => ({ vin, fetchedAt: "2026-12-01T00:00:00Z", payload: { vin, year: 2027, make: "INFINITI", model: "QX60", trim: "LUXE", combined_msrp: "60000" } })),
      feed: ownRows.map((o) => ({ vin: o.vin, year: 2027, make: "INFINITI", model: "QX60", trim: "LUXE", drivetrain: "AWD", body: null, engine: null, transmission: null, exteriorColor: null, interiorColor: null, msrp: 60000, observedAt: AT })),
    }),
    publish: async (s) => { published.push(s.snapshotId); },
    report: async (r) => { reports.push(r.subject); },
    ...over,
  };
  return { value, published, reports };
}
const WATCH = new Set(["RT-0", "RT-1", "RT-2", "RT-3", "RT-4", "RT-5"]);

describe("production cycle runtime", () => {
  it("makes one combined competitor request, reuses stored evidence and buys no decode", async () => {
    const t = mockInventoryTransport(competitors());
    const x = io();
    const d = buildCycleDeps(cfg(), x.value, t, memoryCycleStore(), "w1", Date.parse(AT));
    const r = await runDailyCycle(d, WATCH);
    expect(r.status).toBe("published");
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0].params.mc_rooftop_id.split(",")).toHaveLength(5);
    expect(d.stats).toEqual({ reusedEvidence: 20, missingEvidence: 0, decodesBought: 0 });
    expect(r.snapshot!.vins).toHaveLength(20);
    expect(x.published).toEqual([r.snapshot!.snapshotId]);
    expect(x.reports).toHaveLength(1);
    expect(x.reports[0]).toMatch(/^AutoSpy 2027-01-12: \d+ vehicles? priced above a competitor$/);
  });

  it("an interrupted run resumes after restart without a second paid request", async () => {
    const t = mockInventoryTransport(competitors());
    const store = memoryCycleStore();
    let fail = true;
    const x = io({ publish: async () => { if (fail) throw new Error("publish_unavailable"); } });
    const first = await runDailyCycle(buildCycleDeps(cfg(), x.value, t, store, "w1", Date.parse(AT)), WATCH);
    expect(first).toMatchObject({ status: "halted", haltedAt: "publish" });
    fail = false;
    const second = await runDailyCycle(buildCycleDeps(cfg(), x.value, t, store, "w2", Date.parse(AT)), WATCH);
    expect(second.status).toBe("published");
    expect(t.calls).toHaveLength(1);
  });

  it("refuses before any request without a contract rate, a fresh own feed or a watchlist", async () => {
    for (const [c, o, reason] of [
      [cfg({ pageMicrousd: null }), io().value, "preflight"],
      [cfg(), io({ ownVehicles: async () => [] }).value, "preflight"],
      [cfg(), io({ watchlist: async () => null }).value, "preflight"],
      [cfg(), io({ watchlist: async () => watchlist(5) }).value, "preflight"],
    ] as const) {
      const t = mockInventoryTransport(competitors());
      const r = await runDailyCycle(buildCycleDeps(c, o, t, memoryCycleStore(), "w1", Date.parse(AT)), WATCH);
      expect(r).toMatchObject({ status: "halted", haltedAt: reason });
      expect(t.calls).toHaveLength(0);
    }
  });

  it("a run cap of zero pages spends nothing", async () => {
    const t = mockInventoryTransport(competitors());
    const r = await runDailyCycle(buildCycleDeps(cfg({ ceilings: { runMicrousd: 0 } }), io().value, t, memoryCycleStore(), "w1", Date.parse(AT)), WATCH);
    expect(t.calls).toHaveLength(0);
    expect(r.snapshot?.quality ?? "stale").not.toBe("complete");
  });
});

describe("cycle morning report", () => {
  it("never reports price positions when no competitor was checked", async () => {
    const { buildCycleReport } = await import("./cycleReport.ts");
    const t = mockInventoryTransport(competitors(), { failOnCall: 1, status: 503 });
    const subjects: string[] = [];
    const x = io({ report: async (r) => { subjects.push(r.subject); } });
    const r = await runDailyCycle(buildCycleDeps(cfg(), x.value, t, memoryCycleStore(), "w1", Date.parse(AT)), WATCH);
    expect(subjects).toEqual(["AutoSpy 2027-01-12: competitors not checked"]);
    const rep = buildCycleReport(r.snapshot!, { fresh: false, state: "late_waiting_for_provider", reportTargetAt: AT }, (id) => `Dealer ${id}`, ["RT-1", "RT-2"], ["provider_unavailable"]);
    expect(rep.text).toContain("No selected competitor was checked today (0 of 2)");
    expect(rep.text).toContain("Not checked: Dealer RT-1, Dealer RT-2.");
    expect(rep.text).toContain("not from today");
    expect(rep.text).not.toContain("Market position");
  });
});
