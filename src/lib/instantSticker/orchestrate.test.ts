import { describe, expect, it, vi } from "vitest";
import { parseEntry, runInstantSticker } from "./orchestrate";
import type { AccessDenial, InventoryPort, VinIntelligencePort } from "./contract";
import { FIXTURE_STOCK, FIXTURE_VINS, fixtureInventory, fixtureIntelligence } from "./fixtures/v1";

const spied = () => {
  const inventory = fixtureInventory();
  const intelligence = fixtureIntelligence();
  const byVin = vi.spyOn(inventory, "byVin");
  const lookup = vi.spyOn(intelligence, "lookup");
  return { inventory, intelligence, byVin, lookup };
};

const run = (raw: string, over: { denial?: AccessDenial | null; signal?: AbortSignal; inventory?: InventoryPort; intelligence?: VinIntelligencePort } = {}) => {
  const ports = spied();
  const promise = runInstantSticker({
    raw,
    source: "typed",
    access: { denial: over.denial ?? null },
    inventory: over.inventory ?? ports.inventory,
    intelligence: over.intelligence ?? ports.intelligence,
    signal: over.signal ?? new AbortController().signal,
  });
  return { promise, ...ports };
};

describe("parseEntry", () => {
  it("reads a VIN, a stock number and a bad entry apart", () => {
    expect(parseEntry(FIXTURE_VINS.gasoline, "typed")).toEqual({ kind: "vin", vin: FIXTURE_VINS.gasoline });
    expect(parseEntry("n90101", "typed")).toEqual({ kind: "stock", stock: "N90101" });
    expect(parseEntry("5N1DL1HT0TC90000", "typed").kind).toBe("invalid");
    expect(parseEntry("", "typed").kind).toBe("invalid");
  });

  it("never treats a short barcode read as a stock number", () => {
    expect(parseEntry("N90101", "barcode").kind).toBe("invalid");
  });
});

describe("runInstantSticker provider gate", () => {
  it("calls the VIN service once on a valid VIN that inventory confirms is not in stock", async () => {
    const r = run(FIXTURE_VINS.gasoline);
    const { outcome, trace } = await r.promise;
    expect(outcome.kind).toBe("report");
    expect(r.byVin).toHaveBeenCalledTimes(1);
    expect(r.lookup).toHaveBeenCalledTimes(1);
    expect(trace).toMatchObject({ inventoryCalls: 1, providerCalls: 1 });
  });

  it("makes no call of any kind for an invalid VIN", async () => {
    const r = run("5N1DL1HT0TC90000");
    const { outcome, trace } = await r.promise;
    expect(outcome.kind).toBe("invalid_vin");
    expect(r.byVin).not.toHaveBeenCalled();
    expect(r.lookup).not.toHaveBeenCalled();
    expect(trace.providerCalls).toBe(0);
  });

  it.each<[string, AccessDenial]>([
    ["the feature is off", "feature_off"],
    ["the rooftop is not permitted", "rooftop_not_permitted"],
    ["there is no AutoLabels entitlement", "no_entitlement"],
    ["the role lacks the capability", "no_capability"],
  ])("makes no call when %s", async (_name, denial) => {
    const r = run(FIXTURE_VINS.gasoline, { denial });
    const { outcome } = await r.promise;
    expect(outcome).toEqual({ kind: "unauthorized", denial });
    expect(r.byVin).not.toHaveBeenCalled();
    expect(r.lookup).not.toHaveBeenCalled();
  });

  it("hands an in-stock VIN to the existing workspace without a provider call", async () => {
    const r = run(FIXTURE_VINS.inStock);
    const { outcome } = await r.promise;
    expect(outcome.kind).toBe("in_stock");
    expect(r.lookup).not.toHaveBeenCalled();
  });

  it("does not call the provider for a stock number, found or not", async () => {
    const hit = run(FIXTURE_STOCK.known);
    expect((await hit.promise).outcome.kind).toBe("in_stock");
    expect(hit.lookup).not.toHaveBeenCalled();

    const miss = run(FIXTURE_STOCK.unknown);
    expect((await miss.promise).outcome).toEqual({ kind: "stock_miss", stock: FIXTURE_STOCK.unknown, lookupConnected: true });
    expect(miss.lookup).not.toHaveBeenCalled();
  });

  it("reports a stock number as not looked up when stock lookup is not connected", async () => {
    const inventory: InventoryPort = { origin: "live", byVin: async () => ({ status: "miss" }) };
    const r = run(FIXTURE_STOCK.known, { inventory });
    expect((await r.promise).outcome).toEqual({ kind: "stock_miss", stock: FIXTURE_STOCK.known, lookupConnected: false });
    expect(r.lookup).not.toHaveBeenCalled();
  });

  it("does not call the provider when inventory matches more than one vehicle", async () => {
    const r = run(FIXTURE_VINS.ambiguousStock);
    expect((await r.promise).outcome).toEqual({ kind: "ambiguous_match", count: 2 });
    expect(r.lookup).not.toHaveBeenCalled();
  });

  it("does not call the provider when the inventory lookup fails or throws", async () => {
    const failed = run(FIXTURE_VINS.inventoryDown);
    expect((await failed.promise).outcome.kind).toBe("lookup_failed");
    expect(failed.lookup).not.toHaveBeenCalled();

    const inventory: InventoryPort = { origin: "live", byVin: async () => { throw new Error("network"); } };
    const thrown = run(FIXTURE_VINS.gasoline, { inventory });
    expect((await thrown.promise).outcome.kind).toBe("lookup_failed");
    expect(thrown.lookup).not.toHaveBeenCalled();
  });

  it("does not call the provider when inventory refuses the caller", async () => {
    const inventory: InventoryPort = { origin: "live", byVin: async () => ({ status: "unauthorized" }) };
    const r = run(FIXTURE_VINS.gasoline, { inventory });
    expect((await r.promise).outcome).toEqual({ kind: "unauthorized", denial: "inventory" });
    expect(r.lookup).not.toHaveBeenCalled();
  });
});

