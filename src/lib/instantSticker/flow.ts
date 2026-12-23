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
//     next scan of the VIN even if the scan was cancelled or superseded, or
//     the screen stopped waiting for it;
//   - a rescan of a VIN this page already holds shows the held copy, and a
//     rescan while its lookup is still on the way joins that lookup, whichever
//     screen of the page sent it (/scan keeps its lookups here too);
//   - a lookup counts as possibly bought from the moment it is sent until an
//     answer says otherwise. While it is unanswered, asking again for the same
//     store sends the same request_id, which the claims ledger answers for
//     that request and never as a new purchase;
//   - once this page has had a decode for a VIN, or has sent a lookup that may
//     have bought one, for any store of the dealer group, a new sessionless
//     lookup is sent only after the person explicitly asks for a paid lookup;
//   - a failed PDF, enrichment or redraw never falls back to a lookup;
//   - a request_id is sent again only for a request no answer came back for.
//     Every new question gets a new one, the automatic retry after
//     decode_in_flight included: the ledger replays what it first answered a
//     request_id, so the same id could only come back as duplicate_request.

import { CHECK_DIGIT_MESSAGE } from "@/lib/vinScan";
import {
  askInstantVin, drawable, INSTANT_VIN_CONTRACT, newRequestId, normalizeStoreId, parseInstantVinAnswer, previewLookup, readInstantVin, sessionRequest,
  type InstantVinAnswer, type InstantVinDataRevision, type InstantVinEnrichment, type InstantVinInvoke, type InstantVinLookupRequest,
  type InstantVinResult, type InstantVinSessionReuse, type InstantVinTransport, type InstantVinView, type InstantVinWant, type InstantVinWireAnswer,
} from "@/lib/instantVin";
import type {
  AccessDenial, InstantStickerAccess, InstantVinPort, InventoryPort, InventoryResult, InventoryVehicleRef, ScanIdentity,
} from "./contract";
import { describeRefusal, clientNotice, lostAnswerNotice, type Notice } from "./notices";
import { parseEntry, pdfFromBase64, type EntrySource, type ParsedEntry } from "./orchestrate";
import { pageReuseStore, reuseExpiry, type DecodedMark, type ReuseKey, type ReuseRecord, type ReuseStore } from "./sessionReuse";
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
  /** This page already had a decode for the VIN, or sent a lookup that may have bought one, and holds no copy to show: only an explicit paid lookup follows. */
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
  /** How long a lookup's answer is waited for; LOOKUP_TIMEOUT_MS unless a test shortens it. */
  lookupTimeoutMs?: number;
}

export type PdfResult = { ok: true; bytes: Uint8Array } | { ok: false; notice: Notice };

/** The browser waits this long for a lookup's answer: past the server's own 6.5 s deadline and a sister app's 9 s. */
export const LOOKUP_TIMEOUT_MS = 15_000;

/** thrown: the request failed before any answer. timeout: none came inside LOOKUP_TIMEOUT_MS. Either way it may have been bought. */
export type Unanswered = "thrown" | "timeout";

export interface Settled {
  answer: InstantVinAnswer | Unanswered;
  sentAt: number;
  /** Where the page stood with this VIN before the request went out. */
  prior: DecodedMark | null;
}

/**
 * What one page load knows across scans and screens: the lookups still on
 * their way, where it stands with a paid lookup of each VIN, and PDFs the
 * server sent with a session-less first answer. Memory only, keyed by user,
 * tenant, store and VIN.
 */
