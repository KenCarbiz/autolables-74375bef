// The standalone scan-to-sticker flow on the converged instant-vin/1 session
// contract, as a small controller the screen subscribes to. It holds no UI.
//
// One scan, in order:
//   1. the VIN's own facts (model year, manufacturer, check digit) and a frame
//      sized for the sticker, the moment the VIN is accepted;
//   2. the tenant's own inventory, read with the person's own access;
//   3. on a confirmed miss, ONE instant-vin lookup with want="preview";
//   4. if EPA or NHTSA came back "deferred", want="enrich" presenting the
//      session, and the sticker is redrawn in place;
//   5. PDF, print and share present the same session with want="pdf".
//
// Every request names the store the scan is for (store_id, STORE-CONTRACT.md),
// and everything kept about a VIN is kept per user, tenant, store and VIN.
//
// Purchases. A lookup without a session is the only request that can buy a
// decode, so:
//   - a lookup is never aborted with the screen; its answer is kept for the
//     next scan of the VIN even if the scan was cancelled or superseded;
//   - a rescan of a VIN this page already holds shows the held copy, and a
//     rescan while its lookup is still on the way joins that lookup;
//   - once this page has had a decode for a VIN, for any store of the dealer
//     group, a second sessionless lookup is sent only after the person
//     explicitly asks for a paid lookup;
//   - a failed PDF, enrichment or redraw never falls back to a lookup;
//   - each action of the person gets one request_id, reused when the same
//     request is sent again (the automatic in-flight retry, or a retry after
//     no answer came back at all).

import { CHECK_DIGIT_MESSAGE } from "@/lib/vinScan";
import {
  drawable, newRequestId, parseInstantVinAnswer, previewLookup, sessionRequest,
  type InstantVinAnswer, type InstantVinDataRevision, type InstantVinEnrichment, type InstantVinRequest,
  type InstantVinResult, type InstantVinSessionReuse, type InstantVinWant,
} from "@/lib/instantVin";
import type {
  AccessDenial, InstantStickerAccess, InstantVinPort, InventoryPort, InventoryResult, InventoryVehicleRef, ScanIdentity,
} from "./contract";
import { describeRefusal, clientNotice, type Notice } from "./notices";
import { parseEntry, pdfFromBase64, type EntrySource, type ParsedEntry } from "./orchestrate";
import { reuseExpiry, type ReuseKey, type ReuseRecord, type ReuseStore } from "./sessionReuse";
import { vinFacts, type VinFacts } from "./vinFacts";

export type FlowStep = "inventory" | "lookup" | "enrich";
export type StepState = "waiting" | "running" | "done" | "skipped" | "failed";

export interface FlowSticker {
  result: InstantVinResult;
  /** The server's preview_svg, unchanged; null when it drew nothing. */
  previewSvg: string | null;
  pages: number | null;
  dataRevision: InstantVinDataRevision | null;
  enrichment: InstantVinEnrichment | null;
  /** The decode session; null when the server issued none or it has ended. */
  token: string | null;
  /** Epoch ms on this device's clock; null without a session. */
  expiresAt: number | null;
  sessionReuse: InstantVinSessionReuse | null;
  /** The server put the PDF in its first answer because it could not issue a session. */
  eagerPdf: boolean;
  /** Bumped when enrichment redraws the sticker in place. */
  revision: number;
}

export type FlowVia = "lookup" | "joined" | "held" | "session";

export type FlowOutcome =
  | { kind: "unauthorized"; denial: AccessDenial | "inventory" | "no_tenant" }
  | { kind: "invalid_vin"; message: string }
  | { kind: "stock_miss"; stock: string; lookupConnected: boolean }
  | { kind: "in_stock"; vehicle: InventoryVehicleRef }
  | { kind: "ambiguous_match"; count: number }
  | { kind: "inventory_failed" }
  | { kind: "live_off" }
  /** instant-vin's own answer, or the client's when none could be read. */
  | { kind: "notice"; notice: Notice }
  /** This page already had a decode for the VIN and its session is gone: only an explicit paid lookup follows. */
  | { kind: "session_ended"; notice: Notice }
  /** kept: a lookup was already on its way; its answer opens on the next scan of the VIN. */
  | { kind: "cancelled"; kept: boolean };