describe("runInstantSticker provider results", () => {
  it("reports a provider failure as retryable, and does not retry on its own", async () => {
    const r = run(FIXTURE_VINS.providerDown);
    expect((await r.promise).outcome).toEqual({ kind: "provider_failed", vin: FIXTURE_VINS.providerDown, retryable: true, reason: "error" });
    expect(r.lookup).toHaveBeenCalledTimes(1);
  });

  it("treats a provider that throws as a failure", async () => {
    const intelligence: VinIntelligencePort = { origin: "live", lookup: async () => { throw new Error("timeout"); } };
    const r = run(FIXTURE_VINS.gasoline, { intelligence });
    expect((await r.promise).outcome.kind).toBe("provider_failed");
  });

  it("refuses to choose when more than one build matches", async () => {
    const r = run(FIXTURE_VINS.ambiguousVariant);
    const { outcome } = await r.promise;
    expect(outcome.kind).toBe("ambiguous_variant");
    expect(outcome.kind === "ambiguous_variant" && outcome.candidates).toHaveLength(2);
  });

  it("reports an unknown VIN, a spent budget and an unconnected service distinctly", async () => {
    expect((await run(FIXTURE_VINS.unknown).promise).outcome.kind).toBe("not_found");
    const budget: VinIntelligencePort = { origin: "live", lookup: async () => ({ status: "budget_exhausted" }) };
    expect((await run(FIXTURE_VINS.gasoline, { intelligence: budget }).promise).outcome).toMatchObject({ kind: "provider_failed", reason: "budget", retryable: false });
    const off: VinIntelligencePort = { origin: "live", lookup: async () => ({ status: "unavailable" }) };
    expect((await run(FIXTURE_VINS.gasoline, { intelligence: off }).promise).outcome).toMatchObject({ kind: "provider_failed", reason: "unavailable" });
  });

  it("ends as cancelled when the lookup is aborted, with no result shown", async () => {
    const controller = new AbortController();
    const r = run(FIXTURE_VINS.slow, { signal: controller.signal });
    await vi.waitFor(() => expect(r.lookup).toHaveBeenCalledTimes(1));
    controller.abort();
    expect((await r.promise).outcome).toEqual({ kind: "cancelled" });
  });

  it("makes no call when already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const r = run(FIXTURE_VINS.gasoline, { signal: controller.signal });
    expect((await r.promise).outcome).toEqual({ kind: "cancelled" });
    expect(r.byVin).not.toHaveBeenCalled();
    expect(r.lookup).not.toHaveBeenCalled();
  });
});
