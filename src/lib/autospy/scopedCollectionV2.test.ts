import { describe, expect, it, vi } from "vitest";
import { readScopedCollectionConfig, runScopedCollectionV2, type ScopedConfig } from "./scopedCollectionV2";
import type { PersistenceRpc } from "./collectionPersistenceV2";

const now = new Date("2026-12-11T12:00:00Z");
const env: Record<string, string> = {
  AUTOSPY_RELEASE_ENABLED: "true", AUTOSPY_V2_COLLECTION_ENABLED: "true",
  AUTOSPY_V2_PROVIDER_CERTIFIED: "true", AUTOSPY_V2_PAID_CALLS_ENABLED: "true",
  AUTOSPY_V2_PILOT_WATCHLIST_ID: "10000000-0000-4000-8000-000000000001",
  AUTOSPY_V2_CERTIFIED_CONTRACT_REF: "fixture", AUTOSPY_V2_INVENTORY_PAGE_MICROUSD: "1000000",
  AUTOSPY_V2_MAX_DEALER_IDS: "10", AUTOSPY_V2_PAGE_SIZE: "2", AUTOSPY_V2_MAX_PAGES: "2",
};
const config: ScopedConfig = readScopedCollectionConfig(k => env[k])!;
const member = { rooftopId: "dealer-a", providerDealerId: "pa", state: "active" };
const row = { mc_rooftop_id: "pa", vin: "5N1AL0MM0FC123456", id: "listing-a", inventory_type: "new",
  price: 50000, msrp: 55000, last_seen_at: "2026-12-11T10:00:00Z",
  build: { year: 2027, make: "INFINITI", model: "QX60", trim: "LUXE" } };
function fixture() {
  const order: string[] = [];
  const responses: Record<string, unknown> = {
    autospy_v2_claim_collection: { runDay: "2026-12-11", selected: 1, members: [member] },
    autospy_v2_reserve_inventory_page: true,
    autospy_v2_previous_observations: [],
    autospy_v2_persist_scoped_run: { observations_inserted: 1, events_inserted: 0 },
  };
  let id = 0;
  const rpc = vi.fn(async (name: string, _args: Record<string, unknown>) => {
    order.push(name); return { data: responses[name], error: null };
  });
  const transport = { get: vi.fn(async (_path: string, _params: Record<string, string>) => {
    order.push("provider"); return { status: 200, body: { listings: [row], num_found: 1 } };
  }) };
  return { order, responses, deps: { rpc: rpc satisfies PersistenceRpc, transport, now,
    newId: () => "12345678-1234-4234-8234-" + String(++id).padStart(12, "0"),
    license: { contractRef: "fixture", sharedStorageAllowed: true, validUntil: "2026-12-12T12:00:00Z", retentionSeconds: 86400 },
  }};
}
describe("scoped V2 pilot execution", () => {
  it("requires all independent authorizations and refuses coexistence with the legacy collector", () => {
    expect(config.watchlistId).toBe(env.AUTOSPY_V2_PILOT_WATCHLIST_ID);
    for (const key of Object.keys(env)) expect(readScopedCollectionConfig(k => k === key ? undefined : env[k])).toBeNull();
    expect(readScopedCollectionConfig(k => k === "AUTOSPY_COLLECTION_ENABLED" ? "true" : env[k])).toBeNull();
    expect(readScopedCollectionConfig(k => k === "AUTOSPY_V2_MAX_DEALER_IDS" ? "11" : env[k])).toBeNull();
    expect(readScopedCollectionConfig(k => k === "AUTOSPY_V2_INVENTORY_PAGE_MICROUSD" ? "0" : env[k])).toBeNull();
  });
  it("claims before reserving and only exposes evidence after scoped persistence", async () => {
    const f = fixture(), result = await runScopedCollectionV2(config, f.deps);
    expect(f.order).toEqual(["autospy_v2_claim_collection", "autospy_v2_reserve_inventory_page", "provider", "autospy_v2_previous_observations", "autospy_v2_persist_scoped_run"]);
    expect(result).toMatchObject({ selected: 1, claimed: 1, summaries: { "dealer-a": { persisted: true, rows: 1, events: 0 } }, expenseEvidence: "reserved_not_reconciled" });
    expect(f.deps.rpc).toHaveBeenCalledWith("autospy_v2_reserve_inventory_page", expect.objectContaining({
      p_watchlist: config.watchlistId, p_contract: "fixture", p_total: 1000000, p_provider_ids: ["pa"],
    }));
    expect(f.deps.rpc).toHaveBeenCalledWith("autospy_v2_persist_scoped_run", expect.objectContaining({
      p_watchlist: config.watchlistId, p_dealer: "dealer-a", p_run_key: "v2:dealer-a:2026-12-11",
      p_observations: [expect.objectContaining({ msrp_cents: 5500000, dealer_id: "dealer-a" })],
    }));
  });
  it("skips duplicate daily claims without paying or reading provider history", async () => {
    const f = fixture(); f.responses.autospy_v2_claim_collection = { runDay: "2026-12-11", selected: 1, members: [] };
    expect((await runScopedCollectionV2(config, f.deps)).claimed).toBe(0);
    expect(f.order).toEqual(["autospy_v2_claim_collection"]);
    expect(f.deps.transport.get).not.toHaveBeenCalled();
  });
  it("fails closed for expired or mismatched contracts and malformed claim responses", async () => {
    const f = fixture(); f.deps.license.contractRef = "wrong";
    await expect(runScopedCollectionV2(config, f.deps)).rejects.toThrow("license_unavailable");
    expect(f.deps.rpc).not.toHaveBeenCalled();
    const g = fixture(); g.responses.autospy_v2_claim_collection = { runDay: "2026-12-12", selected: 1, members: [member] };
    await expect(runScopedCollectionV2(config, g.deps)).rejects.toThrow("claim_unavailable");
    expect(g.deps.transport.get).not.toHaveBeenCalled();
  });
  it("does not call provider when the scoped reservation is denied", async () => {
    const f = fixture(); f.responses.autospy_v2_reserve_inventory_page = false;
    const result = await runScopedCollectionV2(config, f.deps);
    expect(result.summaries["dealer-a"]).toMatchObject({ reason: "budget_refused", persisted: false });
    expect(f.deps.transport.get).not.toHaveBeenCalled();
    expect(f.order).toEqual(["autospy_v2_claim_collection", "autospy_v2_reserve_inventory_page"]);
  });
  it("does not persist foreign previous evidence or count rejected writes as stored", async () => {
    const f = fixture(); f.responses.autospy_v2_previous_observations = [{ competitorRooftopId: "foreign", provider: "marketcheck", listingInstanceId: "l" }];
    expect((await runScopedCollectionV2(config, f.deps)).summaries["dealer-a"]).toMatchObject({ reason: "previous_observation_unavailable", persisted: false });
    expect(f.order).not.toContain("autospy_v2_persist_scoped_run");
    const g = fixture(); g.responses.autospy_v2_persist_scoped_run = { observations_inserted: 2, events_inserted: 0 };
    expect((await runScopedCollectionV2(config, g.deps)).summaries["dealer-a"]).toMatchObject({ reason: "transactional_persistence_failed", persisted: false, rows: 0 });
  });
});
