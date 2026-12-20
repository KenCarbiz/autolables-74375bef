import { describe, expect, it, vi } from "vitest";
import { collectWatchlistV2, type V2CollectDeps } from "./collectV2";
import type { WatchMember } from "./collect";
import { INVENTORY_PAGE_PLANNING_MICROUSD, projectSyndicationRequests } from "./intelligenceV2";
import { parseInventoryRow } from "./provider";
import { computePosition } from "./position";

const NOW = new Date("2026-12-11T12:00:00Z");
const vin = (n: number) => "5N1AL0MM0FC" + String(n).padStart(6, "0");
const rooftops = (n: number) => Array.from({ length: n }, (_, i) => "r" + i);
const members = (ids: string[]): WatchMember[] => ids.map(id => ({ rooftopId: "dealer-" + id, providerDealerId: id, state: "active" }));
function listings(ids: string[], total: number) {
  return Array.from({ length: total }, (_, i) => ({ mc_rooftop_id: ids[i % ids.length], vin: vin(i + 1), inventory_type: "new",
    price: 50000, msrp: 55000, last_seen_at: "2026-12-11T06:00:00Z", build: { year: 2027, make: "INFINITI", model: "QX60", trim: "LUXE" } }));
}
// Simulated MarketCheck syndication endpoint: honours mc_rooftop_id, start and
// rows exactly as the real API does. No network.
function provider(all: Record<string, unknown>[]) {
  return vi.fn(async (_path: string, params: Record<string, string>) => {
    const ids = params.mc_rooftop_id.split(","), start = Number(params.start), rows = Number(params.rows);
    const matching = all.filter(l => ids.includes(String(l.mc_rooftop_id)));
    return { status: 200, body: { num_found: matching.length, listings: matching.slice(start, start + rows) } };
  });
}
function deps(get: V2CollectDeps["transport"]["get"]): V2CollectDeps {
  return { transport: { get }, reservePage: vi.fn(async () => true), previous: vi.fn(async () => new Map()), now: NOW,
    maxIds: 10, pageSize: 1500, maxPagesPerBatch: 20, releaseEnabled: true, licenseVerified: true, providerCertified: true };
}

describe("syndication acceptance: request counts", () => {
  it.each([
    [5, 750, 1],
    [10, 1500, 1],
    [10, 1501, 2],
    [11, 100, 2],
    [20, 3000, 2],
  ])("%i rooftops with %i listings make %i paid request(s), matching the projection", async (n, total, expected) => {
    const ids = rooftops(n), get = provider(listings(ids, total)), d = deps(get);
    const out = await collectWatchlistV2(members(ids), d);
    expect(get).toHaveBeenCalledTimes(expected);
    expect(d.reservePage).toHaveBeenCalledTimes(expected);
    expect(Object.values(out).every(r => r.status === "baseline_pending")).toBe(true);
    expect(Object.values(out).reduce((a, r) => a + r.rows.length, 0)).toBe(total);
    const perRooftop = ids.map(id => listings(ids, total).filter(l => l.mc_rooftop_id === id).length);
    expect(projectSyndicationRequests(perRooftop)).toMatchObject({ requestsPerRun: expected, microusdPerRun: expected * INVENTORY_PAGE_PLANNING_MICROUSD });
  });

  it("never requests a page after the validated total is reached", async () => {
    const ids = rooftops(10), get = provider(listings(ids, 1501)), d = deps(get);
    await collectWatchlistV2(members(ids), d);
    expect(get.mock.calls.map(c => c[1].start)).toEqual(["0", "1500"]);
    expect(d.reservePage).toHaveBeenNthCalledWith(2, ids, 1);
  });

  it("projects the monthly cost at the $1.00 planning price", () => {
    expect(projectSyndicationRequests(Array(10).fill(150)).microusdPerRun * 30).toBe(30_000_000);
    expect(projectSyndicationRequests(Array(10).fill(151)).microusdPerRun * 30).toBe(60_000_000);
    expect(() => projectSyndicationRequests([1], { maxIds: 11 })).toThrow("invalid_projection");
    expect(() => projectSyndicationRequests([1], { rowsPerRequest: 1501 })).toThrow("invalid_projection");
  });
});

