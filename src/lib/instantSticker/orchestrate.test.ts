import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { parseEntry, runInstantSticker, stickerPdf, type EntrySource } from "./orchestrate";
import type { AccessDenial, InstantVinPort, InventoryPort, ScanIdentity } from "./contract";
import { createReuseStore, REUSE_KEY_PREFIX, type ReuseStore } from "./sessionReuse";
import { fixtureBackend, NO_BUILD_VIN, PARTIAL_VIN, READY_VIN, SCENARIO_VINS, type FixtureBackendOptions } from "./fixtures/backend";

const ME: ScanIdentity = { userId: "u1", tenantId: "00000000-0000-4000-8000-000000000001" };
const READY_SVG = readFileSync("data/instant-vin/v1/sticker-preview-ready.svg", "utf8");

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() { return this.map.size; }
  clear() { this.map.clear(); }
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  removeItem(k: string) { this.map.delete(k); }
  setItem(k: string, v: string) { this.map.set(k, String(v)); }
}

const setup = (opts: FixtureBackendOptions & { storage?: Storage | null; store?: ReuseStore; clock?: () => number } = {}) => {
  const backend = fixtureBackend(opts);
  const storage = opts.storage === undefined ? new MemoryStorage() : opts.storage;
  const reuse = opts.store ?? createReuseStore({ storage, now: opts.clock });
  const scan = (raw: string, over: {
    source?: EntrySource; denial?: AccessDenial | null; identity?: ScanIdentity | null; signal?: AbortSignal;
    inventory?: InventoryPort; instantVin?: InstantVinPort; liveLookups?: boolean; reuse?: ReuseStore;
  } = {}) => runInstantSticker({
    raw,
    source: over.source ?? "typed",
    access: { denial: over.denial ?? null },
    identity: over.identity === undefined ? ME : over.identity,
    inventory: over.inventory ?? backend.inventory,
    instantVin: over.instantVin ?? backend.instantVin,
    reuse: over.reuse ?? reuse,
    signal: over.signal ?? new AbortController().signal,
    liveLookups: over.liveLookups,
    clock: opts.clock,
  });
  return { ...backend, storage, reuse, scan };
};

afterEach(() => vi.restoreAllMocks());

describe("parseEntry", () => {
  it("reads a VIN, a stock number and a bad entry apart", () => {
    expect(parseEntry(READY_VIN, "typed")).toEqual({ kind: "vin", vin: READY_VIN });
    expect(parseEntry("n90101", "typed")).toEqual({ kind: "stock", stock: "N90101" });
    expect(parseEntry("5N1DL1FS7TC00001", "typed").kind).toBe("invalid");
    expect(parseEntry("", "typed").kind).toBe("invalid");
  });

  it("refuses a North American VIN whose check digit fails, as instant-vin would", () => {
    const parsed = parseEntry("5N1DL1FS5TC000017", "typed");
    expect(parsed.kind).toBe("invalid");
    expect(parsed.kind === "invalid" && parsed.message).toMatch(/check digit/);
    expect(parseEntry(NO_BUILD_VIN, "typed")).toEqual({ kind: "vin", vin: NO_BUILD_VIN });
  });

  it("never treats a short barcode read as a stock number, and never folds I, O or Q on its own", () => {
    expect(parseEntry("N90101", "barcode").kind).toBe("invalid");
    // The OCR confirm step hands over the VIN the person picked, already read as 1 and 0.
    expect(parseEntry(READY_VIN, "ocr")).toEqual({ kind: "vin", vin: READY_VIN });
    expect(parseEntry("5N1DLIFS7TCOOOO17", "ocr").kind).toBe("invalid");
    expect(parseEntry("5N1DLIFS7TCOOOO17", "barcode").kind).toBe("invalid");
  });
});