export interface FlowTrace {
  inventoryCalls: number;
  lookupCalls: number;
  sessionCalls: number;
  inventoryMs: number | null;
  lookupMs: number | null;
  sessionMs: number | null;
  enrichMs: number | null;
  pdfMs: number | null;
}

export interface FlowMarks {
  /** performance.now() when the VIN was accepted. */
  start: number;
  inventory?: number;
  /** The preview's answer was in hand (paint is measured by the screen). */
  preview?: number;
  enriched?: number;
}

export interface FlowView {
  /** Bumped for every accepted scan, for keys and focus. */
  scan: number;
  vin: string | null;
  source: EntrySource | null;
  facts: VinFacts | null;
  phase: "idle" | "inventory" | "lookup" | "session" | "waiting" | "sticker" | "outcome";
  steps: Record<FlowStep, StepState>;
  sticker: FlowSticker | null;
  via: FlowVia | null;
  outcome: FlowOutcome | null;
  /** decode_in_flight: when the automatic retry goes out (epoch ms), and whether it still will. */
  wait: { until: number; seconds: number } | null;
  enrich: { status: "idle" | "running" | "done" | "failed" | "not_possible"; notice: Notice | null };
  pdf: { status: "idle" | "running" | "ready" | "failed"; notice: Notice | null };
  /** The person may confirm a repurchase (a role allowed to buy lookups). */
  canRepurchase: boolean;
  requestId: string | null;
  marks: FlowMarks | null;
  trace: FlowTrace;
}

export interface FlowDeps {
  identity: ScanIdentity | null;
  access: InstantStickerAccess;
  inventory: InventoryPort;
  instantVin: InstantVinPort;
  store: ReuseStore;
  /** False keeps every confirmed miss on this side (INSTANT_STICKER_FLAGS.liveProvider). */
  liveLookups: boolean;
  /** Roles allowed to make purchases: only they are offered confirm_repurchase. */
  canRepurchase: boolean;
  registry?: PageRegistry;
  /** Monotonic, for marks and timings. */
  now?: () => number;
  /** Wall clock, for session expiry. */
  clock?: () => number;
  requestId?: () => string;
  timers?: { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
}

export type PdfResult = { ok: true; bytes: Uint8Array } | { ok: false; notice: Notice };

interface Settled { answer: InstantVinAnswer | "thrown"; sentAt: number }

/**
 * What one page load knows across scans and screens: the lookups still on
 * their way, the VINs it has had a decode for, and PDFs the server sent with
 * a session-less first answer. Memory only, keyed by user, tenant, store and VIN.
 */
export interface PageRegistry {
  inflight: Map<string, Promise<Settled>>;
  /** By user, tenant and VIN (any store): the store the decode was for. */
  decoded: Map<string, string | null>;
  eagerPdf: Map<string, string>;
}

export const createPageRegistry = (): PageRegistry => ({ inflight: new Map(), decoded: new Map(), eagerPdf: new Map() });
const PAGE = createPageRegistry();
/** The registry for this page load. */
export const pageRegistry = (): PageRegistry => PAGE;

const keyText = (k: ReuseKey) => `${k.userId}:${k.tenantId}:${k.storeId ?? "-"}:${k.vin}`;
const keyFor = (identity: ScanIdentity, vin: string): ReuseKey => ({ userId: identity.userId, tenantId: identity.tenantId, storeId: identity.storeId, vin });
/** The dealer group's key for a VIN, across its stores: what the server's own duplicate check counts by. */
const groupText = (k: ReuseKey) => `${k.userId}:${k.tenantId}:${k.vin}`;
const emptyTrace = (): FlowTrace => ({ inventoryCalls: 0, lookupCalls: 0, sessionCalls: 0, inventoryMs: null, lookupMs: null, sessionMs: null, enrichMs: null, pdfMs: null });
const IDLE_STEPS: Record<FlowStep, StepState> = { inventory: "waiting", lookup: "waiting", enrich: "waiting" };

export const initialFlowView = (canRepurchase = false): FlowView => ({
  scan: 0, vin: null, source: null, facts: null, phase: "idle", steps: { ...IDLE_STEPS }, sticker: null, via: null, outcome: null,
  wait: null, enrich: { status: "idle", notice: null }, pdf: { status: "idle", notice: null }, canRepurchase, requestId: null,
  marks: null, trace: emptyTrace(),
});

const deferred = (e: InstantVinEnrichment | null | undefined): boolean => !!e && (e.epa === "deferred" || e.nhtsa === "deferred");

interface Run {
  id: number;
  parsed: ParsedEntry;
  source: EntrySource;
  vin: string | null;
  requestId: string;
  /** An answer (of any kind) came back for this run's own request. */
  answered: boolean;
  autoRetried: boolean;
  confirmRepurchase: boolean;
  relookup: boolean;
  abort: AbortController;
  timer: unknown;
}

export class InstantStickerFlow {
  private deps: FlowDeps;
  private view: FlowView;
  private listeners = new Set<() => void>();
  /** The scan the screen is showing while it is still working; null once it ended or was cancelled. */
  private run: Run | null = null;
  /** The last scan, for retry, repurchase and a new lookup. */
  private last: Run | null = null;
  private seq = 0;
  private pdfCache = new Map<string, Promise<PdfResult>>();
  private readonly registry: PageRegistry;
  private readonly now: () => number;
  private readonly clock: () => number;
  private readonly newId: () => string;
  private readonly timers: NonNullable<FlowDeps["timers"]>;

