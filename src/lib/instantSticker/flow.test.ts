import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createPageRegistry, InstantStickerFlow, LOOKUP_TIMEOUT_MS, scanLookup, type FlowDeps, type FlowView, type PageRegistry } from "./flow";
import { describeRefusal } from "./notices";
import type { InstantVinPort, InventoryPort, ScanIdentity } from "./contract";
import { createReuseStore, DECODED_KEY_PREFIX, REUSE_KEY_PREFIX, type ReuseStore } from "./sessionReuse";
import {
  DEFERRED_VIN, FIXTURE_STORES, fixtureBackend, LEDGER_VIN, NO_BUILD_VIN, PARTIAL_VIN, READY_VIN, SCENARIO_VINS, type FixtureBackendOptions,
} from "./fixtures/backend";
import { INSTANT_VIN_CONTRACT, resetInstantVinSwitch, type InstantVinRequest } from "@/lib/instantVin";

const [STORE_A, STORE_B] = FIXTURE_STORES;
const ME: ScanIdentity = { userId: "u1", tenantId: "00000000-0000-4000-8000-000000000001", storeId: STORE_A.id };
const OTHER_ROOFTOP: ScanIdentity = { userId: "u1", tenantId: "00000000-0000-4000-8000-000000000002", storeId: "00000000-0000-4000-8000-0000000006b1" };
const READY_SVG = readFileSync("data/instant-vin/v1/sticker-preview-ready.svg", "utf8");
const DEFERRED_SVG = readFileSync("src/lib/instantSticker/fixtures/phase2/sticker-preview-deferred.svg", "utf8");
const ENRICHED_SVG = readFileSync("src/lib/instantSticker/fixtures/phase2/sticker-preview-deferred-enriched.svg", "utf8");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const T0 = Date.parse("2026-12-22T15:00:00Z");

class MemoryStorage implements Storage {
  map = new Map<string, string>();
  keys(prefix: string) { return [...this.map.keys()].filter((k) => k.startsWith(prefix)); }
  get length() { return this.map.size; }
  clear() { this.map.clear(); }
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  removeItem(k: string) { this.map.delete(k); }
  setItem(k: string, v: string) { this.map.set(k, String(v)); }
}

/** A clock and timers the test moves by hand. */
const manualTime = (start = T0) => {
  let now = start;
  const queue: Array<{ at: number; fn: () => void; id: number }> = [];
  let seq = 0;
  return {
    clock: () => now,
    timers: {
      set: (fn: () => void, ms: number) => { const id = ++seq; queue.push({ at: now + ms, fn, id }); return id; },
      clear: (h: unknown) => { const i = queue.findIndex((q) => q.id === h); if (i >= 0) queue.splice(i, 1); },
    },
    advance(ms: number) {
      now += ms;
      for (const q of [...queue].sort((a, b) => a.at - b.at)) {
        if (q.at <= now) { queue.splice(queue.indexOf(q), 1); q.fn(); }
      }
    },
    pending: () => queue.length,
  };
};

interface Setup {
  backend?: FixtureBackendOptions;
  storage?: Storage | null;
  store?: ReuseStore;
  registry?: PageRegistry;
  identity?: ScanIdentity | null;
  deps?: Partial<FlowDeps>;
  time?: ReturnType<typeof manualTime>;
}

const setup = (o: Setup = {}) => {
  const time = o.time ?? manualTime();
  const backend = fixtureBackend({ clock: time.clock, ...o.backend });
  const storage = o.storage === undefined ? new MemoryStorage() : o.storage;
  const store = o.store ?? createReuseStore({ storage, now: time.clock });
  const registry = o.registry ?? createPageRegistry();
  const make = (identity: ScanIdentity | null = o.identity === undefined ? ME : o.identity, over: Partial<FlowDeps> = {}) => new InstantStickerFlow({
    identity, access: { denial: null }, inventory: backend.inventory, instantVin: backend.instantVin, store, liveLookups: true,
    canRepurchase: true, registry, clock: time.clock, timers: time.timers, ...o.deps, ...over,
  });
  const flow = make();
  return { ...backend, time, storage, store, registry, flow, make };
};

const settle = async (flow: InstantStickerFlow, pred: (v: FlowView) => boolean) => {
  await vi.waitFor(() => expect(pred(flow.getState())).toBe(true), { timeout: 2000, interval: 1 });
  return flow.getState();
};
const done = (flow: InstantStickerFlow) => settle(flow, (v) => v.phase === "sticker" || v.phase === "outcome");
const enriched = (flow: InstantStickerFlow) => settle(flow, (v) => v.enrich.status !== "running" && v.steps.enrich !== "waiting" && v.steps.enrich !== "running");
const kinds = (bodies: InstantVinRequest[]) => bodies.map((b) => (b.session ? `session:${b.want}` : `lookup:${b.want}`));

const port = (answer: (body: InstantVinRequest) => { status: number; data: unknown }, bodies: InstantVinRequest[] = []): InstantVinPort => ({
  origin: "fixture",
  call: async (body) => { bodies.push(body); return answer(body); },
});
const refusalBody = (state: string, reason: string, extra: Record<string, unknown> = {}) => ({ contract: INSTANT_VIN_CONTRACT, state, reason, ...extra });

describe("progressive first paint", () => {
  it("shows what the VIN proves the moment it is accepted, before any answer", () => {
    const t = setup({ backend: { delays: { inventory: 50 } } });
    t.flow.submit(READY_VIN, "barcode");
    const v = t.flow.getState();
    expect(v).toMatchObject({ phase: "inventory", vin: READY_VIN, source: "barcode", sticker: null, steps: { inventory: "running", lookup: "waiting" } });
    expect(v.facts).toMatchObject({ modelYear: 2026, manufacturer: "Nissan", wmi: "5N1", checkDigit: "passed", page: { width: 792, height: 612 } });
    expect(v.requestId).toMatch(UUID);
    expect(t.calls.lookup).toBe(0);
  });

  it("then the inventory miss, then the preview, then the enrichment, each stamped", async () => {
    const t = setup({ backend: { delays: { enrich: 30 } } });
    t.flow.submit(DEFERRED_VIN, "typed");
    const first = await settle(t.flow, (v) => v.phase === "sticker");
    expect(first.sticker).toMatchObject({ previewSvg: DEFERRED_SVG, enrichment: { epa: "deferred", nhtsa: "complete" }, revision: 0 });
    expect(first.marks!.inventory).toBeGreaterThanOrEqual(first.marks!.start);
    expect(first.marks!.preview).toBeGreaterThanOrEqual(first.marks!.inventory!);
    const after = await enriched(t.flow);
    expect(after.enrich.status).toBe("done");
    expect(after.sticker).toMatchObject({ previewSvg: ENRICHED_SVG, enrichment: { epa: "complete", nhtsa: "complete" }, revision: 1 });
    expect(after.sticker!.dataRevision?.epa).toBe("live:fueleconomy.gov");
    expect(after.marks!.enriched).toBeGreaterThanOrEqual(after.marks!.preview!);
    expect(after.steps).toEqual({ inventory: "done", lookup: "done", enrich: "done" });
  });
});

describe("one decode per VIN per page", () => {
  it("asks once for the preview with a request id, and nothing else buys", async () => {
    const t = setup();
    t.flow.submit(READY_VIN, "typed");
    const v = await done(t.flow);
    expect(v).toMatchObject({ phase: "sticker", via: "lookup", sticker: { previewSvg: READY_SVG, sessionReuse: "issued" } });
    expect(t.calls.bodies).toEqual([{ vin: READY_VIN, tenant_id: ME.tenantId, want: "preview", request_id: v.requestId, store_id: STORE_A.id }]);
    expect(t.calls.decodes).toBe(1);
  });

  it("follows deferred enrichment with want=enrich on the session, and keeps the enriched copy", async () => {
    const t = setup();
    t.flow.submit(DEFERRED_VIN, "typed");
    await enriched(t.flow);
    expect(kinds(t.calls.bodies)).toEqual(["lookup:preview", "session:enrich"]);
    const firstToken = (t.calls.bodies[1] as { session: string }).session;
    expect(t.flow.getState().sticker!.token).not.toBe(firstToken);
    t.flow.submit(DEFERRED_VIN, "typed");
    const again = await done(t.flow);
    expect(again).toMatchObject({ via: "held", sticker: { previewSvg: ENRICHED_SVG, enrichment: { epa: "complete" } } });
    expect(t.calls.render).toBe(1);
    expect(t.calls.decodes).toBe(1);
  });

  it("makes the PDF from the session once, shared by download, print and share", async () => {
    const t = setup();
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    const [a, b] = await Promise.all([t.flow.pdf(), t.flow.pdf()]);
    const c = await t.flow.pdf();
    expect(a.ok && String.fromCharCode(...a.bytes.subarray(0, 5))).toBe("%PDF-");
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(kinds(t.calls.bodies)).toEqual(["lookup:preview", "session:pdf"]);
    expect(t.calls.bodies[1]).toEqual({ vin: READY_VIN, tenant_id: ME.tenantId, session: t.flow.getState().sticker!.token, want: "pdf", store_id: STORE_A.id });
    expect(t.flow.getState().pdf.status).toBe("ready");
    expect(t.calls.decodes).toBe(1);
  });

  it("draws a new PDF after enrichment changed the drawing, from the new session", async () => {
    const t = setup();
    t.flow.submit(DEFERRED_VIN, "typed");
    await enriched(t.flow);
    const got = await t.flow.pdf();
    expect(got.ok).toBe(true);
    expect(kinds(t.calls.bodies)).toEqual(["lookup:preview", "session:enrich", "session:pdf"]);
    expect((t.calls.bodies[2] as { session: string }).session).toBe(t.flow.getState().sticker!.token);
  });

  it("shows a rescan from the held copy, checks inventory all the same, and sends no request to instant-vin", async () => {
    const t = setup();
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    t.flow.submit(READY_VIN, "barcode");
    const v = await settle(t.flow, (x) => x.phase === "sticker" && x.steps.inventory === "done");
    expect(v).toMatchObject({ via: "held", steps: { inventory: "done", lookup: "skipped" }, sticker: { previewSvg: READY_SVG } });
    expect(t.calls).toMatchObject({ inventory: 2, lookup: 1, render: 0 });
  });

  it("joins a lookup still on its way instead of sending a second one", async () => {
    const t = setup({ backend: { delays: { lookup: 40 } } });
    const twin = t.make();
    t.flow.submit(READY_VIN, "typed");
    await settle(t.flow, (v) => v.phase === "lookup");
    twin.submit(READY_VIN, "barcode");
    const [a, b] = await Promise.all([done(t.flow), done(twin)]);
    expect(a.via).toBe("lookup");
    expect(b.via).toBe("joined");
    expect(t.calls.lookup).toBe(1);
  });

  it("ignores the same VIN entered again while it is still running", async () => {
    const t = setup({ backend: { delays: { lookup: 30 } } });
    t.flow.submit(READY_VIN, "typed");
    const id = t.flow.getState().requestId;
    t.flow.submit(`${READY_VIN}X`, "typed");
    t.flow.submit(READY_VIN, "typed");
    expect(t.flow.getState().requestId).toBe(id);
    await done(t.flow);
    expect(t.calls).toMatchObject({ inventory: 1, lookup: 1 });
  });
});