export interface PageRegistry {
  inflight: Map<string, Promise<Settled>>;
  /** By user, tenant and VIN (any store): the page's mark for the VIN, from the moment a lookup is sent. */
  decoded: Map<string, DecodedMark>;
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

/** A held session whose drawing was not kept (too large for the tab's storage): the session draws it again, which buys nothing. */
const needsRedraw = (r: ReuseRecord): boolean => !!r.token && !r.previewSvg && (r.result.state === "complete" || r.result.state === "partial");

type Timers = { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

// ---- the one request that can buy a decode ---------------------------------

export interface LookupDeps {
  call: InstantVinTransport;
  store: ReuseStore;
  registry: PageRegistry;
  /** Wall clock. */
  clock: () => number;
  timers?: Timers;
  timeoutMs?: number;
}

const markFor = (d: Pick<LookupDeps, "store" | "registry">, key: ReuseKey): DecodedMark | null =>
  d.registry.decoded.get(groupText(key)) ?? d.store.decodedAt?.(key) ?? null;

const setMark = (d: Pick<LookupDeps, "store" | "registry">, key: ReuseKey, mark: DecodedMark | null): void => {
  if (mark) d.registry.decoded.set(groupText(key), mark);
  else d.registry.decoded.delete(groupText(key));
  d.store.setMark?.(key, mark);
};

const recordFrom = (key: ReuseKey, a: Extract<InstantVinAnswer, { kind: "result" }>, sentAt: number, prior: ReuseRecord | null, now: number): ReuseRecord => {
  const token = a.reuse?.token ?? null;
  const sameSession = !!prior?.token && !!token && (prior.token === token || a.sessionReuse === "reused");
  const expiresAt = sameSession ? prior!.expiresAt : reuseExpiry(token, a.reuse?.expiresAt ?? null, sentAt, a.result.generated_at);
  return {
    v: 2, userId: key.userId, tenantId: key.tenantId, storeId: key.storeId, vin: key.vin, token, expiresAt, storedAt: now,
    dataRevision: a.dataRevision ?? prior?.dataRevision ?? null, result: a.result,
    previewSvg: drawable(a) ? a.sticker!.previewSvg : prior?.previewSvg ?? null,
    pages: a.sticker?.pages ?? prior?.pages ?? null,
    enrichment: a.enrichment ?? prior?.enrichment ?? null,
    sessionReuse: a.sessionReuse ?? prior?.sessionReuse ?? null,
  };
};

/**
 * The page's mark once a lookup has an answer that is not a sticker. "keep"
 * leaves it as sent: nothing readable came back, so the lookup may have been
 * bought. A readable refusal means the ledger knows how the request ended and
 * answers the next one itself, so the mark goes back to what it was, except:
 *   - recently_decoded or charge_uncertain after a lookup from this page that
 *     was never answered: that lookup was bought, or may have been, and its
 *     sticker never arrived (lost);
 *   - the unanswered request itself, asked again and refused for any other
 *     reason: nothing came of it, and the next lookup is a new request.
 */
function markAfter(answer: InstantVinAnswer | "thrown", prior: DecodedMark | null, requestId: string | null): DecodedMark | null | "keep" {
  if (answer === "thrown") return "keep";
  if (answer.kind === "broken") return answer.why === "not_deployed" ? prior : "keep";
  if (answer.kind !== "refusal") return "keep";
  if (answer.reason === "recently_decoded" || answer.reason === "charge_uncertain") {
    return prior && prior.state !== "decoded" ? { at: prior.at, storeId: prior.storeId, state: "lost", requestId: null } : prior;
  }
  if (answer.reason === "decode_in_flight") return prior;
  const sameRequest = prior?.state === "sent" && !!requestId && prior.requestId === requestId;
  return sameRequest ? null : prior;
}

/**
 * Sends a sessionless lookup and keeps what comes of it for the whole page:
 * the mark that it was sent (before any answer), the lookup itself for a
 * rescan to join, and the answer's copy. It is not tied to a screen. The
 * promise settles after timeoutMs at the latest, so nothing waits on a
 * connection that never answers; the request is left to finish, and a late
 * answer is still kept.
 */
export function sendLookup(d: LookupDeps, key: ReuseKey, body: InstantVinLookupRequest): Promise<Settled> {
  const k = keyText(key);
  const sentAt = d.clock();
  const timers = d.timers ?? realTimers;
  const requestId = body.request_id ?? null;
  const prior = markFor(d, key);
  setMark(d, key, { at: sentAt, storeId: key.storeId, state: "sent", requestId });
  // Another lookup of the VIN may have been sent since; only the newest one's answer moves the mark.
  const mine = () => {
    const m = markFor(d, key);
    return !!m && m.state === "sent" && m.at === sentAt && m.requestId === requestId;
  };
  // A transport that throws instead of rejecting is a request that failed too; the mark is already set.
  let sent: Promise<InstantVinWireAnswer>;
  try {
    sent = d.call(body, {});
  } catch (e) {
    sent = Promise.reject(e);
  }
  const answered: Promise<InstantVinAnswer | "thrown"> = sent
    .then((wire) => parseInstantVinAnswer(wire, { mode: "lookup", vin: key.vin, now: d.clock(), storeId: key.storeId }))
    .catch((): "thrown" => "thrown")
    .then((answer) => {
      if (answer !== "thrown" && answer.kind === "result") {
        setMark(d, key, { at: sentAt, storeId: key.storeId, state: "decoded", requestId: null });
        d.store.put(recordFrom(key, answer, sentAt, null, d.clock()));
        if (!answer.reuse?.token && answer.sticker?.pdfBase64) d.registry.eagerPdf.set(k, answer.sticker.pdfBase64);
      } else if (mine()) {
        const next = markAfter(answer, prior, requestId);
        if (next !== "keep") setMark(d, key, next);
      }
      return answer;
    });
  let timer: unknown;
  const late = new Promise<"timeout">((resolve) => { timer = timers.set(() => resolve("timeout"), d.timeoutMs ?? LOOKUP_TIMEOUT_MS); });
  const p: Promise<Settled> = Promise.race([answered, late])
    .then((answer) => { timers.clear(timer); return { answer, sentAt, prior }; })
    .finally(() => { if (d.registry.inflight.get(k) === p) d.registry.inflight.delete(k); });
  d.registry.inflight.set(k, p);
  return p;
}

/**
 * /scan's instant read-out, through the page's own lookups. /scan asks
 * instant-vin for the same decode the Instant Sticker screen would, so it
 * shows a copy the page already holds, waits for a lookup already on its way,
 * and sends its own through sendLookup: the decode it buys is then held under
 * the same user, tenant, store and VIN, and opens on /instant-sticker (to
 * print, download or share) with no second lookup. /scan asks on its own, on
 * the 17th character, so where the page has already had a decode for the VIN
 * or sent a lookup that may have bought one, and holds no copy, it sends
 * nothing: a new paid lookup needs the person's say-so on the scan screen.
 */
export async function scanLookup(
  identity: { userId: string; tenantId: string | null | undefined; storeId: string | null },
  vin: string,
  invoke: InstantVinInvoke,
  deps: Partial<Omit<LookupDeps, "call">> = {},
): Promise<InstantVinView | null> {
  const tenantId = identity.tenantId;
  if (!tenantId) return null;
  const storeId = identity.storeId === null ? null : normalizeStoreId(identity.storeId);
  if (identity.storeId !== null && !storeId) return null;
  const key: ReuseKey = { userId: identity.userId, tenantId, storeId, vin: vin.toUpperCase() };
  const d = { store: deps.store ?? pageReuseStore(), registry: deps.registry ?? PAGE, clock: deps.clock ?? (() => Date.now()), timers: deps.timers, timeoutMs: deps.timeoutMs };
  const held = (): InstantVinView | null => {
    const r = d.store.get(key);
    return r ? readInstantVin({ contract: INSTANT_VIN_CONTRACT, state: r.result.state, result: r.result, sticker: { preview_svg: r.previewSvg } }, key.vin) : null;
  };
  const copy = held();
  if (copy) return copy;
  const pending = d.registry.inflight.get(keyText(key));
  if (pending) {
    await pending;
    return held();
  }
  if (markFor(d, key)) return null;
  return askInstantVin(key.vin, tenantId, async (body) => {
    const got: { wire: InstantVinWireAnswer | null } = { wire: null };
    await sendLookup({ ...d, call: async () => (got.wire = await invoke(body)) }, key, body);
    if (!got.wire) throw new Error("instant_vin_unanswered");
    return got.wire;
  }, { storeId });
}

interface Run {
  id: number;
  parsed: ParsedEntry;
  source: EntrySource;
  vin: string | null;
  requestId: string;
  /** A readable answer (a sticker or a refusal) came back for this run's own request. */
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
  private readonly timers: Timers;

  constructor(deps: FlowDeps) {
    this.deps = deps;
    this.registry = deps.registry ?? PAGE;
    this.now = deps.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
    this.clock = deps.clock ?? (() => Date.now());
    this.newId = deps.requestId ?? newRequestId;
    this.timers = deps.timers ?? realTimers;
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
    this.last?.abort.abort();
    this.listeners.clear();
  }

  private set(patch: Partial<FlowView>): void {
    this.view = { ...this.view, ...patch };
    for (const fn of [...this.listeners]) fn();
  }

  private live(run: Run): boolean {
    return this.run === run;
  }

  /** The scan's sticker is the one on screen. */
  private showing(run: Run): boolean {
    return this.last === run && this.view.phase === "sticker";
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

  /** Try again after a failure. The same request_id when no readable answer came back; a new one otherwise. */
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
    // The scan before this one may still be reading inventory behind a sticker it already showed.
    this.last?.abort.abort();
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
    const key = keyFor(identity, v);
    this.step(run, { inventory: "running" });
    // The inventory read and the look for a held copy start together. A held copy is painted at once,
    // with no wait on the network, and comes off the screen only if inventory says the car is in stock.
    const reading = this.readInventory(run, () => this.deps.inventory.byVin(v, { signal: run.abort.signal }));
    const held = run.confirmRepurchase || run.relookup ? null : this.deps.store.get(key);
    const early = held && !needsRedraw(held) ? held : null;
    if (early) this.showSticker(run, this.fromRecord(early, keyText(key)), "held");
    const found = await reading;
    if (early ? !this.showing(run) : !this.live(run)) return;
    const settled = this.fromInventory(found);
    this.step(run, { inventory: settled ? "failed" : "done" }, { marks: { ...this.view.marks!, inventory: this.now() } });
    if (early) {
      if (settled?.kind === "in_stock" || settled?.kind === "ambiguous_match") {
        this.set({
          phase: "outcome", outcome: settled, sticker: null, via: null, wait: null,
          enrich: { status: "idle", notice: null }, pdf: { status: "idle", notice: null },
          steps: { ...this.view.steps, lookup: "waiting", enrich: "waiting" },
        });
      }
      return;
    }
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
      if (this.last === run) this.trace({ inventoryMs: this.now() - started });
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

    // A copy this page holds is shown at once (one with a drawing was already shown before the inventory
    // read came back). A held session without its drawing is redrawn from the session.
    const held = run.confirmRepurchase || run.relookup ? null : this.deps.store.get(key);
    if (held) {
      if (!needsRedraw(held)) return this.showSticker(run, this.fromRecord(held, k), "held");
      return this.redrawFromSession(run, key, held);
    }

    // A lookup for this VIN still on its way (a rescan, a scan that was cancelled, or /scan's own): wait for it.
    const pending = run.confirmRepurchase || run.relookup ? undefined : this.registry.inflight.get(k);
    if (pending) {
      this.step(run, { lookup: "running" }, { phase: "lookup" });
      const settled = await pending;
      if (!this.live(run)) return;
      return this.onLookupAnswer(run, identity, vin, settled, "joined");
    }

    if (!this.deps.liveLookups) return this.finish(run, { kind: "live_off" });
    const mark = markFor({ store: this.deps.store, registry: this.registry }, key);
    if (mark && !run.confirmRepurchase && !run.relookup) {
      // The mark is there from the moment a lookup is sent, so a store switch mid-lookup is seen here too.
      if ((mark.storeId ?? null) !== (key.storeId ?? null)) {
        return this.finish(run, { kind: "session_ended", notice: clientNotice(mark.state === "decoded" ? "decoded_other_store" : "sent_other_store") });
      }
      if (mark.state === "decoded") return this.finish(run, { kind: "session_ended", notice: describeRefusal("unavailable", "session_expired", null) });
      if (mark.state === "lost") return this.finish(run, { kind: "session_ended", notice: clientNotice("answer_lost") });
      // Sent for this store and never answered: the same request again, which the ledger answers for that request.
      if (mark.requestId && mark.requestId !== run.requestId) {
        run.requestId = mark.requestId;
        this.set({ requestId: run.requestId });
      }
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
  private startLookup(key: ReuseKey, body: InstantVinLookupRequest): Promise<Settled> {
    return sendLookup({
      call: this.deps.instantVin.call, store: this.deps.store, registry: this.registry, clock: this.clock, timers: this.timers,
      timeoutMs: this.deps.lookupTimeoutMs,
    }, key, body);
  }

  private async onLookupAnswer(run: Run, identity: ScanIdentity, vin: string, settled: Settled, via: FlowVia): Promise<void> {
    const { answer } = settled;
    const key = keyFor(identity, vin);
    if (answer !== "thrown" && answer !== "timeout" && answer.kind === "result") {
      if (via === "lookup") run.answered = true;
      this.step(run, { lookup: "done" });
      const record = this.deps.store.get(key) ?? recordFrom(key, answer, settled.sentAt, null, this.clock());
      return this.showSticker(run, this.fromRecord(record, keyText(key)), via);
    }
    // An earlier lookup of the VIN that the screen had stopped waiting for may have landed in the meantime.
    const landed = run.confirmRepurchase || run.relookup ? null : this.deps.store.get(key);
    if (landed && !needsRedraw(landed)) return this.showSticker(run, this.fromRecord(landed, keyText(key)), "held");

    if (answer === "thrown" || answer === "timeout") {
      this.step(run, { lookup: "failed" });
      return this.finish(run, { kind: "notice", notice: clientNotice(answer === "timeout" ? "lookup_timeout" : "lookup_unanswered") });
    }
    if (answer.kind === "broken") {
      this.step(run, { lookup: "failed" });
      return this.finish(run, { kind: "notice", notice: clientNotice(answer.why === "no_answer" ? "lookup_unanswered" : answer.why) });
    }
    if (via === "lookup") run.answered = true;

    const notice = describeRefusal(answer.state, answer.reason, answer.detail);
    if (answer.reason === "decode_in_flight" && !run.autoRetried) {
      // One automatic retry once the ledger's wait is over. The lookup step stays in progress.
      run.autoRetried = true;
      const ms = Math.max(250, answer.retryAfterMs ?? (answer.retryAfterSeconds ?? 2) * 1000);
      const until = this.clock() + ms;
      this.set({ phase: "waiting", outcome: { kind: "notice", notice }, wait: { until, seconds: Math.ceil(ms / 1000) } });
      run.timer = this.timers.set(() => {
        run.timer = undefined;
        if (!this.live(run)) return;
        const arrived = run.confirmRepurchase || run.relookup ? null : this.deps.store.get(key);
        if (arrived && !needsRedraw(arrived)) return this.showSticker(run, this.fromRecord(arrived, keyText(key)), "held");
        // The ledger replays what it first answered a request_id, so the same id could only come back as duplicate_request.
        run.requestId = this.newId();
        run.answered = false;
        this.set({ requestId: run.requestId });
        void this.lookup(run, identity, vin);
      }, ms);
      return;
    }
    this.step(run, { lookup: "failed" });
    if (answer.reason === "decode_in_flight") {
      return this.finish(run, { kind: "notice", notice: { ...notice, body: "It was asked again once and is still running on another scan. Try again in a moment." } });
    }
    // Bought, by the ledger's account, after a lookup from this page that never got its answer: there is nowhere to open it.
    if (answer.reason === "recently_decoded" && settled.prior && settled.prior.state !== "decoded") {
      return this.finish(run, { kind: "notice", notice: lostAnswerNotice(notice) });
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

  private mergeSession(key: ReuseKey, prior: ReuseRecord, a: Extract<InstantVinAnswer, { kind: "result" }>): ReuseRecord {
    const record = recordFrom(key, a, this.clock(), prior, this.clock());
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
      if (!this.showing(run)) return;
      const next: FlowSticker = { ...this.fromRecord(record, keyText(key)), revision: sticker.revision + 1 };
      const still = deferred(next.enrichment);
      this.step(run, { enrich: still ? "failed" : "done" }, {
        sticker: next,
        enrich: { status: still ? "failed" : "done", notice: still ? clientNotice("enrich_still_deferred") : null },
        marks: { ...this.view.marks!, enriched: this.now() },
      });
      return;
    }
    if (!this.showing(run)) return;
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