describe("syndication acceptance: truthful failure status", () => {
  it("stops before dispatch when the budget cannot cover the next page", async () => {
    const ids = rooftops(10), get = provider(listings(ids, 1501)), d = deps(get);
    d.reservePage = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const out = await collectWatchlistV2(members(ids), d);
    expect(get).toHaveBeenCalledTimes(1);
    expect(Object.values(out).every(r => r.reason === "budget_refused" && r.rows.length === 0)).toBe(true);
  });

  it.each([
    ["HTTP 429", async () => ({ status: 429, body: null }), "rate_limited"],
    ["HTTP 422", async () => ({ status: 422, body: null }), "provider_rejected"],
    ["timeout", async () => { throw new Error("timeout"); }, "transport_failed"],
    ["incomplete", async () => ({ status: 200, body: { num_found: 3, listings: listings(["r0"], 1) } }), "incomplete"],
  ] as const)("%s yields no fresh coverage", async (_label, get, reason) => {
    const d = deps(vi.fn(get));
    const out = await collectWatchlistV2(members(["r0"]), d);
    expect(out["dealer-r0"].rows).toHaveLength(0);
    expect(out["dealer-r0"].status).toBe("failed");
    expect(out["dealer-r0"].reason).toContain(reason);
    expect(d.previous).not.toHaveBeenCalled();
  });

  it("refuses stale provider inventory as fresh evidence", async () => {
    const stale = listings(["r0"], 2).map(l => ({ ...l, last_seen_at: "2026-12-01T00:00:00Z" }));
    const out = await collectWatchlistV2(members(["r0"]), deps(provider(stale)));
    expect(out["dealer-r0"].status).toBe("stale");
    expect(out["dealer-r0"].rows).toHaveLength(0);
  });

  it("refuses conflicting rooftop attribution as complete coverage", async () => {
    const rows = listings(["r0"], 1).map(l => ({ ...l, dealer: { mc_rooftop_id: "r9" } }));
    const out = await collectWatchlistV2(members(["r0"]), deps(provider(rows.map(r => ({ ...r, mc_rooftop_id: "r0" })))));
    expect(out["dealer-r0"].rows).toHaveLength(0);
    expect(out["dealer-r0"].status).not.toBe("baseline_pending");
  });
});

describe("syndication acceptance: pricing truth and reuse", () => {
  const build = { year: 2027, make: "INFINITI", model: "QX60", trim: "LUXE", drivetrain: "AWD", fuel_type: "Gasoline", body_type: "SUV" };
  const row = (id: string, n: number, price: number | null) =>
    parseInventoryRow({ vin: vin(n), inventory_type: "new", ...(price === null ? {} : { price }), msrp: 55000, last_seen_at: "2026-12-11T06:00:00Z", build }, id, NOW.toISOString())!;

  it("never substitutes MSRP for a missing advertised price in a ranking", () => {
    const missing = row("c1", 2, null), priced = row("c2", 3, 51000), subject = row("own", 1, 50000);
    expect(missing.observation.price.advertisedCents).toBeNull();
    expect(missing.msrpCents).toBe(5500000);
    const position = computePosition({
      subject: { tenantId: "t", rooftopId: "own", oem: "INFINITI", listingInstanceId: subject.observation.listingInstanceId, vin: subject.observation.vin, build: subject.build, price: subject.observation.price },
      competitors: [missing, priced].map((r, i) => ({ evidenceId: "e" + i, rooftopId: r.observation.competitorRooftopId, listingInstanceId: r.observation.listingInstanceId,
        vin: r.observation.vin, build: r.build, price: r.observation.price, observedAt: r.observation.observedAt })),
      selectedDealerIds: ["c1", "c2"], freshDealerIds: ["c1", "c2"], calculatedAt: NOW.toISOString(),
    });
    expect(position.lowestCompetitorComparableCents).toBe(5100000);
    expect(position.lowestCompetitorRooftopId).toBe("c2");
    expect(position.eligibleCompetitorVinCount).toBe(1);
    expect(position.basis).toBe("advertised_headline");
  });

  it("positions every VIN from one stored collection with no further paid request", async () => {
    const ids = rooftops(3), get = provider(listings(ids, 30)), d = deps(get);
    const out = await collectWatchlistV2(members(ids), d);
    expect(get).toHaveBeenCalledTimes(1);
    const stored = Object.values(out).flatMap(r => r.rows);
    for (let n = 100; n < 110; n++) {
      const subject = row("own", n, 50000);
      computePosition({
        subject: { tenantId: "t", rooftopId: "own", oem: "INFINITI", listingInstanceId: subject.observation.listingInstanceId, vin: subject.observation.vin, build: subject.build, price: subject.observation.price },
        competitors: stored.map((r, i) => ({ evidenceId: "e" + i, rooftopId: r.observation.competitorRooftopId, listingInstanceId: r.observation.listingInstanceId,
          vin: r.observation.vin, build: r.build, price: r.observation.price, observedAt: r.observation.observedAt })),
        selectedDealerIds: Object.keys(out), freshDealerIds: Object.keys(out), calculatedAt: NOW.toISOString(),
      });
    }
    expect(get).toHaveBeenCalledTimes(1);
    expect(d.reservePage).toHaveBeenCalledTimes(1);
  });
});