describe("COR-03: a cancelled or superseded lookup keeps its session", () => {
  it("keeps the answer of a cancelled lookup and opens it on the next scan without buying again", async () => {
    const t = setup({ backend: { delays: { lookup: 40 } } });
    t.flow.submit(READY_VIN, "typed");
    await settle(t.flow, (v) => v.phase === "lookup");
    t.flow.cancel();
    expect(t.flow.getState().outcome).toEqual({ kind: "cancelled", kept: true });
    await vi.waitFor(() => expect(t.calls.decodes).toBe(1));
    await vi.waitFor(() => expect(t.store.get({ ...ME, vin: READY_VIN })?.token).toBeTruthy());
    expect(t.flow.getState().phase).toBe("outcome");
    t.flow.submit(READY_VIN, "typed");
    expect((await done(t.flow)).via).toBe("held");
    expect(t.calls.lookup).toBe(1);
  });

  it("joins the cancelled lookup when the VIN is scanned again before it lands", async () => {
    const t = setup({ backend: { delays: { lookup: 40 } } });
    t.flow.submit(READY_VIN, "typed");
    await settle(t.flow, (v) => v.phase === "lookup");
    t.flow.cancel();
    t.flow.submit(READY_VIN, "typed");
    expect((await done(t.flow)).via).toBe("joined");
    expect(t.calls.lookup).toBe(1);
  });

  it("keeps the answer of a lookup superseded by another VIN", async () => {
    const t = setup({ backend: { delays: { lookup: 30 } } });
    t.flow.submit(READY_VIN, "typed");
    await settle(t.flow, (v) => v.phase === "lookup");
    t.flow.submit(PARTIAL_VIN, "typed");
    const b = await done(t.flow);
    expect(b.vin).toBe(PARTIAL_VIN);
    await vi.waitFor(() => expect(t.calls.decodes).toBe(2));
    t.flow.submit(READY_VIN, "typed");
    expect(await done(t.flow)).toMatchObject({ via: "held", sticker: { previewSvg: READY_SVG } });
    expect(t.calls.lookup).toBe(2);
  });

  it("keeps a lookup's answer after the screen is gone", async () => {
    const t = setup({ backend: { delays: { lookup: 20 } } });
    t.flow.submit(READY_VIN, "typed");
    await settle(t.flow, (v) => v.phase === "lookup");
    t.flow.dispose();
    await vi.waitFor(() => expect(t.store.get({ ...ME, vin: READY_VIN })).not.toBeNull());
    const next = t.make();
    next.submit(READY_VIN, "typed");
    expect((await done(next)).via).toBe("held");
    expect(t.calls.lookup).toBe(1);
  });
});

describe("COR-02: a failure after the decode never buys it again", () => {
  const reloadWithoutDrawing = async () => {
    const storage = new MemoryStorage();
    const time = manualTime();
    const first = setup({ time, storage, store: createReuseStore({ storage, now: time.clock, maxSvgChars: 100 }) });
    first.flow.submit(READY_VIN, "typed");
    await done(first.flow);
    // A reload: a new store over the same sessionStorage (no drawing was stored) and a new page registry.
    return { first, storage, time, reload: (instantVin: InstantVinPort) => {
      const store = createReuseStore({ storage, now: time.clock, maxSvgChars: 100 });
      const registry = createPageRegistry();
      return new InstantStickerFlow({
        identity: ME, access: { denial: null }, inventory: first.inventory, instantVin, store, liveLookups: true, canRepurchase: true,
        registry, clock: time.clock, timers: time.timers,
      });
    } };
  };

  it("redraws a held session without its drawing from the session, and a dropped request stays a session request", async () => {
    const r = await reloadWithoutDrawing();
    const bodies: InstantVinRequest[] = [];
    let fail = true;
    const flaky: InstantVinPort = { origin: "fixture", call: async (body, opts) => { bodies.push(body); if (fail) throw new TypeError("Failed to fetch"); return r.first.instantVin.call(body, opts); } };
    const flow = r.reload(flaky);
    flow.submit(READY_VIN, "typed");
    const v = await done(flow);
    expect(v.outcome).toMatchObject({ kind: "notice", notice: { code: "network", offer: "retry" } });
    fail = false;
    flow.retry();
    expect(await done(flow)).toMatchObject({ via: "session", sticker: { previewSvg: READY_SVG } });
    expect(kinds(bodies)).toEqual(["session:preview", "session:preview"]);
    expect(r.first.calls.decodes).toBe(1);
  });

  it("an ended session asks before any new lookup, and the new lookup is a fresh request", async () => {
    const r = await reloadWithoutDrawing();
    const bodies: InstantVinRequest[] = [];
    const ended = port((body) => (body.session
      ? { status: 200, data: refusalBody("unavailable", "session_expired", { want: body.want }) }
      : { status: 200, data: refusalBody("unavailable", "recently_decoded", { detail: "claim_recently_decoded", repurchase_requires_confirmation: true }) }), bodies);
    const flow = r.reload(ended);
    flow.submit(READY_VIN, "typed");
    expect((await done(flow)).outcome).toMatchObject({ kind: "session_ended", notice: { code: "session_expired", offer: "relookup" } });
    flow.submit(READY_VIN, "typed");
    expect((await done(flow)).outcome).toMatchObject({ kind: "session_ended" });
    expect(kinds(bodies)).toEqual(["session:preview"]);
    flow.relookup();
    const v = await done(flow);
    expect(v.outcome).toMatchObject({ kind: "notice", notice: { code: "recently_decoded", offer: "repurchase" } });
    expect(kinds(bodies)).toEqual(["session:preview", "lookup:preview"]);
    expect(bodies[1]).toMatchObject({ request_id: v.requestId });
    expect(bodies[1]).not.toHaveProperty("confirm_repurchase");
  });

  it("a PDF refused or lost never falls back to a lookup", async () => {
    for (const answer of [
      () => { throw new TypeError("Failed to fetch"); },
      () => ({ status: 200, data: refusalBody("unavailable", "session_invalid", { want: "pdf" }) }),
      () => ({ status: 200, data: refusalBody("unavailable", "compose_failed", { want: "pdf" }) }),
      () => ({ status: 503, data: "Service Unavailable" }),
    ]) {
      const t = setup();
      t.flow.submit(READY_VIN, "typed");
      await done(t.flow);
      const bodies: InstantVinRequest[] = [];
      t.flow.update({ instantVin: { origin: "fixture", call: async (body) => { bodies.push(body); return answer(); } } });
      const got = await t.flow.pdf();
      expect(got.ok).toBe(false);
      expect(kinds(bodies)).toEqual(["session:pdf"]);
      expect(t.calls.lookup).toBe(1);
      expect(t.flow.getState().pdf.status).toBe("failed");
    }
  });

  it("a refused session ends: the drawing stays, the token goes, and a later PDF asks nothing", async () => {
    const t = setup();
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    const bodies: InstantVinRequest[] = [];
    t.flow.update({ instantVin: port(() => ({ status: 200, data: refusalBody("unavailable", "session_expired", { want: "pdf" }) }), bodies) });
    expect(await t.flow.pdf()).toMatchObject({ ok: false, notice: { code: "session_expired", offer: "relookup" } });
    expect(t.flow.getState().sticker).toMatchObject({ token: null, previewSvg: READY_SVG });
    expect(await t.flow.pdf()).toMatchObject({ ok: false, notice: { code: "no_session_pdf" } });
    expect(bodies).toHaveLength(1);
  });

  it("does not present a session this device already timed out", async () => {
    const t = setup();
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    t.time.advance(1801 * 1000);
    expect(await t.flow.pdf()).toMatchObject({ ok: false, notice: { code: "session_expired" } });
    expect(t.calls.render).toBe(0);
  });
});