  constructor(deps: FlowDeps) {
    this.deps = deps;
    this.registry = deps.registry ?? PAGE;
    this.now = deps.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
    this.clock = deps.clock ?? (() => Date.now());
    this.newId = deps.requestId ?? newRequestId;
    this.timers = deps.timers ?? { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };
    this.view = initialFlowView(deps.canRepurchase);
  }

  // ---- subscription -------------------------------------------------------

  getState = (): FlowView => this.view;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  /** Access, flags and role may arrive after the screen; the identity may not change (a new flow is made for it). */
  update(deps: Partial<Omit<FlowDeps, "identity" | "registry">>): void {
    this.deps = { ...this.deps, ...deps };
    if (deps.canRepurchase !== undefined && deps.canRepurchase !== this.view.canRepurchase) this.set({ canRepurchase: deps.canRepurchase });
  }

  /** Stops the scan's own timers and reads. A lookup already sent is left to finish, and its answer is kept. */
  dispose(): void {
    this.stopRun();
    this.listeners.clear();
  }

  private set(patch: Partial<FlowView>): void {
    this.view = { ...this.view, ...patch };
    for (const fn of [...this.listeners]) fn();
  }

  private live(run: Run): boolean {
    return this.run === run;
  }

  /** Updates the screen for a scan that is still the one on screen (running, or showing its sticker). */
  private step(run: Run, steps: Partial<Record<FlowStep, StepState>>, patch: Partial<FlowView> = {}): void {
    if (this.last !== run) return;
    this.set({ ...patch, steps: { ...this.view.steps, ...steps } });
  }

  private trace(patch: Partial<FlowTrace>): void {
    this.set({ trace: { ...this.view.trace, ...patch } });
  }

  private busy(): boolean {
    return this.view.phase === "inventory" || this.view.phase === "lookup" || this.view.phase === "session" || this.view.phase === "waiting";
  }

  // ---- the person's actions -----------------------------------------------

  /** A scan, an OCR read the person confirmed, or a typed entry. */
  submit(raw: string, source: EntrySource): void {
    const parsed = parseEntry(raw, source);
    // The same VIN already on its way (a 17th keystroke, an echo, a double tap) starts nothing new.
    if (parsed.kind === "vin" && this.run?.vin === parsed.vin && this.busy()) return;
    void this.begin(parsed, source, this.newId(), {});
  }

