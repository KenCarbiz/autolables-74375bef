import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createPageRegistry, InstantStickerFlow, type FlowDeps, type FlowView, type PageRegistry } from "./flow";
import type { InstantVinPort, InventoryPort, ScanIdentity } from "./contract";
import { createReuseStore, DECODED_KEY_PREFIX, REUSE_KEY_PREFIX, type ReuseStore } from "./sessionReuse";
import {
  DEFERRED_VIN, FIXTURE_STORES, fixtureBackend, LEDGER_VIN, NO_BUILD_VIN, PARTIAL_VIN, READY_VIN, SCENARIO_VINS, type FixtureBackendOptions,
} from "./fixtures/backend";
import { INSTANT_VIN_CONTRACT, type InstantVinRequest } from "@/lib/instantVin";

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

  it("shows a rescan from the held copy after the inventory check, with no request to instant-vin", async () => {
    const t = setup();
    t.flow.submit(READY_VIN, "typed");
    await done(t.flow);
    t.flow.submit(READY_VIN, "barcode");
    const v = await done(t.flow);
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
  it("waits out decode_in_flight, retries once with the same request id, then offers a confirmed repurchase", async () => {
    const t = setup();
    t.flow.submit(LEDGER_VIN, "typed");
    const waiting = await settle(t.flow, (v) => v.phase === "waiting");
    expect(waiting.wait).toEqual({ until: T0 + 1000, seconds: 1 });
    expect(waiting.outcome).toMatchObject({ kind: "notice", notice: { code: "decode_in_flight" } });
    t.time.advance(1000);
    const refused = await done(t.flow);
    expect(refused.outcome).toMatchObject({ kind: "notice", notice: { code: "recently_decoded", offer: "repurchase", charged: "maybe", reference: "unavailable / recently_decoded / claim_recently_decoded" } });
    const [first, second] = t.calls.bodies as Array<{ request_id: string }>;
    expect(second.request_id).toBe(first.request_id);
    t.flow.confirmRepurchase();
    const v = await done(t.flow);
    expect(v.phase).toBe("sticker");
    const third = t.calls.bodies[2] as { request_id: string; confirm_repurchase?: boolean };
    expect(third).toMatchObject({ vin: LEDGER_VIN, want: "preview", confirm_repurchase: true });
    expect(third.request_id).not.toBe(first.request_id);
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
    expect((await done(t.flow)).outcome).toMatchObject({ notice: { code: "network", charged: "maybe" } });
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
    ["no readable answer", { status: 502, data: "Bad gateway" }, "network"],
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