describe("COR-09: expiry follows the server's lifetime, not the device clock", () => {
  it("keeps the session on a device whose clock is 31 minutes fast", async () => {
    const server = manualTime(T0);
    const device = manualTime(T0 + 31 * 60_000);
    const backend = fixtureBackend({ clock: server.clock });
    const storage = new MemoryStorage();
    const store = createReuseStore({ storage, now: device.clock });
    const flow = new InstantStickerFlow({
      identity: ME, access: { denial: null }, inventory: backend.inventory, instantVin: backend.instantVin, store, liveLookups: true,
      canRepurchase: true, registry: createPageRegistry(), clock: device.clock, timers: device.timers,
    });
    flow.submit(READY_VIN, "typed");
    const v = await done(flow);
    expect(v.sticker!.expiresAt).toBe(device.clock() + 1_800_000);
    expect(storage.keys(REUSE_KEY_PREFIX)).toHaveLength(1);
    expect((await flow.pdf()).ok).toBe(true);
    flow.submit(READY_VIN, "typed");
    expect((await done(flow)).via).toBe("held");
    expect(backend.calls.lookup).toBe(1);
  });
});

describe("no session issued (session_reuse unconfigured)", () => {
  it("uses the PDF the server put in the first answer, with no second request", async () => {
    const t = setup({ backend: { reuse: false } });
    t.flow.submit(READY_VIN, "typed");
    const v = await done(t.flow);
    expect(v.sticker).toMatchObject({ token: null, sessionReuse: "unconfigured", eagerPdf: true });
    expect((await t.flow.pdf()).ok).toBe(true);
    expect(t.calls.bodies).toHaveLength(1);
    // Nothing of the decode is written to the tab's storage without a session; only the mark that it was bought.
    const storage = t.storage as MemoryStorage;
    expect(storage.keys(REUSE_KEY_PREFIX)).toEqual([]);
    expect(storage.keys(DECODED_KEY_PREFIX).map((k) => storage.getItem(k))).toEqual([`${T0}|${STORE_A.id}`]);
  });

  it("says a PDF would need the decode again when the first answer had none, and asks nothing", async () => {
    const t = setup({ backend: { reuse: false, eagerPdf: false } });
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    expect(await t.flow.pdf()).toMatchObject({ ok: false, notice: { code: "no_session_pdf" } });
    expect(t.calls.bodies).toHaveLength(1);
  });

  it("cannot finish deferred enrichment without a session, and says so", async () => {
    const t = setup({ backend: { reuse: false } });
    t.flow.submit(DEFERRED_VIN, "typed");
    const v = await enriched(t.flow);
    expect(v.enrich).toMatchObject({ status: "not_possible", notice: { code: "session_unconfigured" } });
    expect(t.calls.bodies).toHaveLength(1);
  });
});

describe("rooftops on a shared device", () => {
  it("never shows one rooftop's session to another, in this page or after a reload", async () => {
    const t = setup();
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    const other = t.make(OTHER_ROOFTOP);
    other.submit(READY_VIN, "typed");
    const v = await done(other);
    expect(v.via).toBe("lookup");
    expect(t.calls.bodies.at(-1)).toMatchObject({ tenant_id: OTHER_ROOFTOP.tenantId });
    expect(t.calls.lookup).toBe(2);
    expect(v.sticker!.token).not.toBe(t.flow.getState().sticker!.token);
  });
});

describe("the claim ledger's answers", () => {
  it("waits out decode_in_flight, asks again once with a new request id (COR2-03), then offers a confirmed repurchase", async () => {
    const t = setup();
    t.flow.submit(LEDGER_VIN, "typed");
    const waiting = await settle(t.flow, (v) => v.phase === "waiting");
    expect(waiting.wait).toEqual({ until: T0 + 1000, seconds: 1 });
    expect(waiting.outcome).toMatchObject({ kind: "notice", notice: { code: "decode_in_flight" } });
    t.time.advance(1000);
    const refused = await done(t.flow);
    // The stand-in replays an in-flight decision for the same request_id, as the ledger does: the same id would read "That request was already used".
    expect(refused.outcome).toMatchObject({ kind: "notice", notice: { code: "recently_decoded", offer: "repurchase", charged: "maybe", reference: "unavailable / recently_decoded / claim_recently_decoded" } });
    const [first, second] = t.calls.bodies as Array<{ request_id: string }>;
    expect(second.request_id).toMatch(UUID);
    expect(second.request_id).not.toBe(first.request_id);
    expect(refused.requestId).toBe(second.request_id);
    t.flow.confirmRepurchase();
    const v = await done(t.flow);
    expect(v.phase).toBe("sticker");
    const third = t.calls.bodies[2] as { request_id: string; confirm_repurchase?: boolean };
    expect(third).toMatchObject({ vin: LEDGER_VIN, want: "preview", confirm_repurchase: true });
    expect(new Set([first.request_id, second.request_id, third.request_id]).size).toBe(3);
  });

  it("would only ever hear duplicate_request if the retry reused its request id", async () => {
    const t = setup();
    const ask = (request_id: string) => t.instantVin.call({ vin: LEDGER_VIN, tenant_id: ME.tenantId, want: "preview", request_id, store_id: STORE_A.id });
    expect((await ask("00000000-0000-4000-8000-00000000aaa1")).data).toMatchObject({ reason: "decode_in_flight" });
    expect((await ask("00000000-0000-4000-8000-00000000aaa1")).data).toMatchObject({ state: "unavailable", reason: "duplicate_request", detail: "claim_duplicate_request" });
    expect((await ask("00000000-0000-4000-8000-00000000aaa2")).data).toMatchObject({ reason: "recently_decoded" });
  });

  it("offers no repurchase to a role that may not buy, and sends nothing if asked anyway", async () => {
    const t = setup({ deps: { canRepurchase: false } });
    t.flow.submit(LEDGER_VIN, "typed");
    await settle(t.flow, (v) => v.phase === "waiting");
    t.time.advance(1000);
    const v = await done(t.flow);
    expect(v.canRepurchase).toBe(false);
    t.flow.confirmRepurchase();
    expect(t.calls.bodies).toHaveLength(2);
  });

  it("retries in-flight only once, then leaves it to the person", async () => {
    const t = setup();
    t.flow.submit(SCENARIO_VINS.inFlight, "typed");
    const w = await settle(t.flow, (v) => v.phase === "waiting");
    expect(w.wait?.seconds).toBe(90);
    t.time.advance(89_000);
    expect(t.calls.lookup).toBe(1);
    t.time.advance(1000);
    const v = await done(t.flow);
    expect(t.calls.lookup).toBe(2);
    expect(v.outcome).toMatchObject({ kind: "notice", notice: { code: "decode_in_flight", body: expect.stringMatching(/asked again once/) } });
    expect(t.time.pending()).toBe(0);
    const ids = (t.calls.bodies as Array<{ request_id: string }>).map((b) => b.request_id);
    expect(ids[1]).not.toBe(ids[0]);
    // Try again is a third question, so a third id.
    t.flow.retry();
    await settle(t.flow, (x) => x.phase === "waiting");
    expect(new Set((t.calls.bodies as Array<{ request_id: string }>).map((b) => b.request_id)).size).toBe(3);
  });

  it("cancelling the wait stops the automatic retry", async () => {
    const t = setup();
    t.flow.submit(SCENARIO_VINS.inFlight, "typed");
    await settle(t.flow, (v) => v.phase === "waiting");
    t.flow.cancel();
    t.time.advance(90_000);
    expect(t.calls.lookup).toBe(1);
    expect(t.flow.getState().outcome).toEqual({ kind: "cancelled", kept: false });
  });

  it("a confirmed repurchase of a charge-uncertain VIN can still be refused by the allowance", async () => {
    const t = setup();
    t.flow.submit(SCENARIO_VINS.chargeUncertain, "typed");
    expect((await done(t.flow)).outcome).toMatchObject({ kind: "notice", notice: { code: "charge_uncertain", offer: "repurchase" } });
    t.flow.confirmRepurchase();
    expect((await done(t.flow)).outcome).toMatchObject({ kind: "notice", notice: { code: "claim_daily_cap", offer: "none" } });
    expect(t.calls.bodies.at(-1)).toMatchObject({ confirm_repurchase: true });
  });

  it("reuses the request id only when no answer came back", async () => {
    const ids: string[] = [];
    let n = 0;
    const flaky = port((body) => {
      ids.push((body as { request_id: string }).request_id);
      n += 1;
      if (n === 1) throw new TypeError("Failed to fetch");
      return { status: 200, data: refusalBody("unavailable", "provider_timeout") };
    });
    const t = setup({ deps: { instantVin: flaky } });
    t.flow.submit(READY_VIN, "typed");
    expect((await done(t.flow)).outcome).toMatchObject({ notice: { code: "lookup_unanswered", charged: "maybe", offer: "retry" } });
    t.flow.retry();
    expect((await done(t.flow)).outcome).toMatchObject({ notice: { code: "provider_timeout", offer: "retry" } });
    t.flow.retry();
    await done(t.flow);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[1]);
  });
});