  /** Try again after a failure. The same request_id when no answer came back; a new one otherwise. */
  retry(): void {
    const last = this.last;
    if (!last || this.busy()) return;
    const sameRequest = !last.answered;
    void this.begin(last.parsed, last.source, sameRequest ? last.requestId : this.newId(), {});
  }

  /** After the person explicitly agreed to buy a decode the ledger says was bought recently or may have been charged. */
  confirmRepurchase(): void {
    const last = this.last;
    const o = this.view.outcome;
    if (!last || !this.deps.canRepurchase || o?.kind !== "notice" || o.notice.offer !== "repurchase") return;
    void this.begin(last.parsed, last.source, this.newId(), { confirmRepurchase: true });
  }

  /** After the person explicitly agreed to a new paid lookup because the decode session ended. */
  relookup(): void {
    const last = this.last;
    if (!last || this.busy() || last.parsed.kind !== "vin") return;
    void this.begin(last.parsed, last.source, this.newId(), { relookup: true });
  }

  cancel(): void {
    const run = this.run;
    if (!run) return;
    const key = run.vin && this.deps.identity ? keyText(keyFor(this.deps.identity, run.vin)) : null;
    this.stopRun();
    this.set({ phase: "outcome", wait: null, outcome: { kind: "cancelled", kept: !!key && this.registry.inflight.has(key) } });
  }

  // ---- one scan ------------------------------------------------------------

  private stopRun(): void {
    const run = this.run;
    this.run = null;
    if (!run) return;
    run.abort.abort();
    if (run.timer !== undefined) this.timers.clear(run.timer);
    run.timer = undefined;
  }

  private finish(run: Run, outcome: FlowOutcome): void {
    if (!this.live(run)) return;
    this.run = null;
    this.set({ phase: "outcome", outcome, wait: null });
  }

  private async begin(parsed: ParsedEntry, source: EntrySource, requestId: string, opts: { confirmRepurchase?: boolean; relookup?: boolean }): Promise<void> {
    this.stopRun();
    const vin = parsed.kind === "vin" ? parsed.vin : null;
    const run: Run = {
      id: ++this.seq, parsed, source, vin, requestId, answered: false, autoRetried: false,
      confirmRepurchase: opts.confirmRepurchase === true, relookup: opts.relookup === true, abort: new AbortController(), timer: undefined,
    };
    this.run = run;
    this.last = run;
    const start = this.now();
    this.set({
      ...initialFlowView(this.deps.canRepurchase), scan: this.seq, vin, source, requestId,
      facts: vin ? vinFacts(vin) : null, marks: { start },
      phase: vin || parsed.kind === "stock" ? "inventory" : "outcome",
    });

    if (this.deps.access.denial) return this.finish(run, { kind: "unauthorized", denial: this.deps.access.denial });
    if (parsed.kind === "invalid") return this.finish(run, { kind: "invalid_vin", message: parsed.message });
    const identity = this.deps.identity;
    if (!identity) return this.finish(run, { kind: "unauthorized", denial: "no_tenant" });

    if (parsed.kind === "stock") {
      const by = this.deps.inventory.byStockNumber?.bind(this.deps.inventory);
      if (!by) return this.finish(run, { kind: "stock_miss", stock: parsed.stock, lookupConnected: false });
      const found = await this.readInventory(run, () => by(parsed.stock, { signal: run.abort.signal }));
      if (!this.live(run)) return;
      return this.finish(run, this.fromInventory(found) ?? { kind: "stock_miss", stock: parsed.stock, lookupConnected: true });
    }

    const v = parsed.vin;
    this.step(run, { inventory: "running" });
    const found = await this.readInventory(run, () => this.deps.inventory.byVin(v, { signal: run.abort.signal }));
    if (!this.live(run)) return;
    const settled = this.fromInventory(found);
    this.step(run, { inventory: settled ? "failed" : "done" }, { marks: { ...this.view.marks!, inventory: this.now() } });
    if (settled) return this.finish(run, settled);
    await this.afterMiss(run, identity, v);
  }