describe("runInstantSticker gate", () => {
  it("asks instant-vin once, for data, on a valid VIN inventory confirms is not in stock", async () => {
    const t = setup();
    const { outcome, trace } = await t.scan(READY_VIN);
    expect(outcome.kind).toBe("result");
    expect(t.calls).toMatchObject({ inventory: 1, lookup: 1, render: 0 });
    expect(t.calls.bodies).toEqual([{ vin: READY_VIN, tenant_id: ME.tenantId, want: "data" }]);
    expect(trace).toMatchObject({ inventoryCalls: 1, lookupCalls: 1, renderCalls: 0 });
  });

  it.each([["an invalid VIN", "5N1DL1FS7TC00001"], ["a failed check digit", "5N1DL1FS5TC000017"]])("makes no call of any kind for %s", async (_n, raw) => {
    const t = setup();
    expect((await t.scan(raw)).outcome.kind).toBe("invalid_vin");
    expect(t.calls).toMatchObject({ inventory: 0, lookup: 0, render: 0 });
  });

  it.each<AccessDenial>(["feature_off", "rooftop_not_permitted", "no_entitlement", "no_capability"])("makes no call when access is %s", async (denial) => {
    const t = setup();
    expect((await t.scan(READY_VIN, { denial })).outcome).toEqual({ kind: "unauthorized", denial });
    expect(t.calls).toMatchObject({ inventory: 0, lookup: 0 });
  });

  it("makes no call for a person with no dealership", async () => {
    const t = setup();
    expect((await t.scan(READY_VIN, { identity: null })).outcome).toEqual({ kind: "unauthorized", denial: "no_tenant" });
    expect(t.calls).toMatchObject({ inventory: 0, lookup: 0 });
  });

  it("hands an in-stock VIN to the existing sticker path without asking instant-vin", async () => {
    const t = setup();
    const { outcome } = await t.scan(SCENARIO_VINS.inStock);
    expect(outcome).toMatchObject({ kind: "in_stock", vehicle: { vin: SCENARIO_VINS.inStock } });
    expect(t.calls.lookup).toBe(0);
  });

  it("does not ask instant-vin for a stock number, found or not", async () => {
    const t = setup();
    expect((await t.scan("N90101")).outcome.kind).toBe("in_stock");
    expect((await t.scan("N90999")).outcome).toEqual({ kind: "stock_miss", stock: "N90999", lookupConnected: true });
    expect(t.calls.lookup).toBe(0);
  });

  it("does not ask instant-vin when inventory is ambiguous, fails, throws or refuses", async () => {
    const t = setup();
    expect((await t.scan(SCENARIO_VINS.ambiguousStock)).outcome).toEqual({ kind: "ambiguous_match", count: 2 });
    expect((await t.scan(SCENARIO_VINS.inventoryDown)).outcome).toEqual({ kind: "lookup_failed", where: "inventory" });
    const thrown: InventoryPort = { origin: "live", byVin: async () => { throw new Error("network"); } };
    expect((await t.scan(READY_VIN, { inventory: thrown })).outcome).toEqual({ kind: "lookup_failed", where: "inventory" });
    const refused: InventoryPort = { origin: "live", byVin: async () => ({ status: "unauthorized" }) };
    expect((await t.scan(READY_VIN, { inventory: refused })).outcome).toEqual({ kind: "unauthorized", denial: "inventory" });
    expect(t.calls.lookup).toBe(0);
  });

  it("keeps a confirmed miss on this side when live lookups are off", async () => {
    const t = setup();
    expect((await t.scan(READY_VIN, { liveLookups: false })).outcome).toMatchObject({ kind: "service_error", why: "live_off" });
    expect(t.calls.lookup).toBe(0);
  });
});