describe("every refusal in the contract is its own state", () => {
  // CONTRACT-converged.md section 7, in order.
  const CASES: Array<[number, Record<string, unknown>, string]> = [
    [400, refusalBody("unavailable", "invalid_mode", { want: "preview" }), "invalid_mode"],
    [400, refusalBody("unavailable", "session_missing", { want: "enrich" }), "session_missing"],
    [400, refusalBody("confirmed_miss", "stock_entry"), "stock_entry"],
    [400, refusalBody("candidate", "invalid_vin:length"), "invalid_vin:length"],
    [400, refusalBody("candidate", "invalid_vin:characters"), "invalid_vin:characters"],
    [400, refusalBody("candidate", "invalid_vin:check_digit"), "invalid_vin:check_digit"],
    [403, refusalBody("unauthorized", "unauthorized"), "unauthorized"],
    [403, refusalBody("unauthorized", "sister_app_not_enabled"), "sister_app_not_enabled"],
    [403, refusalBody("disabled", "disabled"), "disabled"],
    ...["session_unconfigured", "session_malformed", "session_invalid", "session_wrong_vin", "session_expired"]
      .map((r): [number, Record<string, unknown>, string] => [200, refusalBody("unavailable", r, { want: "preview" }), r]),
    [200, refusalBody("match", "inventory_match"), "inventory_match"],
    [200, refusalBody("ambiguous_match", "inventory_ambiguous"), "inventory_ambiguous"],
    [200, refusalBody("lookup_failure", "inventory_unconfirmed"), "inventory_unconfirmed"],
    [200, refusalBody("disabled", "not_configured"), "not_configured"],
    ...["pull_gate_unavailable", "pull_not_authorized", "pull_monthly_cap", "pull_tenant_monthly_cap", "pull_invalid_request",
      "claim_not_authorized", "claim_tenant_not_authorized", "claim_rooftop_mismatch", "claim_daily_cap", "claim_monthly_cap",
      "claim_tenant_daily_cap", "claim_tenant_monthly_cap", "claim_employee_daily_cap", "claim_invalid_request", "claim_gate_unavailable"]
      .map((d): [number, Record<string, unknown>, string] => [200, refusalBody("disabled", "budget_refused", { detail: d }), d]),
    [200, refusalBody("disabled", "budget_refused"), "budget_refused"],
    [200, refusalBody("disabled", "budget_refused", { detail: "pull_emergency_stop" }), "pull_emergency_stop"],
    [200, refusalBody("unavailable", "recently_decoded", { detail: "claim_recently_decoded", repurchase_requires_confirmation: true }), "recently_decoded"],
    [200, refusalBody("unavailable", "charge_uncertain", { detail: "claim_charge_uncertain", repurchase_requires_confirmation: true }), "charge_uncertain"],
    [200, refusalBody("unsupported", "provider_unsupported"), "provider_unsupported"],
    ...["provider_timeout", "provider_rate_limited", "provider_error", "decoded_vin_mismatch", "compose_failed"]
      .map((r): [number, Record<string, unknown>, string] => [200, refusalBody("unavailable", r), r]),
    [200, refusalBody("disabled", "budget_refused", { detail: "claim_something_new" }), "claim_something_new"],
    // Phase 2b reasons.
    [403, refusalBody("unauthorized", "role_not_permitted"), "role_not_permitted"],
    [403, refusalBody("unauthorized", "repurchase_not_permitted"), "repurchase_not_permitted"],
    [200, refusalBody("unavailable", "gate_unavailable"), "gate_unavailable"],
    [200, refusalBody("unavailable", "gate_unavailable", { detail: "provider_gate_unavailable" }), "provider_gate_unavailable"],
    [200, refusalBody("unavailable", "deadline_exceeded"), "deadline_exceeded"],
    [200, refusalBody("unavailable", "duplicate_request", { detail: "claim_duplicate_request" }), "duplicate_request"],
    [500, refusalBody("unavailable", "internal_error"), "internal_error"],
    // Store-level activation (STORE-CONTRACT.md).
    [400, refusalBody("unavailable", "store_required"), "store_required"],
    [403, refusalBody("unauthorized", "store_not_in_tenant"), "store_not_in_tenant"],
    [403, refusalBody("disabled", "store_not_enabled"), "store_not_enabled"],
    [403, refusalBody("unauthorized", "session_wrong_store", { want: "preview" }), "session_wrong_store"],
    [200, refusalBody("unavailable", "gate_unavailable", { detail: "store_gate_unavailable" }), "store_gate_unavailable"],
  ];

  it.each(CASES)("HTTP %i %j reads as %s, with nothing drawn and nothing bought again", async (status, body, code) => {
    const bodies: InstantVinRequest[] = [];
    const t = setup({ deps: { instantVin: port(() => ({ status, data: body }), bodies) } });
    t.flow.submit(READY_VIN, "typed");
    const v = await done(t.flow);
    expect(v.phase).toBe("outcome");
    expect(v.sticker).toBeNull();
    expect(v.outcome).toMatchObject({ kind: "notice", notice: { code } });
    expect(bodies).toHaveLength(1);
  });

  it("gives every one of them its own wording", async () => {
    const seen = new Map<string, string>();
    for (const [status, body, code] of CASES) {
      const t = setup({ deps: { instantVin: port(() => ({ status, data: body })) } });
      t.flow.submit(READY_VIN, "typed");
      const v = await done(t.flow);
      const notice = v.outcome?.kind === "notice" ? v.outcome.notice : null;
      expect(notice, code).not.toBeNull();
      const text = `${notice!.title}\n${notice!.body}`;
      expect([...seen.entries()].find(([, t2]) => t2 === text)?.[0] ?? null, `${code} shares its wording`).toBeNull();
      seen.set(code, text);
    }
  });

  it.each([
    ["contract mismatch", { status: 200, data: { contract: "instant-vin/2", state: "complete" } }, "contract_mismatch"],
    ["not deployed", { status: 404, data: null }, "not_deployed"],
    ["no readable answer", { status: 502, data: "Bad gateway" }, "lookup_unanswered"],
    ["a result for another VIN", { status: 200, data: (() => { const b = JSON.parse(readFileSync("data/instant-vin/v1/response-ready.json", "utf8")).body; b.result.vin = "1HGCM82633A004352"; return b; })() }, "vin_mismatch"],
  ] as const)("%s is refused, never shown", async (_n, answer, code) => {
    const t = setup({ deps: { instantVin: port(() => answer) } });
    t.flow.submit(READY_VIN, "typed");
    expect((await done(t.flow)).outcome).toMatchObject({ kind: "notice", notice: { code } });
  });
});

describe("what never reaches instant-vin", () => {
  it.each([
    ["an access denial", { deps: { access: { denial: "no_capability" as const } } }, READY_VIN, { kind: "unauthorized", denial: "no_capability" }],
    ["no dealership", { identity: null }, READY_VIN, { kind: "unauthorized", denial: "no_tenant" }],
    ["a bad check digit", {}, "5N1DL1FS5TC000017", { kind: "invalid_vin" }],
    ["an in-stock VIN", {}, SCENARIO_VINS.inStock, { kind: "in_stock" }],
    ["two inventory matches", {}, SCENARIO_VINS.ambiguousStock, { kind: "ambiguous_match", count: 2 }],
    ["an inventory failure", {}, SCENARIO_VINS.inventoryDown, { kind: "inventory_failed" }],
    ["a stock number", {}, "N90999", { kind: "stock_miss", stock: "N90999", lookupConnected: true }],
    ["live lookups off", { deps: { liveLookups: false } }, READY_VIN, { kind: "live_off" }],
  ] as Array<[string, Setup, string, Record<string, unknown>]>)("%s", async (_n, o, entry, outcome) => {
    const t = setup(o);
    t.flow.submit(entry, "typed");
    expect((await done(t.flow)).outcome).toMatchObject(outcome);
    expect(t.calls.lookup).toBe(0);
  });

  it("an inventory read that throws or refuses", async () => {
    for (const [inventory, outcome] of [
      [{ origin: "live", byVin: async () => { throw new Error("down"); } }, { kind: "inventory_failed" }],
      [{ origin: "live", byVin: async () => ({ status: "unauthorized" }) }, { kind: "unauthorized", denial: "inventory" }],
    ] as Array<[InventoryPort, Record<string, unknown>]>) {
      const t = setup({ deps: { inventory } });
      t.flow.submit(READY_VIN, "typed");
      expect((await done(t.flow)).outcome).toMatchObject(outcome);
      expect(t.calls.lookup).toBe(0);
    }
  });

  it("shows a decode with no drawing as details only, with no PDF to ask for", async () => {
    const t = setup();
    t.flow.submit(NO_BUILD_VIN, "typed");
    const v = await done(t.flow);
    expect(v.sticker).toMatchObject({ previewSvg: null, result: { state: "unavailable" } });
    expect(v.facts).toMatchObject({ manufacturer: "Nissan", modelYear: 2020, checkDigit: "not_applicable" });
  });
});