  private async readInventory(run: Run, call: () => Promise<InventoryResult>): Promise<InventoryResult> {
    const started = this.now();
    this.trace({ inventoryCalls: this.view.trace.inventoryCalls + 1 });
    try {
      return await call();
    } catch {
      return { status: "failed" };
    } finally {
      if (this.live(run)) this.trace({ inventoryMs: this.now() - started });
    }
  }

  private fromInventory(r: InventoryResult): FlowOutcome | null {
    if (r.status === "in_stock") return { kind: "in_stock", vehicle: r.vehicle };
    if (r.status === "ambiguous") return { kind: "ambiguous_match", count: r.count };
    if (r.status === "failed") return { kind: "inventory_failed" };
    if (r.status === "unauthorized") return { kind: "unauthorized", denial: "inventory" };
    return null;
  }

  private async afterMiss(run: Run, identity: ScanIdentity, vin: string): Promise<void> {
    const key = keyFor(identity, vin);
    const k = keyText(key);

    // A copy this page holds is shown at once. A held session without its drawing is redrawn from the session.
    const held = run.confirmRepurchase || run.relookup ? null : this.deps.store.get(key);
    if (held) {
      const redraw = !!held.token && !held.previewSvg && (held.result.state === "complete" || held.result.state === "partial");
      if (!redraw) return this.showSticker(run, this.fromRecord(held, k), "held");
      return this.redrawFromSession(run, key, held);
    }

    // A lookup for this VIN still on its way (a rescan, or a scan that was cancelled): wait for it.
    const pending = run.confirmRepurchase || run.relookup ? undefined : this.registry.inflight.get(k);
    if (pending) {
      this.step(run, { lookup: "running" }, { phase: "lookup" });
      const settled = await pending;
      if (!this.live(run)) return;
      return this.onLookupAnswer(run, identity, vin, settled, "joined");
    }

    if (!this.deps.liveLookups) return this.finish(run, { kind: "live_off" });
    const g = groupText(key);
    const mark = this.registry.decoded.has(g) ? { storeId: this.registry.decoded.get(g) ?? null } : this.deps.store.decodedAt?.(key) ?? null;
    if (mark && !run.confirmRepurchase && !run.relookup) {
      const elsewhere = (mark.storeId ?? null) !== (key.storeId ?? null);
      return this.finish(run, { kind: "session_ended", notice: elsewhere ? clientNotice("decoded_other_store") : describeRefusal("unavailable", "session_expired", null) });
    }
    await this.lookup(run, identity, vin);
  }

  private async lookup(run: Run, identity: ScanIdentity, vin: string): Promise<void> {
    const key = keyFor(identity, vin);
    const body = previewLookup(vin, identity.tenantId, { requestId: run.requestId, confirmRepurchase: run.confirmRepurchase, storeId: identity.storeId });
    this.step(run, { lookup: "running" }, { phase: "lookup", wait: null });
    const started = this.now();
    this.trace({ lookupCalls: this.view.trace.lookupCalls + 1 });
    const settled = await this.startLookup(key, body);
    if (!this.live(run)) return;
    this.trace({ lookupMs: this.now() - started });
    await this.onLookupAnswer(run, identity, vin, settled, "lookup");
  }

  /** The one request that can buy a decode. It is not tied to the screen: its answer is kept whatever the screen does next. */
  private startLookup(key: ReuseKey, body: InstantVinRequest): Promise<Settled> {
    const k = keyText(key);
    const sentAt = this.clock();
    const store = this.deps.store;
    const registry = this.registry;
    const vin = key.vin;
    const p: Promise<Settled> = this.deps.instantVin.call(body, {})
      .then((wire) => parseInstantVinAnswer(wire, { mode: "lookup", vin, now: this.clock(), storeId: key.storeId }))
      .catch((): "thrown" => "thrown")
      .then((answer) => {
        if (answer !== "thrown" && answer.kind === "result") {
          registry.decoded.set(groupText(key), key.storeId);
          store.markDecoded?.(key, sentAt);
          store.put(this.recordOf(key, answer, sentAt, null));
          if (!answer.reuse?.token && answer.sticker?.pdfBase64) registry.eagerPdf.set(k, answer.sticker.pdfBase64);
        }
        return { answer, sentAt };
      })
      .finally(() => { if (registry.inflight.get(k) === p) registry.inflight.delete(k); });
    registry.inflight.set(k, p);
    return p;
  }

