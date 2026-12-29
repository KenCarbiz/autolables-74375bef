import { describe, expect, it } from "vitest";
import { dedupeAdvertisements, executeCollection, planCollection, type PlanInput } from "./collection.ts";
import { mockSecondaryAdapter } from "./adapter.ts";
import { fleet, mockInventoryTransport, type MockListing } from "./testTransport.ts";
import { AT, RUN_DAY, adapter, guard, rooftop, watchlist } from "./testHarness.ts";
import { nationalBackendInputs } from "./nationalFixture.ts";
import type { NormalizedObservation } from "./types.ts";

const plan = (over: Partial<PlanInput> = {}, counts: Record<string, number> = {}) => planCollection({
  runDay: RUN_DAY, environment: "local", watchlists: [watchlist(5)], adapter: adapter(), expectedListings: counts,
  alreadyCollected: new Set(), contractRevision: "SYN-CONTRACT-1@r1", budgetRevision: "pilot-budget@r1", maxPagesPerRun: 2, ...over,
});
const counts = (own: number, each: number, n = 5) => Object.fromEntries([["RT-0", own], ...Array.from({ length: n }, (_, i) => [`RT-${i + 1}`, each])]);

async function run(listings: MockListing[], c: Record<string, number>, g = guard(), completed = new Set<string>(), behaviour = {}) {
  const p = plan({}, c);
  const t = mockInventoryTransport(listings, behaviour);
  const r = await executeCollection({ plan: p, adapter: adapter(), transport: t, guard: g, caller: "autospy-collect", product: "autospy", tenantId: "T1", environment: "local", at: AT, completedPlans: completed, chargeRooftopId: "RT-0" });
  return { p, t, r, g };
}
const listingsFor = (own: number, each: number, n = 5) => [...fleet("900000", own), ...Array.from({ length: n }, (_, i) => fleet(String(900001 + i), each)).flat()];

describe("collection economics", () => {
  it("five competitors with 625 vehicles need one page; with the subscriber's 125 it is 750 and still one page", () => {
    const comps = plan({ watchlists: [watchlist(5, { ownInventory: { mode: "sftp", feedHealthy: true } })] }, counts(125, 125));
    expect(comps.batches.map((b) => b.expectedListings)).toEqual([625]);
    expect(comps.estimatedPages).toBe(1);
    const both = plan({}, counts(125, 125));
    expect(both.batches).toHaveLength(1);
    expect(both.batches[0].expectedListings).toBe(750);
    expect(both.estimatedPages).toBe(1);
    expect(both.plannedExposureMicrousd).toBe(1_000_000);
  });

  it("exactly 1,500 listings make one request and no empty final page; 1,499 also one; 1,501 two", async () => {
    for (const [total, pages] of [[1499, 1], [1500, 1], [1501, 2]] as const) {
      const each = Math.floor(total / 6), own = total - each * 5;
      const { r, t } = await run(listingsFor(own, each), counts(own, each));
      expect(r.status).toBe("complete");
      expect(t.calls).toHaveLength(pages);
      expect(r.pagesDispatched).toBe(pages);
      expect(r.observations).toHaveLength(total);
    }
  });

  it("refuses before any page when the plan cannot fit its page limit or its rate is unknown", () => {
    expect(plan({ maxPagesPerRun: 1 }, counts(1, 1500)).status).toBe("refused");
    expect(plan({ adapter: adapter(null) }, counts(125, 125))).toMatchObject({ status: "refused", reasons: ["unknown_rate"] });
  });

  it("a second scheduler invocation for the same cycle makes zero paid requests", async () => {
    const g = guard(), done = new Set<string>();
    const first = await run(listingsFor(125, 125), counts(125, 125), g, done);
    const again = await run(listingsFor(125, 125), counts(125, 125), g, done);
    expect(first.r.pagesDispatched).toBe(1);
    expect(again.r.status).toBe("replayed");
    expect(again.t.calls).toHaveLength(0);
    // Even without the completion record, the page reservation replays instead of buying again.
    const third = await run(listingsFor(125, 125), counts(125, 125), g, new Set());
    expect(third.t.calls).toHaveLength(0);
    expect(g.ledger.filter((e) => e.state === "settled")).toHaveLength(1);
  });

  it("stops on a changing total and on a timeout keeps the page billing-uncertain", async () => {
    const drift = await run(listingsFor(1600, 0), counts(1600, 0), guard(), new Set(), { totalDrift: 7 });
    expect(drift.t.calls).toHaveLength(2);
    expect(drift.r.status).toBe("partial");
    expect(drift.r.issues).toContain("unstable_total");
    const g = guard();
    const timeout = await run(listingsFor(125, 125), counts(125, 125), g, new Set(), { throwOnCall: 1 });
    expect(timeout.r.status).toBe("partial");
    expect(timeout.r.billingUncertain).toBe(1);
    expect(g.ledger.find((e) => e.category === "syndication")!.state).toBe("billing_uncertain");
  });

  it("rejects out-of-scope and used records; never interprets a partial page as complete inventory", async () => {
    const extra: MockListing[] = [{ ...fleet("900001", 1)[0], vin: "JN8AZ2NE0R9000001", inventory_type: "used" }];
    const { r } = await run([...listingsFor(10, 10), ...extra], counts(10, 10));
    expect(r.observations.every((o) => o.condition === "new")).toBe(true);
    expect(r.observations).toHaveLength(60);
  });
});

