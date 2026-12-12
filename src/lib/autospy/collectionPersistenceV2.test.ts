import { describe, expect, it, vi } from "vitest";
import { collectAndPersistV2, createV2PersistenceWriter, v2RunKey, type PersistedCollectionDeps } from "./collectionPersistenceV2";
import type { WatchMember } from "./collect";
const members: WatchMember[] = [{ rooftopId: "dealer-a", providerDealerId: "pa", state: "active" }];
const now = new Date("2026-12-11T12:00:00Z");
const row = { mc_rooftop_id: "pa", vin: "5N1AL0MM0FC123456", id: "listing-a", inventory_type: "new",
  price: 50000, msrp: 55000, last_seen_at: "2026-12-11T10:00:00Z",
  build: { year: 2027, make: "INFINITI", model: "QX60", trim: "LUXE" } };
function fixture(): PersistedCollectionDeps {
  return {
    transport: { get: vi.fn(async () => ({ status: 200, body: { listings: [row], num_found: 1 } })) },
    loadAuthorizedWatches: vi.fn(async () => [{ tenantId: "tenant-a", rooftopId: "store-a", providerDealerIds: ["pa"], authorized: true }]),
    reserveShared: vi.fn(async () => true), previous: vi.fn(async () => new Map()),
    newRequestId: () => "12345678-1234-4234-8234-123456789abc", inventoryPageMicrousd: 1000000,
    now, maxIds: 10, pageSize: 1, maxPagesPerBatch: 2, releaseEnabled: true, providerCertified: true,
    license: { contractRef: "fixture", sharedStorageAllowed: true, validUntil: "2026-12-12T00:00:00Z", retentionSeconds: 86400 },
    persist: vi.fn(async () => true),
  };
}
describe("transactional collection integration", () => {
  it("reserves, calls the provider and persists licensed evidence in order", async () => {
    const d = fixture(), order: string[] = [], get = d.transport.get;
    d.reserveShared = vi.fn(async () => { order.push("reserve"); return true; });
    d.transport.get = vi.fn(async (path: string, params: Record<string, string>) => { order.push("provider"); return get(path, params); });
    const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => { order.push("persist"); return { data: { observations_inserted: 1, events_inserted: 0 }, error: null }; });
    d.persist = createV2PersistenceWriter(rpc);
    const result = await collectAndPersistV2(members, d);
    expect(order).toEqual(["reserve", "provider", "persist"]);
    expect(result["dealer-a"]).toEqual({ status: "baseline_pending", reason: null, persisted: true, rows: 1, events: 0 });
    expect(rpc).toHaveBeenCalledWith("autospy_v2_persist_run", expect.objectContaining({
      p_dealer: "dealer-a", p_contract: "fixture", p_run_key: v2RunKey("dealer-a", now),
      p_observations: [expect.objectContaining({ dealer_id: "dealer-a", msrp_cents: 5500000 })],
    }));
  });
  it("does not promote failed or malformed writer results", async () => {
    for (const response of [{ data: null, error: "unavailable" }, { data: { observations_inserted: 2, events_inserted: 0 }, error: null }, { data: true, error: null }]) {
      const d = fixture(); d.persist = createV2PersistenceWriter(async () => response);
      expect((await collectAndPersistV2(members, d))["dealer-a"]).toEqual({ status: "failed", reason: "transactional_persistence_failed", persisted: false, rows: 0, events: 0 });
    }
    const d = fixture(); d.persist = async () => { throw Error("unavailable"); };
    expect((await collectAndPersistV2(members, d))["dealer-a"].persisted).toBe(false);
  });
  it("does not reserve, call or persist with an expired license or disabled release", async () => {
    for (const reason of ["license", "release", "provider"]) {
      const d = fixture();
      if (reason === "license") d.license.validUntil = now.toISOString();
      if (reason === "release") d.releaseEnabled = false;
      if (reason === "provider") d.providerCertified = false;
      expect((await collectAndPersistV2(members, d))["dealer-a"].reason).toBe("v2_not_authorized");
      expect(d.reserveShared).not.toHaveBeenCalled(); expect(d.transport.get).not.toHaveBeenCalled(); expect(d.persist).not.toHaveBeenCalled();
    }
  });
  it("does not persist data from an incomplete response or refused budget", async () => {
    const d = fixture();
    d.transport.get = vi.fn(async () => ({ status: 200, body: { listings: [], num_found: 3 } }));
    expect((await collectAndPersistV2(members, d))["dealer-a"].persisted).toBe(false);
    expect(d.persist).not.toHaveBeenCalled();
    const e = fixture(); e.reserveShared = vi.fn(async () => false);
    expect((await collectAndPersistV2(members, e))["dealer-a"].reason).toBe("budget_refused");
    expect(e.transport.get).not.toHaveBeenCalled(); expect(e.persist).not.toHaveBeenCalled();
  });
});