describe("runInstantSticker answers", () => {
  it("shows the server's own preview_svg, byte for byte, with its data revision", async () => {
    const t = setup();
    const { outcome } = await t.scan(READY_VIN);
    if (outcome.kind !== "result") throw new Error(outcome.kind);
    expect(outcome.via).toBe("lookup");
    expect(outcome.answer.previewSvg).toBe(READY_SVG);
    expect(outcome.answer.result.state).toBe("complete");
    expect(outcome.answer.reusable).toBe(true);
    expect(outcome.answer.dataRevision).toEqual({ decode: expect.stringMatching(/^neovin:[0-9a-f]{12}$/), epa: "live:fueleconomy.gov", nhtsa: "live:api.nhtsa.gov", templates: expect.stringMatching(/^\d+\.\d+\.\d+\+[0-9a-f]{12}$/) });
  });

  it("reads a partial answer and a decode with no drawing", async () => {
    const t = setup();
    const partial = (await t.scan(PARTIAL_VIN)).outcome;
    expect(partial).toMatchObject({ kind: "result", answer: { result: { state: "partial", epa: { status: "ambiguous" } } } });
    expect(partial.kind === "result" && partial.answer.previewSvg).toContain(PARTIAL_VIN);
    const bare = (await t.scan(NO_BUILD_VIN)).outcome;
    expect(bare).toMatchObject({ kind: "result", answer: { result: { state: "unavailable" }, previewSvg: null } });
  });

  it.each([
    ["disabled", SCENARIO_VINS.disabled, { kind: "refused", refusal: "disabled" }],
    ["budget", SCENARIO_VINS.budget, { kind: "refused", refusal: "budget" }],
    ["in flight", SCENARIO_VINS.inFlight, { kind: "refused", refusal: "in_flight", retryAfterSeconds: 90 }],
    ["emergency stop", SCENARIO_VINS.emergencyStop, { kind: "refused", refusal: "emergency_stop" }],
    ["unsupported", SCENARIO_VINS.unsupported, { kind: "refused", refusal: "unsupported" }],
    ["timeout", SCENARIO_VINS.timeout, { kind: "refused", refusal: "provider_unavailable", reason: "provider_timeout" }],
    ["rate limit", SCENARIO_VINS.rateLimited, { kind: "refused", refusal: "provider_unavailable", reason: "provider_rate_limited" }],
    ["server inventory match", SCENARIO_VINS.serverMatch, { kind: "server_match" }],
    ["server ambiguous", SCENARIO_VINS.serverAmbiguous, { kind: "ambiguous_match", count: null }],
    ["server inventory failure", SCENARIO_VINS.serverInventoryDown, { kind: "lookup_failed", where: "server" }],
    ["unauthorized", SCENARIO_VINS.unauthorized, { kind: "unauthorized", denial: "server" }],
    ["not deployed", SCENARIO_VINS.notDeployed, { kind: "service_error", why: "not_deployed" }],
    ["contract mismatch", SCENARIO_VINS.contractMismatch, { kind: "service_error", why: "contract_mismatch" }],
    ["network failure", SCENARIO_VINS.network, { kind: "service_error", why: "network" }],
  ] as const)("reports %s as its own state", async (_name, vin, expected) => {
    const t = setup();
    expect((await t.scan(vin)).outcome).toMatchObject(expected);
    expect(t.calls.lookup).toBe(1);
  });

  it("gives a duplicate pull refusal its retry time", async () => {
    const t = setup({ clock: () => Date.parse("2026-12-22T15:00:00Z") });
    const { outcome } = await t.scan(SCENARIO_VINS.duplicate);
    expect(outcome).toMatchObject({ kind: "refused", refusal: "duplicate_recent_pull", retryAfterSeconds: 2580, retryAt: Date.parse("2026-12-22T15:43:00Z") });
  });

  it("ends as cancelled when the lookup is aborted, with nothing kept", async () => {
    const t = setup();
    const controller = new AbortController();
    const pending = t.scan(SCENARIO_VINS.slow, { signal: controller.signal });
    await vi.waitFor(() => expect(t.calls.lookup).toBe(1));
    controller.abort();
    expect((await pending).outcome).toEqual({ kind: "cancelled" });
    expect(t.reuse.get({ ...ME, vin: SCENARIO_VINS.slow })).toBeNull();
  });
});

describe("session reuse", () => {
  it("shows a rescan of the same VIN from the session without a new lookup", async () => {
    const t = setup();
    await t.scan(READY_VIN);
    const again = await t.scan(READY_VIN);
    expect(again.outcome).toMatchObject({ kind: "result", via: "session", answer: { previewSvg: READY_SVG } });
    expect(t.calls).toMatchObject({ inventory: 2, lookup: 1, render: 0 });
  });

  it("survives a reload of the page through sessionStorage, and never touches localStorage", async () => {
    const local = vi.spyOn(window.localStorage, "setItem");
    const storage = new MemoryStorage();
    const t = setup({ storage });
    await t.scan(READY_VIN);
    expect(local).not.toHaveBeenCalled();
    const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
    expect(keys).toEqual([`${REUSE_KEY_PREFIX}${ME.userId}:${ME.tenantId}:${READY_VIN}`]);
    const reloaded = createReuseStore({ storage });
    const again = await t.scan(READY_VIN, { reuse: reloaded });
    expect(again.outcome).toMatchObject({ kind: "result", via: "session" });
    expect(t.calls.lookup).toBe(1);
  });

  it("redraws through render mode when the stored copy has no drawing, and buys nothing", async () => {
    const storage = new MemoryStorage();
    const t = setup({ storage, store: createReuseStore({ storage, maxSvgChars: 100 }) });
    await t.scan(READY_VIN);
    const reloaded = createReuseStore({ storage, maxSvgChars: 100 });
    const again = await t.scan(READY_VIN, { reuse: reloaded });
    expect(again.outcome).toMatchObject({ kind: "result", via: "render", answer: { previewSvg: READY_SVG } });
    expect(t.calls).toMatchObject({ lookup: 1, render: 1 });
    expect(t.calls.bodies[1]).toMatchObject({ mode: "render", vin: READY_VIN, tenant_id: ME.tenantId, want: "preview" });
  });

  it("looks up again after the token's expiry", async () => {
    let now = Date.parse("2026-12-22T15:00:00Z");
    const t = setup({ clock: () => now });
    await t.scan(READY_VIN);
    now += 1801 * 1000;
    const again = await t.scan(READY_VIN);
    expect(again.outcome).toMatchObject({ kind: "result", via: "lookup" });
    expect(t.calls.lookup).toBe(2);
  });

  it("keeps a token-less answer in memory only", async () => {
    const storage = new MemoryStorage();
    const t = setup({ storage, reuse: false });
    const first = await t.scan(READY_VIN);
    expect(first.outcome).toMatchObject({ kind: "result", answer: { reusable: false } });
    expect(storage.length).toBe(0);
    expect((await t.scan(READY_VIN)).outcome).toMatchObject({ kind: "result", via: "session" });
    const reloaded = createReuseStore({ storage });
    expect((await t.scan(READY_VIN, { reuse: reloaded })).outcome).toMatchObject({ kind: "result", via: "lookup" });
  });

  it("never shows one rooftop's or one person's copy to another", async () => {
    const t = setup();
    await t.scan(READY_VIN);
    await t.scan(READY_VIN, { identity: { ...ME, tenantId: "00000000-0000-4000-8000-000000000002" } });
    await t.scan(READY_VIN, { identity: { ...ME, userId: "u2" } });
    expect(t.calls.lookup).toBe(3);
  });
});