describe("reloads and the first release's answers", () => {
  it("opens a VIN again after a reload from sessionStorage alone, and writes nothing to localStorage", async () => {
    const local = vi.spyOn(window.localStorage, "setItem");
    const storage = new MemoryStorage();
    const first = setup({ storage });
    first.flow.submit(READY_VIN, "typed");
    await done(first.flow);
    // A reload: a new page registry and a new store over the same tab storage.
    const reloaded = setup({ storage, time: first.time });
    reloaded.flow.submit(READY_VIN, "barcode");
    const v = await done(reloaded.flow);
    expect(v.via).toBe("held");
    expect(reloaded.calls.bodies).toEqual([]);
    expect(local).not.toHaveBeenCalled();
    local.mockRestore();
  });

  it("reads the first release's duplicate-pull refusal as recently decoded, with no repurchase offered", async () => {
    const t = setup();
    t.flow.submit(SCENARIO_VINS.duplicate, "typed");
    const v = await done(t.flow);
    expect(v.outcome).toMatchObject({ kind: "notice", notice: { code: "pull_duplicate_recent_pull", title: "This VIN was looked up a few minutes ago", offer: "none" } });
    expect(t.calls.decodes).toBe(0);
  });
});

describe("store-level activation (STORE-CONTRACT.md)", () => {
  const SIX = { stores: { list: FIXTURE_STORES } };
  const AT_B: ScanIdentity = { ...ME, storeId: STORE_B.id };

  it("names the store on the lookup and on every session request, and buys one decode for preview, enrich, PDF, print and share", async () => {
    const t = setup({ backend: { ...SIX } });
    t.flow.submit(DEFERRED_VIN, "typed");
    await enriched(t.flow);
    const download = await t.flow.pdf();
    const print = await t.flow.pdf();
    const share = await t.flow.pdf();
    expect([download.ok, print.ok, share.ok]).toEqual([true, true, true]);
    expect(kinds(t.calls.bodies)).toEqual(["lookup:preview", "session:enrich", "session:pdf"]);
    for (const b of t.calls.bodies) expect(b.store_id).toBe(STORE_A.id);
    expect(t.calls.decodes).toBe(1);
  });

  it("sends no store_id for a tenant with no store on record", async () => {
    const t = setup({ identity: { ...ME, storeId: null }, backend: { stores: { list: [] } } });
    t.flow.submit(READY_VIN, "typed");
    expect((await done(t.flow)).phase).toBe("sticker");
    await t.flow.pdf();
    for (const b of t.calls.bodies) expect(b).not.toHaveProperty("store_id");
  });

  it.each([
    ["store_required", { ...ME, storeId: null }, SIX, "Choose the store first"],
    ["store_not_in_tenant", { ...ME, storeId: "00000000-0000-4000-8000-0000000009ff" }, SIX, "That store is not one of this dealership's open stores"],
    ["store_not_enabled", AT_B, { stores: { list: FIXTURE_STORES, enabled: [STORE_A.id] } }, "Instant VIN is not switched on for this store"],
  ] as Array<[string, ScanIdentity, FixtureBackendOptions, string]>)("explains %s plainly, and nothing is bought", async (code, identity, backend, title) => {
    const t = setup({ identity, backend });
    t.flow.submit(READY_VIN, "typed");
    const v = await done(t.flow);
    expect(v.outcome).toMatchObject({ kind: "notice", notice: { code, title, charged: "no" } });
    expect(v.sticker).toBeNull();
    expect(t.calls.decodes).toBe(0);
    expect(t.store.get({ userId: identity.userId, tenantId: identity.tenantId, storeId: identity.storeId, vin: READY_VIN })).toBeNull();
  });

  it("keeps each store's copy apart, and asks before buying a VIN this tab decoded for another store", async () => {
    const t = setup({ backend: { ...SIX } });
    t.flow.submit(READY_VIN, "typed");
    const atA = await done(t.flow);
    const b = t.make(AT_B);
    b.submit(READY_VIN, "typed");
    const asked = await done(b);
    // Not shown from store A's copy, and not bought again without the person's say-so.
    expect(asked.sticker).toBeNull();
    expect(asked.outcome).toMatchObject({ kind: "session_ended", notice: { code: "decoded_other_store", offer: "relookup" } });
    expect(t.calls.lookup).toBe(1);
    b.relookup();
    const atB = await done(b);
    expect(atB.via).toBe("lookup");
    expect(t.calls.bodies.at(-1)).toMatchObject({ store_id: STORE_B.id });
    expect(atB.sticker!.token).not.toBe(atA.sticker!.token);
    // Back at the first store its own copy opens with no request.
    const again = t.make(ME);
    again.submit(READY_VIN, "typed");
    expect((await done(again)).via).toBe("held");
    expect(t.calls.lookup).toBe(2);
  });

  it("asks across stores after a reload too, from the tab's mark alone", async () => {
    const storage = new MemoryStorage();
    const first = setup({ storage, backend: { ...SIX } });
    first.flow.submit(READY_VIN, "typed");
    await done(first.flow);
    const reloaded = setup({ storage, time: first.time, backend: { ...SIX }, identity: AT_B });
    reloaded.flow.submit(READY_VIN, "typed");
    expect((await done(reloaded.flow)).outcome).toMatchObject({ kind: "session_ended", notice: { code: "decoded_other_store" } });
    expect(reloaded.calls.lookup).toBe(0);
  });

  it("refuses a session presented for another store (session_wrong_store): the drawing stays, the token goes, nothing is bought", async () => {
    const t = setup({ backend: { ...SIX } });
    t.flow.submit(READY_VIN, "typed");
    const atA = await done(t.flow);
    // A copy held under store B that carries store A's session, as a damaged tab could.
    const b = t.make(AT_B);
    t.store.put({ ...t.store.get({ ...ME, vin: READY_VIN })!, storeId: STORE_B.id });
    b.submit(READY_VIN, "typed");
    expect((await done(b)).sticker!.token).toBe(atA.sticker!.token);
    const pdf = await b.pdf();
    expect(pdf).toMatchObject({ ok: false, notice: { code: "session_wrong_store", offer: "relookup" } });
    expect(b.getState().sticker!.token).toBeNull();
    expect(b.getState().sticker!.previewSvg).toBe(READY_SVG);
    expect(t.calls.decodes).toBe(1);
    expect(t.calls.bodies.at(-1)).toMatchObject({ store_id: STORE_B.id, want: "pdf", session: atA.sticker!.token });
  });

  it("drops a redraw refused as session_wrong_store and asks before any new lookup", async () => {
    const t = setup({ backend: { ...SIX } });
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    const held = t.store.get({ ...ME, vin: READY_VIN })!;
    t.store.put({ ...held, storeId: STORE_B.id, previewSvg: null });
    const b = t.make(AT_B);
    b.submit(READY_VIN, "typed");
    const v = await done(b);
    expect(v.outcome).toMatchObject({ kind: "session_ended", notice: { code: "session_wrong_store" } });
    expect(t.store.get({ ...AT_B, vin: READY_VIN })).toBeNull();
    expect(t.calls.decodes).toBe(1);
  });

  it("does not show an answer that names another store than the one asked for", async () => {
    const t = setup({ backend: { ...SIX, echoStore: STORE_B.id } });
    t.flow.submit(READY_VIN, "typed");
    const v = await done(t.flow);
    expect(v.outcome).toMatchObject({ kind: "notice", notice: { code: "store_mismatch" } });
    expect(v.sticker).toBeNull();
    expect(t.store.get({ ...ME, vin: READY_VIN })).toBeNull();
  });
});

describe("a damaged PDF (COR-11)", () => {
  it("answers a PDF that will not decode with a notice, keeps nothing and lets the next tap ask again", async () => {
    const bodies: InstantVinRequest[] = [];
    const ready = JSON.parse(readFileSync("data/instant-vin/v1/response-ready.json", "utf8")).body;
    let pdfAnswers = 0;
    const t = setup({
      deps: {
        instantVin: port((body) => {
          if (!body.session) return { status: 200, data: { ...ready, session: "ivs1.a.b", session_expires_at: new Date(T0 + 1_800_000).toISOString(), session_reuse: "issued", result: { ...ready.result, generated_at: new Date(T0).toISOString() } } };
          pdfAnswers += 1;
          return { status: 200, data: { ...ready, session: body.session, sticker: { ...ready.sticker, pdf_base64: pdfAnswers === 1 ? "%%%broken" : btoa("%PDF-1.7 fixture") } } };
        }, bodies),
      },
    });
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    await expect(t.flow.pdf()).resolves.toMatchObject({ ok: false, notice: { code: "pdf_malformed" } });
    expect(t.flow.getState().pdf.status).toBe("failed");
    await expect(t.flow.pdf()).resolves.toMatchObject({ ok: true });
    expect(kinds(bodies)).toEqual(["lookup:preview", "session:pdf", "session:pdf"]);
  });

  it("answers a damaged PDF that came with a session-less answer with a notice, never a throw", async () => {
    const ready = JSON.parse(readFileSync("data/instant-vin/v1/response-ready.json", "utf8")).body;
    const t = setup({ deps: { instantVin: port(() => ({ status: 200, data: { ...ready, session: null, session_reuse: "unconfigured", sticker: { ...ready.sticker, pdf_base64: "not-base64!" } } })) } });
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    expect(() => t.flow.pdf()).not.toThrow();
    await expect(t.flow.pdf()).resolves.toMatchObject({ ok: false, notice: { code: "pdf_malformed" } });
  });
});