describe("watchlists and physical rooftop identity", () => {
  it("standard is five; ten needs the expansion entitlement and an approval", () => {
    expect(plan({ watchlists: [watchlist(6)] }).reasons).toContain("WL-1:competitor_limit_exceeded");
    expect(plan({ watchlists: [watchlist(10, { entitlement: { competitorTier: "expansion", expansionApprovedBy: null } })] }).status).toBe("refused");
    expect(plan({ watchlists: [watchlist(10, { entitlement: { competitorTier: "expansion", expansionApprovedBy: "owner" } })] }, counts(100, 100, 10)).status).toBe("ready");
  });

  it("refuses self-comparison, cross-OEM, duplicates and substituted dealer ids", () => {
    const self = watchlist(4); self.competitors.push(rooftop(0));
    expect(plan({ watchlists: [self] }).reasons.join()).toContain("subscriber_listed_as_competitor");
    const oem = watchlist(4); oem.competitors.push(rooftop(9, { oem: "LEXUS" }));
    expect(plan({ watchlists: [oem] }).reasons.join()).toContain("cross_oem_competitor");
    const dup = watchlist(4); dup.competitors.push(rooftop(1));
    expect(plan({ watchlists: [dup] }).reasons.join()).toContain("duplicate_competitor");
    const sub = watchlist(4); sub.competitors.push(rooftop(8, { providerIdType: "dealer_id" }));
    expect(plan({ watchlists: [sub] }).reasons.join()).toContain("not_a_verified_rooftop_id");
    const unverified = watchlist(4); unverified.competitors.push(rooftop(7, { idEvidenceRef: null }));
    expect(plan({ watchlists: [unverified] }).reasons.join()).toContain("rooftop_id_unverified");
  });

  it("own-dealer provider collection needs an authorization and purpose; the SFTP feed is not bought again", () => {
    expect(plan({ watchlists: [watchlist(5, { ownInventory: { mode: "provider", authorizedBy: null, purpose: null } })] }).status).toBe("refused");
    const sftp = plan({ watchlists: [watchlist(5, { ownInventory: { mode: "sftp", feedHealthy: false } })] }, counts(125, 125));
    expect(sftp.batches.flatMap((b) => b.rooftopIds)).not.toContain("RT-0");
  });

  it("shares a rooftop across watchlists only where reuse is licensed; otherwise fails closed", () => {
    const other = watchlist(5, { watchlistId: "WL-2", tenantId: "T2", subscriber: rooftop(20, { tenantId: "T2" }) });
    expect(plan({ watchlists: [watchlist(5), other] }).reasons).toContain("cross_tenant_reuse_not_permitted");
    const sameTenant = watchlist(5, { watchlistId: "WL-3", subscriber: rooftop(30) });
    const p = plan({ watchlists: [watchlist(5), sameTenant] }, { ...counts(100, 100), "RT-30": 100 });
    expect(p.status).toBe("ready");
    expect(p.batches.flatMap((b) => b.rooftopIds).filter((r) => r === "RT-1")).toHaveLength(1);
    expect(p.batches.find((b) => b.rooftopIds.includes("RT-1"))!.sponsors).toEqual(["WL-1", "WL-3"]);
  });

  it("rooftops already held fresh today are reused, not purchased", () => {
    const p = plan({ alreadyCollected: new Set(["RT-1", "RT-2"]) }, counts(100, 100));
    expect(p.reused).toEqual(["RT-1", "RT-2"]);
    expect(p.batches.flatMap((b) => b.rooftopIds)).not.toContain("RT-1");
  });
});