  private async onLookupAnswer(run: Run, identity: ScanIdentity, vin: string, settled: Settled, via: FlowVia): Promise<void> {
    const { answer } = settled;
    const key = keyFor(identity, vin);
    if (answer === "thrown") {
      this.step(run, { lookup: "failed" });
      return this.finish(run, { kind: "notice", notice: clientNotice("network") });
    }
    if (via === "lookup") run.answered = true;
    if (answer.kind === "broken") {
      this.step(run, { lookup: "failed" });
      return this.finish(run, { kind: "notice", notice: clientNotice(answer.why === "no_answer" ? "network" : answer.why) });
    }
    if (answer.kind === "result") {
      this.step(run, { lookup: "done" });
      const record = this.deps.store.get(key) ?? this.recordOf(key, answer, settled.sentAt, null);
      return this.showSticker(run, this.fromRecord(record, keyText(key)), via);
    }

    const notice = describeRefusal(answer.state, answer.reason, answer.detail);
    if (answer.reason === "decode_in_flight" && !run.autoRetried) {
      // One automatic retry, with the same request_id, once the ledger's wait is over. The lookup step stays in progress.
      run.autoRetried = true;
      const ms = Math.max(250, answer.retryAfterMs ?? (answer.retryAfterSeconds ?? 2) * 1000);
      const until = this.clock() + ms;
      this.set({ phase: "waiting", outcome: { kind: "notice", notice }, wait: { until, seconds: Math.ceil(ms / 1000) } });
      run.timer = this.timers.set(() => {
        run.timer = undefined;
        if (!this.live(run)) return;
        void this.lookup(run, identity, vin);
      }, ms);
      return;
    }
    this.step(run, { lookup: "failed" });
    if (answer.reason === "decode_in_flight") {
      return this.finish(run, { kind: "notice", notice: { ...notice, body: "It was asked again once and is still running on another scan. Try again in a moment." } });
    }
    return this.finish(run, { kind: "notice", notice });
  }

  private async redrawFromSession(run: Run, key: ReuseKey, held: ReuseRecord): Promise<void> {
    const vin = key.vin;
    this.step(run, { lookup: "running" }, { phase: "session" });
    const a = await this.sessionCall(run, vin, held.token!, "preview");
    if (!this.live(run)) return;
    if (a === "thrown") { this.step(run, { lookup: "failed" }); return this.finish(run, { kind: "notice", notice: clientNotice("network") }); }
    if (a.kind === "result") {
      this.step(run, { lookup: "done" });
      const record = this.mergeSession(key, held, a);
      return this.showSticker(run, this.fromRecord(record, keyText(key)), "session");
    }
    this.step(run, { lookup: "failed" });
    if (a.kind === "refusal" && a.reason.startsWith("session_")) {
      // The copy holds no drawing and the server will not draw it again: it goes, and only an explicit lookup follows.
      this.deps.store.drop(key);
      return this.finish(run, { kind: "session_ended", notice: describeRefusal(a.state, a.reason, a.detail) });
    }
    return this.finish(run, { kind: "notice", notice: a.kind === "refusal" ? describeRefusal(a.state, a.reason, a.detail) : clientNotice(a.why === "no_answer" ? "network" : a.why) });
  }

  private async sessionCall(run: Run | null, vin: string, token: string, want: InstantVinWant): Promise<InstantVinAnswer | "thrown"> {
    const identity = this.deps.identity!;
    this.trace({ sessionCalls: this.view.trace.sessionCalls + 1 });
    const started = this.now();
    try {
      const wire = await this.deps.instantVin.call(sessionRequest(vin, identity.tenantId, token, want, identity.storeId), run ? { signal: run.abort.signal } : {});
      return parseInstantVinAnswer(wire, { mode: "render", vin, now: this.clock(), storeId: identity.storeId });
    } catch {
      return "thrown";
    } finally {
      const ms = this.now() - started;
      if (want === "pdf") this.trace({ pdfMs: ms });
      else if (want === "enrich") this.trace({ enrichMs: ms });
      else this.trace({ sessionMs: ms });
    }
  }