// ---------------------------------------------------------------------------
// The claims ledger as production runs it: one decode per tenant and VIN, and a
// request_id answered once and replayed after that.

const RECENTLY = { status: 200, data: refusalBody("unavailable", "recently_decoded", { detail: "claim_recently_decoded", repurchase_requires_confirmation: true }) };
const DUPLICATE = { status: 200, data: refusalBody("unavailable", "duplicate_request", { detail: "claim_duplicate_request" }) };
type Wire = { status: number; data: unknown };

/**
 * instant-vin on the ledger, for one tenant. By the ordinal of the sessionless
 * request: `lose` handles it and drops the answer on the way back, `unreachable`
 * never receives it, `fail` buys nothing because the provider errors.
 */
const ledgerServer = (fixture: { instantVin: InstantVinPort }, o: { lose?: number[]; unreachable?: number[]; fail?: number[] } = {}) => {
  const claims = new Map<string, "bought" | "failed" | Wire>();
  const held = new Set<string>();
  const bodies: InstantVinRequest[] = [];
  const state = { decodes: 0 };
  const port: InstantVinPort = {
    origin: "fixture",
    call: async (body, opts) => {
      if (body.session) return fixture.instantVin.call(body, opts);
      bodies.push(body);
      const n = bodies.length;
      if (o.unreachable?.includes(n)) throw new TypeError("Failed to fetch");
      const lookup = body as { request_id?: string; confirm_repurchase?: boolean };
      const id = lookup.request_id ?? `none-${n}`;
      const decide = async (): Promise<Wire> => {
        const prior = claims.get(id);
        if (prior === "bought") return RECENTLY;
        if (prior === "failed") return DUPLICATE;
        if (prior) return prior;
        if (held.has(body.vin) && !lookup.confirm_repurchase) { claims.set(id, RECENTLY); return RECENTLY; }
        if (o.fail?.includes(n)) { claims.set(id, "failed"); return { status: 200, data: refusalBody("unavailable", "provider_error") }; }
        claims.set(id, "bought");
        held.add(body.vin);
        state.decodes += 1;
        return fixture.instantVin.call(body, opts) as Promise<Wire>;
      };
      const answer = await decide();
      if (o.lose?.includes(n)) throw new TypeError("Failed to fetch");
      return answer;
    },
  };
  return { port, bodies, state };
};

const idsOf = (bodies: InstantVinRequest[]) => bodies.map((b) => (b as { request_id?: string }).request_id);
const markIn = (storage: Storage | null) => (storage as MemoryStorage).keys(DECODED_KEY_PREFIX).map((k) => storage!.getItem(k));

describe("COR2-01: a lookup counts as possibly bought from the moment it is sent", () => {
  it("marks the VIN, with its request id, before any answer, and as decoded once the sticker arrives", async () => {
    const t = setup({ backend: { delays: { lookup: 30 } } });
    t.flow.submit(READY_VIN, "typed");
    const sent = await settle(t.flow, (v) => v.phase === "lookup");
    expect(markIn(t.storage)).toEqual([`${T0}|${STORE_A.id}|sent|${sent.requestId}`]);
    await done(t.flow);
    expect(markIn(t.storage)).toEqual([`${T0}|${STORE_A.id}`]);
  });

  it("takes the mark away again when the answer is a refusal, which the ledger answers for itself next time", async () => {
    for (const body of [refusalBody("disabled", "budget_refused", { detail: "claim_daily_cap" }), refusalBody("unavailable", "provider_timeout"), refusalBody("match", "inventory_match")]) {
      const t = setup({ deps: { instantVin: port(() => ({ status: 200, data: body })) } });
      t.flow.submit(READY_VIN, "typed");
      await done(t.flow);
      expect(markIn(t.storage)).toEqual([]);
      expect(t.registry.decoded.size).toBe(0);
    }
  });

  it("after a lost answer, Try again asks about the same request, and the ledger's answer is worded for a decode with nowhere to open", async () => {
    const t = setup();
    const server = ledgerServer(t, { lose: [1] });
    t.flow.update({ instantVin: server.port });
    t.flow.submit(READY_VIN, "typed");
    const lost = await done(t.flow);
    expect(lost.outcome).toMatchObject({ kind: "notice", notice: { code: "lookup_unanswered", offer: "retry", charged: "maybe" } });
    expect(markIn(t.storage)).toEqual([`${T0}|${STORE_A.id}|sent|${lost.requestId}`]);
    t.flow.retry();
    const told = await done(t.flow);
    expect(idsOf(server.bodies)[1]).toBe(idsOf(server.bodies)[0]);
    expect(server.state.decodes).toBe(1);
    expect(told.outcome).toMatchObject({
      kind: "notice",
      notice: { code: "recently_decoded", offer: "repurchase", title: "This VIN was already bought, and no sticker reached this screen", reference: "unavailable / recently_decoded / claim_recently_decoded" },
    });
    expect(told.outcome?.kind === "notice" && told.outcome.notice.body).not.toMatch(/Open it where it was scanned/);
    expect(markIn(t.storage)).toEqual([`${T0}|${STORE_A.id}|lost|`]);
  });

  it("holds a lost decode behind an explicit paid lookup, and a confirmed repurchase ends it", async () => {
    const t = setup();
    const server = ledgerServer(t, { lose: [1] });
    t.flow.update({ instantVin: server.port });
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    t.flow.retry();
    await done(t.flow);
    // A rescan sends nothing: the page knows the VIN was bought and holds no copy.
    t.flow.submit(READY_VIN, "barcode");
    const asked = await done(t.flow);
    expect(asked.outcome).toMatchObject({ kind: "session_ended", notice: { code: "answer_lost", offer: "relookup", charged: "maybe" } });
    expect(server.bodies).toHaveLength(2);
    t.flow.relookup();
    const refused = await done(t.flow);
    expect(refused.outcome).toMatchObject({ kind: "notice", notice: { code: "recently_decoded", offer: "repurchase", title: "This VIN was already bought, and no sticker reached this screen" } });
    expect(idsOf(server.bodies)[2]).not.toBe(idsOf(server.bodies)[0]);
    expect(server.bodies[2]).not.toHaveProperty("confirm_repurchase");
    t.flow.confirmRepurchase();
    const v = await done(t.flow);
    expect(v).toMatchObject({ phase: "sticker", via: "lookup" });
    expect(server.bodies[3]).toMatchObject({ confirm_repurchase: true });
    expect(server.state.decodes).toBe(2);
    expect(markIn(t.storage)).toEqual([`${T0}|${STORE_A.id}`]);
  });

  it("a rescan after a lost answer is the same request too, not a new purchase", async () => {
    const t = setup();
    const server = ledgerServer(t, { lose: [1] });
    t.flow.update({ instantVin: server.port });
    t.flow.submit(READY_VIN, "typed");
    const first = await done(t.flow);
    t.flow.submit(READY_VIN, "barcode");
    const again = await done(t.flow);
    expect(idsOf(server.bodies)).toEqual([first.requestId, first.requestId]);
    expect(again.requestId).toBe(first.requestId);
    expect(server.state.decodes).toBe(1);
  });

  it("a reload while the answer is out asks about the same request afterwards", async () => {
    const storage = new MemoryStorage();
    const t = setup({ storage });
    const server = ledgerServer(t, { lose: [1] });
    t.flow.update({ instantVin: server.port });
    t.flow.submit(READY_VIN, "typed");
    const first = await done(t.flow);
    // A reload: a new store over the same tab storage, a new page registry, a new flow.
    const reloaded = new InstantStickerFlow({
      identity: ME, access: { denial: null }, inventory: t.inventory, instantVin: server.port, store: createReuseStore({ storage, now: t.time.clock }),
      liveLookups: true, canRepurchase: false, registry: createPageRegistry(), clock: t.time.clock, timers: t.time.timers,
    });
    reloaded.submit(READY_VIN, "typed");
    const v = await done(reloaded);
    expect(idsOf(server.bodies)).toEqual([first.requestId, first.requestId]);
    expect(v.outcome).toMatchObject({ kind: "notice", notice: { code: "recently_decoded", title: "This VIN was already bought, and no sticker reached this screen" } });
    expect(server.state.decodes).toBe(1);
  });

  it("a request that never reached the server buys once when it is asked again, and shows the sticker", async () => {
    const t = setup();
    const server = ledgerServer(t, { unreachable: [1] });
    t.flow.update({ instantVin: server.port });
    t.flow.submit(READY_VIN, "typed");
    expect((await done(t.flow)).outcome).toMatchObject({ notice: { code: "lookup_unanswered" } });
    t.flow.retry();
    const v = await done(t.flow);
    expect(v).toMatchObject({ phase: "sticker", via: "lookup", sticker: { previewSvg: READY_SVG } });
    expect(idsOf(server.bodies)[1]).toBe(idsOf(server.bodies)[0]);
    expect(server.state.decodes).toBe(1);
    expect(markIn(t.storage)).toEqual([`${T0}|${STORE_A.id}`]);
  });

  it("when the ledger says the lost request came to nothing, the mark goes and Try again is a new request", async () => {
    const t = setup();
    const server = ledgerServer(t, { fail: [1], lose: [1] });
    t.flow.update({ instantVin: server.port });
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    t.flow.retry();
    const dup = await done(t.flow);
    expect(dup.outcome).toMatchObject({ kind: "notice", notice: { code: "duplicate_request", offer: "retry" } });
    expect(markIn(t.storage)).toEqual([]);
    t.flow.retry();
    const v = await done(t.flow);
    expect(v.phase).toBe("sticker");
    const ids = idsOf(server.bodies);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
    expect(server.state.decodes).toBe(1);
  });

  it("an answer that cannot be read is not an answer: Try again repeats the request id", async () => {
    const bodies: InstantVinRequest[] = [];
    const t = setup();
    let first = true;
    t.flow.update({ instantVin: { origin: "fixture", call: async (body, opts) => { bodies.push(body); if (first) { first = false; return { status: 502, data: "Bad gateway" }; } return t.instantVin.call(body, opts); } } });
    t.flow.submit(READY_VIN, "typed");
    expect((await done(t.flow)).outcome).toMatchObject({ notice: { code: "lookup_unanswered" } });
    expect(markIn(t.storage)[0]).toMatch(/\|sent\|/);
    t.flow.retry();
    expect((await done(t.flow)).phase).toBe("sticker");
    expect(idsOf(bodies)[1]).toBe(idsOf(bodies)[0]);
  });

  it("a refused relookup leaves the mark of the earlier decode in place", async () => {
    const t = setup();
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    t.time.advance(1801 * 1000);
    t.flow.submit(READY_VIN, "typed");
    expect((await done(t.flow)).outcome).toMatchObject({ kind: "session_ended", notice: { code: "session_expired" } });
    t.flow.update({ instantVin: port(() => ({ status: 200, data: refusalBody("disabled", "budget_refused", { detail: "claim_daily_cap" }) })) });
    t.flow.relookup();
    expect((await done(t.flow)).outcome).toMatchObject({ kind: "notice", notice: { code: "claim_daily_cap" } });
    expect(markIn(t.storage)).toEqual([`${T0}|${STORE_A.id}`]);
    t.flow.submit(READY_VIN, "typed");
    expect((await done(t.flow)).outcome).toMatchObject({ kind: "session_ended" });
  });
});