describe("stickerPdf", () => {
  const pdf = (t: ReturnType<typeof setup>, vin = READY_VIN) =>
    stickerPdf({ identity: ME, vin, instantVin: t.instantVin, reuse: t.reuse, signal: new AbortController().signal });
  const isPdf = (bytes: Uint8Array) => String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-";

  it("asks render mode for the PDF when a token is held, and buys nothing", async () => {
    const t = setup();
    await t.scan(READY_VIN);
    const got = await pdf(t);
    expect(got.ok && got.via).toBe("render");
    expect(got.ok && isPdf(got.bytes)).toBe(true);
    expect(t.calls).toMatchObject({ lookup: 1, render: 1 });
    expect(t.calls.bodies[1]).toMatchObject({ mode: "render", want: "pdf" });
  });

  it("asks a lookup for the PDF only when no token is held", async () => {
    const t = setup({ reuse: false });
    await t.scan(READY_VIN);
    const got = await pdf(t);
    expect(got.ok && got.via).toBe("lookup");
    expect(t.calls.bodies[1]).toEqual({ vin: READY_VIN, tenant_id: ME.tenantId, want: "pdf" });
    expect(t.calls.render).toBe(0);
  });

  it("forgets a token the server refuses and falls back to a lookup", async () => {
    const t = setup();
    await t.scan(READY_VIN);
    const key = { ...ME, vin: READY_VIN };
    t.reuse.put({ ...t.reuse.get(key)!, token: "tampered.unsigned-fixture" });
    const got = await pdf(t);
    expect(got.ok && got.via).toBe("lookup");
    expect(t.calls.bodies.slice(1).map((b) => b.mode ?? "lookup")).toEqual(["render", "lookup"]);
    expect(t.reuse.get(key)?.token).not.toBe("tampered.unsigned-fixture");
  });

  it("drops an expired session copy and looks up again", async () => {
    let now = Date.parse("2026-12-22T15:00:00Z");
    const t = setup({ clock: () => now, ttlSeconds: 60 });
    await t.scan(READY_VIN);
    now += 61 * 1000;
    const got = await stickerPdf({ identity: ME, vin: READY_VIN, instantVin: t.instantVin, reuse: t.reuse, signal: new AbortController().signal, clock: () => now });
    expect(got.ok && got.via).toBe("lookup");
    expect(t.calls.render).toBe(0);
  });

  it("returns a duplicate refusal as it came", async () => {
    const t = setup();
    const refusing: InstantVinPort = {
      origin: "fixture",
      call: async () => ({ status: 200, data: { contract: "instant-vin/1", state: "disabled", reason: "budget_refused", detail: "pull_duplicate_recent_pull", retry_after_seconds: 600 } }),
    };
    const got = await stickerPdf({ identity: ME, vin: READY_VIN, instantVin: refusing, reuse: t.reuse, signal: new AbortController().signal });
    expect(got).toMatchObject({ ok: false, outcome: { kind: "refused", refusal: "duplicate_recent_pull", retryAfterSeconds: 600 } });
  });
});