  // ---- the sticker on screen ----------------------------------------------

  private recordOf(key: ReuseKey, a: Extract<InstantVinAnswer, { kind: "result" }>, sentAt: number, prior: ReuseRecord | null): ReuseRecord {
    const token = a.reuse?.token ?? null;
    const sameSession = !!prior?.token && !!token && (prior.token === token || a.sessionReuse === "reused");
    const expiresAt = sameSession ? prior!.expiresAt : reuseExpiry(token, a.reuse?.expiresAt ?? null, sentAt, a.result.generated_at);
    return {
      v: 2, userId: key.userId, tenantId: key.tenantId, storeId: key.storeId, vin: key.vin, token, expiresAt, storedAt: this.clock(),
      dataRevision: a.dataRevision ?? prior?.dataRevision ?? null, result: a.result,
      previewSvg: drawable(a) ? a.sticker!.previewSvg : prior?.previewSvg ?? null,
      pages: a.sticker?.pages ?? prior?.pages ?? null,
      enrichment: a.enrichment ?? prior?.enrichment ?? null,
      sessionReuse: a.sessionReuse ?? prior?.sessionReuse ?? null,
    };
  }

  private mergeSession(key: ReuseKey, prior: ReuseRecord, a: Extract<InstantVinAnswer, { kind: "result" }>): ReuseRecord {
    const record = this.recordOf(key, a, this.clock(), prior);
    this.deps.store.put(record);
    return record;
  }

  private fromRecord(r: ReuseRecord, k: string): FlowSticker {
    return {
      result: r.result, previewSvg: r.previewSvg, pages: r.pages, dataRevision: r.dataRevision, enrichment: r.enrichment ?? null,
      token: r.token, expiresAt: r.token ? r.expiresAt : null, sessionReuse: r.sessionReuse ?? null,
      eagerPdf: !r.token && this.registry.eagerPdf.has(k), revision: 0,
    };
  }

  private showSticker(run: Run, sticker: FlowSticker, via: FlowVia): void {
    if (!this.live(run)) return;
    this.run = null;
    this.set({
      phase: "sticker", sticker, via, outcome: null, wait: null,
      steps: { ...this.view.steps, lookup: via === "held" ? "skipped" : "done" },
      marks: { ...this.view.marks!, preview: this.now() },
    });
    void this.enrichIfDeferred(run, sticker);
  }

  private async enrichIfDeferred(run: Run, sticker: FlowSticker): Promise<void> {
    if (!deferred(sticker.enrichment)) {
      this.step(run, { enrich: "skipped" });
      return;
    }
    const identity = this.deps.identity!;
    const key = keyFor(identity, sticker.result.vin.toUpperCase());
    if (!sticker.token || (sticker.expiresAt !== null && sticker.expiresAt <= this.clock())) {
      this.step(run, { enrich: "failed" }, { enrich: { status: "not_possible", notice: describeRefusal("unavailable", sticker.token ? "session_expired" : "session_unconfigured", null) } });
      return;
    }
    this.step(run, { enrich: "running" }, { enrich: { status: "running", notice: null } });
    // Enrichment buys nothing, and its answer is kept even if the screen moves on.
    const a = await this.sessionCall(null, key.vin, sticker.token, "enrich");
    const prior = this.deps.store.get(key);
    if (a !== "thrown" && a.kind === "result" && prior) {
      const record = this.mergeSession(key, prior, a);
      if (this.last !== run) return;
      const next: FlowSticker = { ...this.fromRecord(record, keyText(key)), revision: sticker.revision + 1 };
      const still = deferred(next.enrichment);
      this.step(run, { enrich: still ? "failed" : "done" }, {
        sticker: next,
        enrich: { status: still ? "failed" : "done", notice: still ? clientNotice("enrich_still_deferred") : null },
        marks: { ...this.view.marks!, enriched: this.now() },
      });
      return;
    }
    if (this.last !== run) return;
    if (a !== "thrown" && a.kind === "refusal" && a.reason.startsWith("session_")) this.endSession(key);
    const notice = a === "thrown" ? clientNotice("network") : a.kind === "refusal" ? describeRefusal(a.state, a.reason, a.detail) : clientNotice(a.kind === "broken" && a.why !== "no_answer" ? a.why : "network");
    this.step(run, { enrich: "failed" }, { enrich: { status: "failed", notice } });
  }