describe("COR2-02: the dealer-group guard sees a lookup that is still on its way", () => {
  const SIX = { stores: { list: FIXTURE_STORES } };
  const AT_B: ScanIdentity = { ...ME, storeId: STORE_B.id };

  it("sends nothing for another store while the first store's lookup is out, and says why", async () => {
    const t = setup({ backend: { ...SIX, delays: { lookup: 40 } } });
    t.flow.submit(READY_VIN, "typed");
    await settle(t.flow, (v) => v.phase === "lookup");
    // The store picker changed: the first store's flow is disposed, as the screen does, and its lookup carries on.
    t.flow.dispose();
    const b = t.make(AT_B);
    b.submit(READY_VIN, "typed");
    const asked = await done(b);
    expect(asked.outcome).toMatchObject({ kind: "session_ended", notice: { code: "sent_other_store", offer: "relookup", charged: "maybe" } });
    expect(t.calls.lookup).toBe(1);
    await vi.waitFor(() => expect(t.store.get({ ...ME, vin: READY_VIN })).not.toBeNull());
    // Once it has landed the wording is the settled one, and the first store opens its copy with no request.
    b.submit(READY_VIN, "typed");
    expect((await done(b)).outcome).toMatchObject({ kind: "session_ended", notice: { code: "decoded_other_store" } });
    const a = t.make(ME);
    a.submit(READY_VIN, "typed");
    expect((await done(a)).via).toBe("held");
    expect(t.calls).toMatchObject({ lookup: 1, decodes: 1 });
  });

  it("asks before a second store's lookup of a VIN whose first lookup got no answer, with a request id of its own", async () => {
    const t = setup({ backend: { ...SIX } });
    const server = ledgerServer(t, { lose: [1] });
    t.flow.update({ instantVin: server.port });
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    const b = t.make(AT_B, { instantVin: server.port });
    b.submit(READY_VIN, "typed");
    expect((await done(b)).outcome).toMatchObject({ kind: "session_ended", notice: { code: "sent_other_store" } });
    expect(server.bodies).toHaveLength(1);
    b.relookup();
    const v = await done(b);
    expect(server.bodies[1]).toMatchObject({ store_id: STORE_B.id });
    expect(idsOf(server.bodies)[1]).not.toBe(idsOf(server.bodies)[0]);
    expect(v.outcome).toMatchObject({ kind: "notice", notice: { code: "recently_decoded", offer: "repurchase" } });
    expect(server.state.decodes).toBe(1);
  });
});

describe("COR2-06: the lookup has a timeout of its own", () => {
  it("stops waiting after 15 seconds, says so, and leaves no dead lookup for a rescan to join", async () => {
    expect(LOOKUP_TIMEOUT_MS).toBe(15_000);
    const bodies: InstantVinRequest[] = [];
    const t = setup({ deps: { instantVin: { origin: "fixture", call: (body) => { bodies.push(body); return new Promise(() => {}); } } } });
    t.flow.submit(READY_VIN, "typed");
    await settle(t.flow, (v) => v.phase === "lookup");
    t.time.advance(LOOKUP_TIMEOUT_MS - 1);
    await Promise.resolve();
    expect(t.flow.getState().phase).toBe("lookup");
    t.time.advance(1);
    const v = await done(t.flow);
    expect(v.outcome).toMatchObject({ kind: "notice", notice: { code: "lookup_timeout", offer: "retry", charged: "maybe", title: "instant-vin did not answer in time" } });
    expect(v.steps.lookup).toBe("failed");
    expect(t.registry.inflight.size).toBe(0);
    // The rescan is a request of its own on a new connection, about the same request id.
    t.flow.submit(READY_VIN, "barcode");
    await settle(t.flow, (x) => x.phase === "lookup");
    expect(bodies).toHaveLength(2);
    expect(idsOf(bodies)[1]).toBe(idsOf(bodies)[0]);
  });

  it("cancelling a lookup that never answers frees the screen at once, and the wait still ends", async () => {
    const t = setup({ deps: { instantVin: { origin: "fixture", call: () => new Promise(() => {}) } } });
    t.flow.submit(READY_VIN, "typed");
    await settle(t.flow, (v) => v.phase === "lookup");
    t.flow.cancel();
    expect(t.flow.getState().outcome).toEqual({ kind: "cancelled", kept: true });
    t.time.advance(LOOKUP_TIMEOUT_MS);
    await vi.waitFor(() => expect(t.registry.inflight.size).toBe(0));
    expect(t.time.pending()).toBe(0);
  });

  it("keeps an answer that arrives after the screen stopped waiting, and opens it with no new request", async () => {
    const t = setup();
    const bodies: InstantVinRequest[] = [];
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    t.flow.update({ instantVin: { origin: "fixture", call: async (body, opts) => { bodies.push(body); await gate; return t.instantVin.call(body, opts); } } });
    t.flow.submit(READY_VIN, "typed");
    await settle(t.flow, (v) => v.phase === "lookup");
    t.time.advance(LOOKUP_TIMEOUT_MS);
    expect((await done(t.flow)).outcome).toMatchObject({ notice: { code: "lookup_timeout" } });
    release();
    await vi.waitFor(() => expect(t.store.get({ ...ME, vin: READY_VIN })?.token).toBeTruthy());
    expect(markIn(t.storage)).toEqual([`${T0}|${STORE_A.id}`]);
    t.flow.retry();
    expect(await done(t.flow)).toMatchObject({ phase: "sticker", via: "held", sticker: { previewSvg: READY_SVG } });
    expect(bodies).toHaveLength(1);
  });
});