describe("advertisement deduplication (preserves PR #254)", () => {
  const base = nationalBackendInputs().competitors[0];
  const ad = (o: Partial<NormalizedObservation>): NormalizedObservation => ({ ...base, ...o });
  it("keeps the most recently seen ad, counts duplicates, flags equal-time conflicts, keeps cross-rooftop rows", () => {
    const r = dedupeAdvertisements([
      ad({ providerListingId: "a", observedAt: "2027-01-12T01:00:00Z", advertisedCents: 1 }),
      ad({ providerListingId: "b", observedAt: "2027-01-12T03:00:00Z", advertisedCents: 2 }),
      ad({ providerListingId: "c", observedAt: "2027-01-12T03:00:00Z", advertisedCents: 3 }),
      ad({ providerListingId: "z", rooftopId: "ROOFTOP-SYN-B" }),
    ]);
    expect(r.observations).toHaveLength(2);
    expect(r.duplicatesCollapsed).toBe(2);
    const kept = r.observations.find((o) => o.rooftopId === base.rooftopId)!;
    expect(kept.providerListingId).toBe("b");
    expect(kept.duplicateCount).toBe(2);
    expect(kept.duplicateConflict).toBe(true);
    expect(r.crossRooftopVins).toEqual([base.vin]);
  });
});

describe("provider independence", () => {
  it("a second, differently shaped provider yields the same normalized contract", async () => {
    const m = mockSecondaryAdapter({ pageMicrousd: 500_000 });
    const res = await m.collectInventoryPage({ batchKey: "b", providerRooftopIds: ["S1"], rooftopIdByProviderId: { S1: "RT-1" }, pageIndex: 0, pageSize: 10, fetchedAt: AT }, {
      async get() { return { status: 200, body: { total: 1, results: [{ ref: "x1", store_ref: "S1", on_lot: true, seen_at: AT, vehicle: { vin: "JN8AZ2NE0R9000001", state: "NEW", year: 2027, brand: "infiniti", model: "QX60", grade: "LUXE", drive: "AWD" }, pricing: { list_cents: 6_000_000, sale_cents: 5_500_000, extra_fees_cents: 0, conditional_cents: 0 } }] } }; },
    });
    expect(res.status).toBe("ok");
    expect(res.observations[0]).toMatchObject({ provider: "mock_secondary", rooftopId: "RT-1", vin: "JN8AZ2NE0R9000001", make: "INFINITI", advertisedCents: 5_500_000, msrpCents: 6_000_000 });
    expect(m.getCapabilities().licensing.crossTenantReuse).toBe("prohibited");
    expect(m.validateRooftop(rooftop(1)).ok).toBe(false);
  });
});