  /** The held session is gone (the server refused it): the drawing stays, the token goes. */
  private endSession(key: ReuseKey): void {
    this.deps.store.forgetToken(key);
    const s = this.view.sticker;
    if (s && s.result.vin.toUpperCase() === key.vin) this.set({ sticker: { ...s, token: null, expiresAt: null } });
  }

  /**
   * The server's PDF of the sticker on screen: the held session with want="pdf",
   * fetched once per drawing and shared by download, print and share. Without a
   * session, the PDF the server sent with its first answer. Never a lookup.
   */
  pdf(): Promise<PdfResult> {
    const s = this.view.sticker;
    const identity = this.deps.identity;
    if (!s || !identity) return Promise.resolve({ ok: false, notice: clientNotice("no_session_pdf") });
    const vin = s.result.vin.toUpperCase();
    const key = keyFor(identity, vin);
    const k = keyText(key);
    if (!s.token) {
      const eager = this.registry.eagerPdf.get(k);
      if (eager) {
        const got = pdfFromBase64(eager);
        if (got.ok) return Promise.resolve({ ok: true, bytes: got.bytes });
        const notice = clientNotice("pdf_malformed");
        this.set({ pdf: { status: "failed", notice } });
        return Promise.resolve({ ok: false, notice });
      }
      const notice = clientNotice(s.previewSvg ? "no_session_pdf" : "no_pdf");
      this.set({ pdf: { status: "failed", notice } });
      return Promise.resolve({ ok: false, notice });
    }
    if (s.expiresAt !== null && s.expiresAt <= this.clock()) {
      const notice = describeRefusal("unavailable", "session_expired", null);
      this.endSession(key);
      this.set({ pdf: { status: "failed", notice } });
      return Promise.resolve({ ok: false, notice });
    }
    const cacheKey = `${k}|${s.token}|${s.revision}`;
    const held = this.pdfCache.get(cacheKey);
    if (held) return held;
    this.set({ pdf: { status: "running", notice: null } });
    const p = (async (): Promise<PdfResult> => {
      const a = await this.sessionCall(null, vin, s.token!, "pdf");
      let out: PdfResult;
      if (a === "thrown") out = { ok: false, notice: clientNotice("network") };
      else if (a.kind === "result") {
        const got = a.sticker?.pdfBase64 && a.result.vin.toUpperCase() === vin ? pdfFromBase64(a.sticker.pdfBase64) : null;
        out = !got ? { ok: false, notice: clientNotice("no_pdf") } : got.ok ? { ok: true, bytes: got.bytes } : { ok: false, notice: clientNotice("pdf_malformed") };
      } else if (a.kind === "refusal") {
        if (a.reason.startsWith("session_")) this.endSession(key);
        out = { ok: false, notice: describeRefusal(a.state, a.reason, a.detail) };
      } else out = { ok: false, notice: clientNotice(a.why === "no_answer" ? "network" : a.why) };
      // A failure is not kept, so the next tap asks the session again (never a lookup).
      if (!out.ok) this.pdfCache.delete(cacheKey);
      const now = this.view.sticker;
      if (now && now.result.vin.toUpperCase() === vin) this.set({ pdf: out.ok ? { status: "ready", notice: null } : { status: "failed", notice: out.notice } });
      return out;
    })();
    this.pdfCache.set(cacheKey, p);
    return p;
  }
}

export { CHECK_DIGIT_MESSAGE };