describe("PERF2-5: a held copy is painted without waiting for the inventory read", () => {
  const slowInventory = (answers: { next: Awaited<ReturnType<InventoryPort["byVin"]>> }, ms = 20): InventoryPort => ({
    origin: "fixture",
    byVin: async () => { await new Promise((r) => setTimeout(r, ms)); return answers.next; },
  });

  it("shows the held sticker in the same turn the VIN is accepted, while inventory is still being read", async () => {
    const t = setup({ backend: { delays: { inventory: 30 } } });
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    t.flow.submit(READY_VIN, "barcode");
    expect(t.flow.getState()).toMatchObject({ phase: "sticker", via: "held", steps: { inventory: "running", lookup: "skipped" }, sticker: { previewSvg: READY_SVG } });
    expect(t.calls.inventory).toBe(2);
    const v = await settle(t.flow, (x) => x.steps.inventory === "done");
    expect(v.phase).toBe("sticker");
    expect(v.marks!.inventory).toBeGreaterThanOrEqual(v.marks!.preview!);
    expect(v.trace.inventoryMs).not.toBeNull();
    expect(t.calls).toMatchObject({ lookup: 1, render: 0 });
  });

  it("replaces it only when inventory says the car is in stock, or matches more than once", async () => {
    const answers: { next: Awaited<ReturnType<InventoryPort["byVin"]>> } = { next: { status: "miss" } };
    const t = setup({ deps: { inventory: slowInventory(answers) } });
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    answers.next = { status: "in_stock", vehicle: { id: "v1", vin: READY_VIN, label: "2026 INFINITI QX60" } };
    t.flow.submit(READY_VIN, "typed");
    expect(t.flow.getState().phase).toBe("sticker");
    const stocked = await settle(t.flow, (x) => x.phase === "outcome");
    expect(stocked).toMatchObject({ outcome: { kind: "in_stock", vehicle: { id: "v1" } }, sticker: null, via: null });
    answers.next = { status: "ambiguous", count: 2 };
    t.flow.submit(READY_VIN, "typed");
    expect(await settle(t.flow, (x) => x.phase === "outcome")).toMatchObject({ outcome: { kind: "ambiguous_match", count: 2 }, sticker: null });
    expect(t.calls.lookup).toBe(1);
  });

  it("leaves it on screen when the inventory read fails or is refused", async () => {
    const answers: { next: Awaited<ReturnType<InventoryPort["byVin"]>> } = { next: { status: "miss" } };
    const t = setup({ deps: { inventory: slowInventory(answers) } });
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    for (const next of [{ status: "failed" }, { status: "unauthorized" }] as const) {
      answers.next = next;
      t.flow.submit(READY_VIN, "typed");
      const v = await settle(t.flow, (x) => x.steps.inventory === "failed");
      expect(v).toMatchObject({ phase: "sticker", via: "held", outcome: null, sticker: { previewSvg: READY_SVG } });
    }
    expect((await t.flow.pdf()).ok).toBe(true);
    expect(t.calls.lookup).toBe(1);
  });

  it("does not bring a sticker back when its enrichment lands after inventory took it off the screen", async () => {
    const answers: { next: Awaited<ReturnType<InventoryPort["byVin"]>> } = { next: { status: "miss" } };
    const t = setup({ backend: { delays: { enrich: 60 } }, deps: { inventory: slowInventory(answers, 10) } });
    t.flow.submit(DEFERRED_VIN, "typed");
    await enriched(t.flow);
    const key = { ...ME, vin: DEFERRED_VIN };
    t.store.put({ ...t.store.get(key)!, enrichment: { epa: "deferred", nhtsa: "complete" } });
    answers.next = { status: "in_stock", vehicle: { id: "v2", vin: DEFERRED_VIN, label: null } };
    t.flow.submit(DEFERRED_VIN, "typed");
    expect(t.flow.getState().phase).toBe("sticker");
    await settle(t.flow, (x) => x.phase === "outcome");
    await vi.waitFor(() => expect(t.calls.enrich).toBe(2));
    await new Promise((r) => setTimeout(r, 90));
    expect(t.flow.getState()).toMatchObject({ phase: "outcome", outcome: { kind: "in_stock" }, sticker: null });
  });

  it("still redraws a held session that has no drawing only after the inventory read", async () => {
    const storage = new MemoryStorage();
    const time = manualTime();
    const first = setup({ time, storage, store: createReuseStore({ storage, now: time.clock, maxSvgChars: 100 }) });
    first.flow.submit(READY_VIN, "typed");
    await done(first.flow);
    const reloaded = setup({ time, storage, store: createReuseStore({ storage, now: time.clock, maxSvgChars: 100 }), backend: { delays: { inventory: 20 } } });
    reloaded.flow.update({ instantVin: first.instantVin });
    reloaded.flow.submit(READY_VIN, "typed");
    expect(reloaded.flow.getState().phase).toBe("inventory");
    expect(await done(reloaded.flow)).toMatchObject({ phase: "sticker", via: "session" });
  });
});

describe("COR2-04: /scan and the Instant Sticker screen share one decode", () => {
  const scan = (t: ReturnType<typeof setup>, vin: string, over: { invoke?: Parameters<typeof scanLookup>[2] } = {}) => scanLookup(
    { userId: ME.userId, tenantId: ME.tenantId, storeId: STORE_A.id }, vin,
    over.invoke ?? ((body) => t.instantVin.call(body)),
    { store: t.store, registry: t.registry, clock: t.time.clock, timers: t.time.timers },
  );

  it("opens on the scanner what /scan decoded, and prints it from that session with no second lookup", async () => {
    resetInstantVinSwitch();
    const t = setup();
    const view = await scan(t, READY_VIN.toLowerCase());
    expect(view?.title).toBe("2026 INFINITI QX60 Luxe");
    expect(view?.imageSrc?.startsWith("data:image/svg+xml")).toBe(true);
    expect(t.calls.bodies[0]).toMatchObject({ vin: READY_VIN, tenant_id: ME.tenantId, store_id: STORE_A.id, want: "preview", request_id: expect.stringMatching(UUID) });
    expect(t.store.get({ ...ME, vin: READY_VIN })?.token).toBeTruthy();
    expect(markIn(t.storage)).toEqual([`${T0}|${STORE_A.id}`]);
    t.flow.submit(READY_VIN, "typed");
    const v = await done(t.flow);
    expect(v).toMatchObject({ phase: "sticker", via: "held", sticker: { previewSvg: READY_SVG } });
    expect((await t.flow.pdf()).ok).toBe(true);
    expect(kinds(t.calls.bodies)).toEqual(["lookup:preview", "session:pdf"]);
    expect(t.calls.decodes).toBe(1);
  });

  it("carries a session-less answer and its PDF across too, in the page's memory", async () => {
    resetInstantVinSwitch();
    const t = setup({ backend: { reuse: false } });
    await scan(t, READY_VIN);
    t.flow.submit(READY_VIN, "typed");
    expect(await done(t.flow)).toMatchObject({ via: "held", sticker: { token: null, eagerPdf: true } });
    expect((await t.flow.pdf()).ok).toBe(true);
    expect(t.calls.bodies).toHaveLength(1);
  });

  it("shows on /scan the copy the scanner already holds, and sends nothing", async () => {
    resetInstantVinSwitch();
    const t = setup();
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    const invoke = vi.fn();
    expect((await scan(t, READY_VIN, { invoke }))?.title).toBe("2026 INFINITI QX60 Luxe");
    expect(invoke).not.toHaveBeenCalled();
    expect(t.calls.lookup).toBe(1);
  });

  it("joins a lookup already on its way, in either direction", async () => {
    resetInstantVinSwitch();
    const t = setup({ backend: { delays: { lookup: 40 } } });
    t.flow.submit(READY_VIN, "typed");
    await settle(t.flow, (v) => v.phase === "lookup");
    const invoke = vi.fn();
    const [view] = await Promise.all([scan(t, READY_VIN, { invoke }), done(t.flow)]);
    expect(view?.title).toBe("2026 INFINITI QX60 Luxe");
    expect(invoke).not.toHaveBeenCalled();

    const pending = scan(t, PARTIAL_VIN);
    await vi.waitFor(() => expect(t.calls.lookup).toBe(2));
    t.flow.submit(PARTIAL_VIN, "typed");
    const [, joined] = await Promise.all([pending, done(t.flow)]);
    expect(joined).toMatchObject({ phase: "sticker", via: "joined" });
    expect(t.calls).toMatchObject({ lookup: 2, decodes: 2 });
  });

  it("sends nothing from /scan on its own for a VIN the page may already have bought", async () => {
    resetInstantVinSwitch();
    const t = setup();
    const server = ledgerServer(t, { lose: [1] });
    expect(await scan(t, READY_VIN, { invoke: (body) => server.port.call(body) })).toBeNull();
    expect(markIn(t.storage)[0]).toMatch(/\|sent\|/);
    const invoke = vi.fn();
    expect(await scan(t, READY_VIN, { invoke })).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
    // On the scanner the person asks, and it is the same request /scan sent.
    t.flow.update({ instantVin: server.port });
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    expect(idsOf(server.bodies)[1]).toBe(idsOf(server.bodies)[0]);
    expect(server.state.decodes).toBe(1);
  });

  it("asks nothing without a tenant, or for a store id it cannot read", async () => {
    resetInstantVinSwitch();
    const t = setup();
    const invoke = vi.fn();
    expect(await scanLookup({ userId: "u1", tenantId: null, storeId: null }, READY_VIN, invoke, { store: t.store, registry: t.registry })).toBeNull();
    expect(await scanLookup({ userId: "u1", tenantId: ME.tenantId, storeId: "not-a-store" }, READY_VIN, invoke, { store: t.store, registry: t.registry })).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("a VIN the provider's repeat window holds (already_decoded)", () => {
  it("says nothing was charged by this request and offers the confirmed second lookup", () => {
    const notice = describeRefusal("unavailable", "already_decoded", null);
    expect(notice).toMatchObject({ code: "already_decoded", offer: "repurchase", charged: "no", title: "This VIN was already bought for this rooftop" });
    expect(notice.body).toContain("Nothing was looked up and nothing was charged.");
    expect(notice.body).toContain("Looking it up again here is a second paid lookup.");
    // The same offer the ledger's own repeat answers make.
    expect(describeRefusal("unavailable", "recently_decoded", null).offer).toBe("repurchase");
  });
});
