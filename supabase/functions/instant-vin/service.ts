// Instant VIN request flow with every side effect injected, so the suite
// executes the real ordering: validate, authorize, switches, sister-app
// binding, inventory, coordinated decode, bounded enrichment, compose,
// preview. Nothing is written anywhere by this module.
//
// One paid decode per (tenant, VIN), whatever the employee asks for next:
//   - the decode identity is the tenant and VIN, never the output format;
//   - the answer is sealed into a decode session (session.ts) that the caller
//     presents for enrichment, PDF, print and share, which never decode again;
//   - concurrent requests in one isolate share the decode promise; across
//     isolates the claim ledger (index.ts) answers in_flight / recently_decoded
//     / charge_uncertain instead of buying a second decode, and only an
//     explicit confirm_repurchase may buy again.
// Enrichment (EPA, NHTSA) is free but slow and sometimes down, so the preview
// waits for it at most enrichBudgetMs; what has not answered is reported as
// deferred and fetched later with want="enrich" against the same session.
// With INSTANT_VIN_REFERENCE=local the bundled government index answers first
// and the live source only when the index does not cover the vehicle.
// data_revision names the decode, the EPA and NHTSA sources and the templates,
// and is the same for an answer drawn fresh and one drawn from its session.
// One absolute request deadline (REQUEST_DEADLINE_MS) bounds the enrichment
// wait and decides whether a decode is still sent. A decode that was sent keeps
// its whole timeout: a paid answer is delivered late rather than thrown away.
// A rooftop is a dealer_stores row. Every lookup and every session request is
// for one store of the tenant (store_id, implied when the tenant has a single
// active store), checked before inventory, the ledger or the provider, and the
// decode session is sealed with it.
import {
  composeInstantVin, decideDecode, vinVerdict, INSTANT_VIN_CONTRACT, INSTANT_VIN_TEMPLATES_REVISION,
  type EpaInput, type InstantVinComposition, type InstantVinState, type InventoryVerdict, type NhtsaInput,
} from "./contract.ts";
import { neovinBody } from "../_shared/neovinExtract.ts";
import { NHTSA_SAFETY_VERSION, type NhtsaFacts } from "../_shared/nhtsaSafety.ts";
import {
  openSession, sealSession, SESSION_MAX_CHARS, type DecodeSession, type EnrichmentSources, type EnrichmentState, type EnrichmentStatus,
} from "./session.ts";
import { decodeRevision, templatesRevisionFrom, EPA_LIVE, NHTSA_LIVE, type DataRevision } from "./revision.ts";
import * as RenderContract from "../_shared/factorySticker/lib/render/contract.ts";
import type { FactoryStickerRenderData, FactoryStickerRenderResult, FactoryStickerTheme } from "../_shared/factorySticker/lib/render/contract.ts";

/** data_revision.templates when the binding names none: the renderer version plus the approved catalog hash. */
export const TEMPLATES_REVISION = templatesRevisionFrom([{ TEMPLATES_REVISION: INSTANT_VIN_TEMPLATES_REVISION }, RenderContract], RenderContract.RENDERER_VERSION);

/**
 * Enrichment and the send of a decode are bounded by this. A decode already sent keeps its whole
 * timeout, so the slowest paid answer takes this plus the decode timeout: 10.5 s by default.
 * AutoFilm waits 14 s for a preview.
 */
export const REQUEST_DEADLINE_MS = 6500;
/** Held back from the deadline for compose, render and seal: a preview, or a PDF. */
export const RENDER_RESERVE_MS = { preview: 500, pdf: 1000 } as const;
/** A purchase is not started with less than this left for the claim, the gate and the provider. */
export const MIN_DECODE_WINDOW_MS = 3000;
/** Request bodies are refused past this, before parsing. The largest real session is about 22 KB. */
export const REQUEST_BODY_MAX_BYTES = 262_144;

export interface InstantVinSwitches {
  master: boolean;
  rooftop: boolean;
  automaticMiss: boolean;
  /** dealer_profiles.settings.instant_vin.sister_apps.autofilm === true. Anything else refuses AutoFilm. */
  autofilm?: boolean;
  /**
   * dealer_profiles.settings.instant_vin.stores: the stores activated for Instant VIN. undefined when
   * the key is absent, which allows every active store of an enabled tenant; any value that is present
   * allows only the store ids it lists (a value that is not an array lists none).
   */
  stores?: readonly string[];
}

export type Via = "member" | "sister_app";

export type DecodeRefusalReason =
  | "budget_refused" | "provider_unsupported" | "provider_timeout" | "provider_rate_limited" | "provider_error" | "not_configured"
  | "decode_in_flight" | "recently_decoded" | "charge_uncertain"
  /** The claim ledger, the live pull gate or the shared provider gate could not answer: try again, nothing was bought. */
  | "gate_unavailable"
  /** Too little of the request deadline was left to start a purchase or to send one: try again, nothing was bought. */
  | "deadline_exceeded"
  /** A request_id already used by a claim that has settled without a decode to show: send a new request_id. */
  | "duplicate_request"
  /** The provider policy allows one paid decode of a VIN per rooftop inside its repeat window, and this one was bought: nothing was bought again; confirm_repurchase buys it. */
  | "already_decoded"
  /** The rooftop is in approval mode and no platform admin has approved this VIN: nothing was bought. */
  | "approval_required"
  /** The claim ledger's own store decisions, answered like the edge's store checks. */
  | "store_required" | "store_not_in_tenant" | "store_not_enabled";
export type DecodeOutcome =
  | { ok: true; payload: unknown; fixture: boolean; claimId?: number | null }
  | { ok: false; reason: DecodeRefusalReason; detail?: string | null; retryAfterMs?: number | null };

export interface DecodeContext {
  via: Via;
  confirmRepurchase: boolean;
  requestId: string | null;
  actor: { repId: string | null; rooftopId: string | null };
  /** The dealer_stores row this decode is bought for (null only for a tenant with no active store). */
  storeId?: string | null;
  /** Milliseconds of the request deadline the provider may still use (render reserve already held back). */
  remainingMs?: () => number;
}

/** An authorized caller. mayRepurchase false: confirm_repurchase is refused (only manager roles may buy a VIN again). */
export interface Caller { tenantId: string; via: Via; mayRepurchase?: boolean }
/** An authenticated member of the tenant whose role may not create documents. */
export interface CallerRefusal { refused: "role_not_permitted" }

export interface PreviewRender { previewSvg: string; pages: number; fitOk: boolean }

export type EpaFacts = { ymm: string; trim: string | null; payload: unknown };

export interface InstantVinDeps {
  now(): string;
  /** null when the caller is not authorized for this tenant; a refusal when its role may not use Instant VIN. */
  authorize(): Promise<Caller | CallerRefusal | null>;
  switches(tenantId: string): Promise<InstantVinSwitches>;
  /**
   * The ids of the tenant's active dealer_stores rows (status 'active'), or null when they could not
   * be read. Absent: no store registry, so the tenant has no store and a named store_id is refused.
   */
  stores?(tenantId: string): Promise<readonly unknown[] | null>;
  /** The server's own answer about this tenant's inventory. A failed read is lookup_failure, never a miss. */
  inventory(tenantId: string, vin: string): Promise<InventoryVerdict>;
  decode(tenantId: string, vin: string, ctx: DecodeContext): Promise<DecodeOutcome>;
  epa(facts: EpaFacts): Promise<EpaInput>;
  nhtsa(car: NhtsaFacts): Promise<NhtsaInput>;
  /** Layout and SVG only: the preview never waits on PDF realization. */
  renderPreview(data: FactoryStickerRenderData, theme: FactoryStickerTheme): Promise<PreviewRender>;
  /** The full pipeline, PDF included. Called only for want="pdf". */
  render(data: FactoryStickerRenderData, theme: FactoryStickerTheme): Promise<FactoryStickerRenderResult>;
  /** null when INSTANT_VIN_SESSION_KEY is not configured: no session is issued and none opens. */
  sessionKey: CryptoKey | null;
  sessionTtlMs: number;
  /** How long the first answer waits for EPA and NHTSA before reporting them deferred. */
  enrichBudgetMs: number;
  /** How long want="enrich" waits. */
  enrichFullBudgetMs: number;
  /** Shared across concurrent requests in one isolate, keyed by tenant and VIN only, so preview and PDF share one decode. */
  inflight: Map<string, Promise<DecodeOutcome>>;
  log(event: string, fields: Record<string, string | number | boolean | null>): void;
  metric?(m: InstantVinMetric): void;
  /** INSTANT_VIN_REFERENCE === "local": ask the bundled government index first, per dataset. */
  referenceLocal?: boolean;
  /** null: the index does not cover this vehicle, so the live source answers. */
  referenceEpa?(facts: EpaFacts): Promise<EpaInput | null>;
  referenceNhtsa?(car: NhtsaFacts): Promise<NhtsaInput | null>;
  referenceRevision?(): { epa: string | null; nhtsa: string | null };
  clock?(): number;
  /** Unrounded stage timings of each answered request, for measurement. */
  observe?(timings: Record<string, number>, want: Want): void;
  /** The request deadline in milliseconds (default REQUEST_DEADLINE_MS). */
  deadlineMs?: number;
  /** data_revision.templates; default TEMPLATES_REVISION. */
  templatesRevision?: string;
  /** Per isolate: EPA failed, so nothing waits on it again until the probe re-checks. */
  epaBreaker?: ClaimsProbe;
  /** Keeps a promise alive after the answer (EdgeRuntime.waitUntil). */
  defer?(work: Promise<unknown>): void;
}

export interface InstantVinMetric {
  /** The authorized caller's tenant, never the request body's. */
  tenant_id: string;
  want: Want; state: InstantVinState; reason: string | null; reused_session: boolean; decoded: boolean;
  total_ms: number; decode_ms: number | null; enrich_ms: number | null; render_ms: number | null;
}

export type Want = "preview" | "enrich" | "pdf";

export interface InstantVinRequest {
  vin: unknown; entryKind?: unknown; want?: unknown; session?: unknown; mode?: unknown;
  confirmRepurchase?: unknown; requestId?: unknown; actor?: unknown;
  /** body.store_id: a dealer_stores id of the tenant. */
  storeId?: unknown;
}

export interface InstantVinResponse {
  status: number;
  body: {
    contract: typeof INSTANT_VIN_CONTRACT;
    state: InstantVinState;
    reason?: string;
    detail?: string;
    want?: Want;
    result?: InstantVinComposition["result"];
    decoded_vin?: string | null;
    sticker?: { preview_svg: string; pages: number; pdf_base64?: string } | null;
    data_revision?: DataRevision;
    session?: string | null;
    session_expires_at?: string | null;
    session_reuse?: "issued" | "reused" | "unconfigured";
    enrichment?: EnrichmentState;
    retry_after_ms?: number;
    retry_after_seconds?: number;
    repurchase_requires_confirmation?: boolean;
    /** The store the answer is for, once the request named or implied one. */
    store_id?: string;
    timings_ms?: Record<string, number>;
  };
}

type Body = InstantVinResponse["body"];
type Timings = Record<string, number>;

const refusal = (status: number, state: InstantVinState, reason: string, extra: Partial<Body> = {}): InstantVinResponse =>
  ({ status, body: { contract: INSTANT_VIN_CONTRACT, state, reason, ...extra } });

const base64 = (bytes: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const defaultClock = () => performance.now();
const rounded = (t: Timings): Timings => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.max(0, Math.round(v))]));
const ms = (v: number | undefined): number | null => (typeof v === "number" ? Math.max(0, Math.round(v)) : null);

export const normalizeWant = (w: unknown): Want => (w === "pdf" ? "pdf" : w === "enrich" ? "enrich" : "preview");

const NHTSA_UNAVAILABLE = "request_failed";
const NO_SOURCES: EnrichmentSources = { epa: "none", nhtsa: "none" };

type Settled<T> = { done: true; value: T } | { done: false };
function within<T>(p: Promise<T>, ms: number): Promise<Settled<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Settled<T>>((r) => { timer = setTimeout(() => r({ done: false }), Math.max(0, ms)); });
  return Promise.race([p.then((value): Settled<T> => ({ done: true, value })), late]).finally(() => clearTimeout(timer));
}

type Sourced<T> = { value: T; source: string; ms: number | null };

/** What the composed result needs for EPA: a final answer, "unavailable" (source down), or deferred (still running). */
function epaState(s: Settled<Sourced<EpaInput>>): { input: EpaInput; status: EnrichmentStatus; source: string } {
  if (!s.done) return { input: { error: "enrichment_deferred" }, status: "deferred", source: "none" };
  const v = s.value.value;
  if (v && "error" in v && v.error === "timeout_or_network") return { input: v, status: "unavailable", source: "none" };
  return { input: v, status: "complete", source: s.value.source };
}
function nhtsaState(s: Settled<Sourced<NhtsaInput>>): { input: NhtsaInput; status: EnrichmentStatus; source: string } {
  if (!s.done) return { input: null, status: "deferred", source: "none" };
  const v = s.value.value;
  if (v && v.status === "unavailable") return { input: v, status: "unavailable", source: "none" };
  return { input: v, status: "complete", source: s.value.source };
}

interface Enriched { epa: EpaInput; nhtsa: NhtsaInput; enrichment: EnrichmentState; sources: EnrichmentSources; timings: Timings }

async function enrich(
  deps: InstantVinDeps, payload: unknown, budgetMs: number,
  prior?: { epa: EpaInput; nhtsa: NhtsaInput; enrichment: EnrichmentState; sources?: EnrichmentSources },
): Promise<Enriched> {
  const clock = deps.clock ?? defaultClock;
  const t0 = clock();
  const p = neovinBody(payload);
  const year = text(p.year), make = text(p.make), model = text(p.model);
  if (!year || !make || !model) {
    return { epa: null, nhtsa: null, enrichment: { epa: "not_applicable", nhtsa: "not_applicable" }, sources: NO_SOURCES, timings: { enrich: 0 } };
  }
  let ref: { epa: string | null; nhtsa: string | null } = { epa: null, nhtsa: null };
  if (deps.referenceLocal && deps.referenceRevision) {
    try { ref = deps.referenceRevision(); } catch (_e) { /* no revision: the live sources answer */ }
  }
  const facts: EpaFacts = { ymm: `${year} ${make} ${model}`, trim: text(p.trim), payload };
  // Body, doors and cab narrow the tested variant before a rating is chosen, not after.
  const car: NhtsaFacts = { year, make, model, drive: text(p.drivetrain), body: text(p.body_type), doors: text(p.doors), cab: text(p.cab_type) };
  const timed = async <T>(f: () => Promise<[T, string]>): Promise<Sourced<T>> => {
    const s = clock();
    const [value, source] = await f();
    return { value, source, ms: clock() - s };
  };
  const epaLive = async (): Promise<[EpaInput, string]> => {
    if (ref.epa && deps.referenceEpa) {
      try {
        const hit = await deps.referenceEpa(facts);
        if (hit) return [hit, `local:${ref.epa}`];
      } catch (_e) { /* the live source answers instead */ }
    }
    if (deps.epaBreaker?.skip()) return [{ error: "timeout_or_network", detail: "breaker_open" }, "none"];
    const live = await deps.epa(facts).catch((): EpaInput => ({ error: "timeout_or_network" }));
    const down = live && "error" in live && live.error === "timeout_or_network" ? live : null;
    // One unreadable record is that vehicle's problem, not the source's.
    if (down && down.detail !== "record_unavailable") deps.epaBreaker?.missing(); else deps.epaBreaker?.present();
    return [live, live && !down ? EPA_LIVE : "none"];
  };
  const nhtsaLive = async (): Promise<[NhtsaInput, string]> => {
    if (ref.nhtsa && deps.referenceNhtsa) {
      try {
        const hit = await deps.referenceNhtsa(car);
        if (hit) return [hit, `local:${ref.nhtsa}`];
      } catch (_e) { /* the live source answers instead */ }
    }
    const live = await deps.nhtsa(car).catch((): NhtsaInput => ({
      source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: deps.now(), status: "unavailable", ratings: null,
      safetyConcerns: [], vehicleIds: [], vehicleDescriptions: [], matchEvidence: NHTSA_UNAVAILABLE,
    }));
    return [live, live && live.status !== "unavailable" ? NHTSA_LIVE : "none"];
  };
  // A final answer already in the session is kept; only deferred or unavailable sources are asked again.
  const epaP: Promise<Sourced<EpaInput>> = prior && prior.enrichment.epa === "complete"
    ? Promise.resolve({ value: prior.epa, source: prior.sources?.epa ?? "none", ms: null })
    : timed(epaLive);
  const nhtsaP: Promise<Sourced<NhtsaInput>> = prior && prior.enrichment.nhtsa === "complete"
    ? Promise.resolve({ value: prior.nhtsa, source: prior.sources?.nhtsa ?? "none", ms: null })
    : timed(nhtsaLive);
  const [e, n] = await Promise.all([within(epaP, budgetMs), within(nhtsaP, budgetMs)]);
  // A late EPA answer still opens or closes the breaker.
  if (!e.done) deps.defer?.(epaP);
  const es = epaState(e), ns = nhtsaState(n);
  const timings: Timings = { enrich: clock() - t0 };
  if (e.done && e.value.ms !== null) timings.epa = e.value.ms;
  if (n.done && n.value.ms !== null) timings.nhtsa = n.value.ms;
  return {
    epa: es.input, nhtsa: ns.input, enrichment: { epa: es.status, nhtsa: ns.status },
    sources: { epa: es.source, nhtsa: ns.source }, timings,
  };
}

// The ledger's own decision rides along as detail; a provider gate's reason never does (it is only
// ever named as the fixed provider_gate_unavailable).
const LEDGER_DETAIL = /^((pull|claim)_[a-z_]+|provider_gate_unavailable)$/;
const DETAILED: ReadonlySet<DecodeRefusalReason> = new Set([
  "budget_refused", "decode_in_flight", "recently_decoded", "charge_uncertain", "gate_unavailable", "duplicate_request",
  "approval_required", "store_required", "store_not_in_tenant", "store_not_enabled",
]);

function decodeRefusal(outcome: DecodeOutcome & { ok: false }): InstantVinResponse {
  const extra: Partial<Body> = DETAILED.has(outcome.reason) && typeof outcome.detail === "string" && LEDGER_DETAIL.test(outcome.detail)
    ? { detail: outcome.detail } : {};
  switch (outcome.reason) {
    case "decode_in_flight": {
      const ms = outcome.retryAfterMs ?? 1500;
      return refusal(200, "provider_pending", outcome.reason, { ...extra, retry_after_ms: ms, retry_after_seconds: Math.max(1, Math.ceil(ms / 1000)) });
    }
    case "recently_decoded":
    case "charge_uncertain":
    case "already_decoded":
      return refusal(200, "unavailable", outcome.reason, { ...extra, repurchase_requires_confirmation: true });
    case "provider_unsupported":
      return refusal(200, "unsupported", outcome.reason);
    case "budget_refused":
    case "not_configured":
    case "approval_required":
      return refusal(200, "disabled", outcome.reason, extra);
    case "gate_unavailable":
    case "duplicate_request":
      return refusal(200, "unavailable", outcome.reason, extra);
    // The ledger saw the store change after the edge checked it: the same answers as the edge's checks.
    case "store_required":
      return refusal(400, "unavailable", outcome.reason, extra);
    case "store_not_in_tenant":
      return refusal(403, "unauthorized", outcome.reason, extra);
    case "store_not_enabled":
      return refusal(403, "disabled", outcome.reason, extra);
    default:
      return refusal(200, "unavailable", outcome.reason);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The one spelling of a uuid used everywhere: trimmed, lower case, 8-4-4-4-12. Anything else is null. */
export const canonicalUuid = (v: unknown): string | null => (typeof v === "string" && UUID.test(v.trim()) ? v.trim().toLowerCase() : null);

function parseActor(a: unknown): DecodeContext["actor"] {
  const o = a && typeof a === "object" ? a as Record<string, unknown> : {};
  return { repId: canonicalUuid(o.rep_id), rooftopId: canonicalUuid(o.rooftop_id) };
}

export type StoreRefusal = "store_required" | "store_not_in_tenant" | "store_not_enabled" | "store_gate_unavailable";

/**
 * The store a request is for. A store_id that is present must be one of the tenant's active stores
 * (anything else, a malformed id included, is store_not_in_tenant). Without one, a tenant with more
 * than one active store is refused store_required, a single active store is implied, and a tenant
 * with no active store has none. Then the runtime allow-list (settings.instant_vin.stores): absent
 * allows every active store; present, the store must be listed, so a tenant with no store is refused.
 */
export function resolveStore(requested: unknown, active: readonly string[] | null, allowList: readonly string[] | undefined):
  { ok: true; storeId: string | null } | { ok: false; reason: StoreRefusal } {
  const absent = requested === undefined || requested === null || requested === "";
  const asked = absent ? null : canonicalUuid(requested);
  if (!absent && !asked) return { ok: false, reason: "store_not_in_tenant" };
  if (active === null) return { ok: false, reason: "store_gate_unavailable" };
  let store: string | null;
  if (asked) {
    if (!active.includes(asked)) return { ok: false, reason: "store_not_in_tenant" };
    store = asked;
  } else if (active.length > 1) {
    return { ok: false, reason: "store_required" };
  } else {
    store = active[0] ?? null;
  }
  if (allowList !== undefined && (store === null || !allowList.includes(store))) return { ok: false, reason: "store_not_enabled" };
  return { ok: true, storeId: store };
}

const storeRefusal = (reason: StoreRefusal): InstantVinResponse =>
  reason === "store_required" ? refusal(400, "unavailable", reason)
    : reason === "store_not_in_tenant" ? refusal(403, "unauthorized", reason)
      : reason === "store_not_enabled" ? refusal(403, "disabled", reason)
        : refusal(200, "unavailable", "gate_unavailable", { detail: "store_gate_unavailable" });

/** Ids as the store registry gives them, in the one spelling used everywhere. */
export const storeIds = (ids: readonly unknown[]): string[] => ids.map(canonicalUuid).filter((x): x is string => x !== null);

export async function runInstantVin(req: InstantVinRequest, deps: InstantVinDeps): Promise<InstantVinResponse> {
  const clock = deps.clock ?? defaultClock;
  const t0 = clock();
  const want = normalizeWant(req.want);
  const t: Timings = {};
  const caller: { tenantId?: string } = {};
  let out: InstantVinResponse;
  try {
    out = await route(req, want, deps, t0, t, caller);
  } catch (_e) {
    // A fixed code to the caller; neither the exception nor its text leaves the function.
    try { deps.log("instant_vin_internal_error", { want }); } catch (_l) { /* the answer stands */ }
    out = refusal(500, "unavailable", "internal_error");
  }
  t.total = clock() - t0;
  const body = out.body;
  if (body.result) body.timings_ms = rounded(t);
  deps.observe?.({ ...t }, want);
  // Only for a caller that passed authorization, under the tenant it was authorized for.
  if (caller.tenantId) deps.metric?.({
    tenant_id: caller.tenantId, want, state: body.state, reason: body.reason ?? null,
    reused_session: body.session_reuse === "reused", decoded: !!body.result && body.session_reuse !== "reused",
    total_ms: Math.round(t.total), decode_ms: ms(t.decode), enrich_ms: ms(t.enrich), render_ms: ms(t.render),
  });
  return out;
}

async function route(req: InstantVinRequest, want: Want, deps: InstantVinDeps, t0: number, t: Timings, caller: { tenantId?: string }): Promise<InstantVinResponse> {
  const clock = deps.clock ?? defaultClock;
  // The decode session replaced the reuse token. "render" is kept only as another name for presenting
  // a session, so it can never reach a purchase; any other mode is refused, never read as a lookup.
  const presented = req.session !== undefined && req.session !== null && req.session !== "";
  if (req.mode !== undefined && req.mode !== null && req.mode !== "lookup" && req.mode !== "render") return refusal(400, "unavailable", "invalid_mode", { want });
  if (req.mode === "render" && !presented) return refusal(400, "unavailable", "session_missing", { want });
  const entryKind = req.entryKind === "stock" ? "stock" : "vin";
  const verdict = vinVerdict(req.vin);
  if (entryKind === "stock") return refusal(400, "confirmed_miss", "stock_entry");
  if (!verdict.ok) return refusal(400, "candidate", `invalid_vin:${verdict.reason}`);
  const vin = verdict.vin;

  let s = clock();
  const answer = await deps.authorize();
  t.authorize = clock() - s;
  if (!answer) return refusal(403, "unauthorized", "unauthorized");
  // Only roles that may create documents buy a decode or present a session (dealerRoleCapabilities).
  if ("refused" in answer) return refusal(403, "unauthorized", answer.refused);
  // One spelling of the tenant for the switches, the in-isolate decode key and the session's AAD.
  const who: Caller = { ...answer, tenantId: answer.tenantId.trim().toLowerCase() };
  s = clock();
  // The store registry is read beside the switches: both are reads, and neither answer is shown until
  // the caller has passed the checks before it.
  const [sw, active] = await Promise.all([
    deps.switches(who.tenantId),
    deps.stores ? deps.stores(who.tenantId).then((ids) => (ids === null ? null : storeIds(ids)), () => null) : Promise.resolve<string[]>([]),
  ]);
  t.switches = clock() - s;
  // A sister app proves it holds the shared secret, not which rooftop its user works for, so the
  // rooftop must have bound it. Refused before a session opens and before inventory, the ledger or
  // the provider is reached.
  if (who.via === "sister_app" && sw.autofilm !== true) return refusal(403, "unauthorized", "sister_app_not_enabled");
  caller.tenantId = who.tenantId;
  const gate = (inventory: InventoryVerdict) => decideDecode({
    entryKind, vin: verdict, inventory, authorized: true,
    masterEnabled: sw.master, rooftopEnabled: sw.rooftop, automaticMissEnabled: sw.automaticMiss,
  });
  // Switches are answered before anything else, so a disabled rooftop costs nothing and the
  // emergency stop also stops session reuse.
  const pre = gate("confirmed_miss");
  if (!pre.admit) return refusal(pre.reason === "disabled" ? 403 : 400, pre.state, pre.reason);

  // One store of the tenant, named or implied, activated for Instant VIN. Checked for lookups and
  // sessions alike, before a session opens and before inventory, the ledger or the provider.
  const scope = resolveStore(req.storeId, active, sw.stores);
  if (!scope.ok) {
    deps.log("instant_vin_store_refused", { reason: scope.reason, via: who.via });
    const refused = storeRefusal(scope.reason);
    // An active store of the tenant that is not activated is named; any other refused store is not.
    const named = scope.reason === "store_not_enabled" ? canonicalUuid(req.storeId) ?? active?.[0] : null;
    if (named) refused.body.store_id = named;
    return refused;
  }
  const store = scope.storeId;
  const out = await forStore(req, want, deps, t, { who, vin, gate, store, presented, t0 });
  // Every answer from here on names the store it is for, so a client can drop one meant for another.
  if (store && out.body.store_id === undefined) out.body.store_id = store;
  // AutoFilm's iPhone client reads overall as a number and drops the whole paid result on "not_rated".
  // Only its copy of the answer changes: the drawing and the session are already made.
  const n = out.body.result?.nhtsa;
  if (who.via === "sister_app" && n?.status === "rated" && !Number.isFinite(n.ratings.overall)) {
    out.body.result = { ...out.body.result!, nhtsa: { ...n, ratings: { ...n.ratings, overall: null } } };
  }
  return out;
}

interface StoreScope {
  who: Caller;
  vin: string;
  gate: (inventory: InventoryVerdict) => ReturnType<typeof decideDecode>;
  /** The dealer_stores row the request is for; null only for a tenant with no active store. */
  store: string | null;
  presented: boolean;
  t0: number;
}

async function forStore(req: InstantVinRequest, want: Want, deps: InstantVinDeps, t: Timings, scope: StoreScope): Promise<InstantVinResponse> {
  const { who, vin, gate, store, presented, t0 } = scope;
  const clock = deps.clock ?? defaultClock;
  const deadlineAt = t0 + (deps.deadlineMs ?? REQUEST_DEADLINE_MS);
  let s: number;

  // A presented session is the only way to enrichment and to a PDF of an earlier decode. A bad
  // session is refused; it never falls through to buying a new decode.
  if (presented) {
    s = clock();
    const opened = await openSession(deps.sessionKey, req.session, { tenantId: who.tenantId, vin, now: deps.now(), storeId: store });
    t.open = clock() - s;
    // A session opens only for the store it was bought for.
    if (!opened.ok && opened.reason === "session_wrong_store") return refusal(403, "unauthorized", opened.reason, { want });
    if (!opened.ok) return refusal(200, "unavailable", opened.reason, { want });
    return fromSession(opened.session, req.session as string, want, deps, t, deadlineAt);
  }
  if (want === "enrich") return refusal(400, "unavailable", "session_missing", { want });
  // Buying the same VIN again inside the reuse window is a manager's decision.
  const confirmRepurchase = req.confirmRepurchase === true;
  if (confirmRepurchase && who.mayRepurchase === false) return refusal(403, "unauthorized", "repurchase_not_permitted");
  // Without sessions there is no later PDF request to draw from, so the one paid answer carries the PDF.
  const pdfInline = want === "preview" && !deps.sessionKey;
  const reserve = want === "pdf" || pdfInline ? RENDER_RESERVE_MS.pdf : RENDER_RESERVE_MS.preview;
  const left = () => deadlineAt - clock() - reserve;

  s = clock();
  let inventory: InventoryVerdict;
  try {
    inventory = await deps.inventory(who.tenantId, vin);
  } catch (_e) {
    inventory = "lookup_failure";
  }
  t.inventory = clock() - s;
  const admitted = gate(inventory);
  if (!admitted.admit) return refusal(200, admitted.state, admitted.reason);

  const ctx: DecodeContext = {
    via: who.via, confirmRepurchase,
    requestId: canonicalUuid(req.requestId),
    actor: parseActor(req.actor),
    storeId: store,
    remainingMs: left,
  };
  // One decode per tenant, store and VIN in this isolate: each store's purchase is its own claim.
  const key = `${who.tenantId}:${store ?? "-"}:${vin}`;
  s = clock();
  let decoding = deps.inflight.get(key);
  const joined = !!decoding;
  if (!decoding) {
    // Never start a purchase that could not finish inside the deadline; nothing has been bought yet.
    if (left() < MIN_DECODE_WINDOW_MS) {
      deps.log("instant_vin_decode_refused", { reason: "deadline_exceeded", via: who.via, joined, detail: null });
      return decodeRefusal({ ok: false, reason: "deadline_exceeded" });
    }
    // The entry is removed however the decode ends, so a failure is never served to a later request.
    const started = deps.decode(who.tenantId, vin, ctx).catch((): DecodeOutcome => ({ ok: false, reason: "provider_error" }));
    decoding = started;
    deps.inflight.set(key, started);
    started.finally(() => { if (deps.inflight.get(key) === started) deps.inflight.delete(key); }).catch(() => {});
  }
  const decoded = await decoding;
  t.decode = clock() - s;
  if (!decoded.ok) {
    deps.log("instant_vin_decode_refused", { reason: decoded.reason, via: who.via, joined, detail: decoded.detail ?? null });
    return decodeRefusal(decoded);
  }

  // Enrichment waits only for what the deadline leaves; a source still running is deferred to want="enrich".
  const enriched = await enrich(deps, decoded.payload, Math.max(0, Math.min(deps.enrichBudgetMs, left())));
  Object.assign(t, enriched.timings);
  const session: DecodeSession = {
    v: 1, tenant_id: who.tenantId, store_id: store, vin, claim_id: decoded.claimId ?? null, decoded_at: deps.now(),
    expires_at: new Date(Date.parse(deps.now()) + deps.sessionTtlMs).toISOString(), fixture: decoded.fixture,
    payload: decoded.payload, epa: enriched.epa, nhtsa: enriched.nhtsa, enrichment: enriched.enrichment, sources: enriched.sources,
  };
  s = clock();
  let sealed = deps.sessionKey ? await sealSession(deps.sessionKey, session) : null;
  if (sealed && sealed.length > SESSION_MAX_CHARS) {
    // Never issue a session the function would refuse to open; this answer carries the PDF instead.
    deps.log("instant_vin_session_too_large", { chars: sealed.length });
    sealed = null;
  }
  t.seal = clock() - s;
  const built = await build(session, want, deps, t, want === "pdf" || !sealed);
  deps.log("instant_vin_resolved", { state: built.body.state, via: who.via, fixture: decoded.fixture, joined, total_ms: Math.round(clock() - t0) });
  if (!built.body.result) return built;
  return {
    status: built.status,
    body: {
      ...built.body,
      session: sealed, session_expires_at: sealed ? session.expires_at : null, session_reuse: sealed ? "issued" : "unconfigured",
    },
  };
}

async function fromSession(s: DecodeSession, token: string, want: Want, deps: InstantVinDeps, t: Timings, deadlineAt: number): Promise<InstantVinResponse> {
  const clock = deps.clock ?? defaultClock;
  let next = s;
  if (want === "enrich") {
    const budget = Math.max(0, Math.min(deps.enrichFullBudgetMs, deadlineAt - clock() - RENDER_RESERVE_MS.preview));
    const e = await enrich(deps, s.payload, budget, s);
    next = { ...s, epa: e.epa, nhtsa: e.nhtsa, enrichment: e.enrichment, sources: e.sources };
    Object.assign(t, e.timings);
  }
  const built = await build(next, want, deps, t, want === "pdf");
  if (!built.body.result) return built;
  // Enrichment changes what is sealed, so it gets a fresh token with the ORIGINAL expiry; a PDF reuses the token it was given.
  const sealed = want === "enrich" && deps.sessionKey ? await sealSession(deps.sessionKey, next) : token;
  return {
    status: built.status,
    body: { ...built.body, session: sealed, session_expires_at: s.expires_at, session_reuse: "reused" },
  };
}

async function build(s: DecodeSession, want: Want, deps: InstantVinDeps, t: Timings, withPdf: boolean): Promise<InstantVinResponse> {
  const clock = deps.clock ?? defaultClock;
  let st = clock();
  let composed: InstantVinComposition;
  try {
    // Composed as of the decode, so the session's later PDF carries the same result as its preview.
    composed = composeInstantVin({ vin: s.vin, payload: s.payload, epa: s.epa, nhtsa: s.nhtsa, now: s.decoded_at, fixture: s.fixture });
  } catch (e) {
    // compose's own codes only: no other exception text is logged or returned.
    const detail = e instanceof Error && /^instant_vin_[a-z_:]+$/.test(e.message) ? e.message : "compose_failed";
    deps.log("instant_vin_compose_failed", { detail });
    return refusal(200, "unavailable", detail === "instant_vin_vin_mismatch" ? "decoded_vin_mismatch" : "compose_failed", { want });
  }
  t.compose = clock() - st;
  const decodedVin = text(neovinBody(s.payload).vin)?.toUpperCase() ?? null;
  let sticker: Body["sticker"] = null;
  let state: InstantVinState = composed.result.state;
  st = clock();
  if (composed.render) {
    try {
      if (withPdf) {
        const r = await deps.render(composed.render.data, composed.render.theme);
        // fit.ok false is the renderer holding a page it could not lay out without clipping.
        if (r.layout.fit.ok && r.previewSvg) sticker = { preview_svg: r.previewSvg, pages: r.layout.pages, pdf_base64: base64(r.pdfBytes) };
        else state = "unsupported";
      } else {
        const r = await deps.renderPreview(composed.render.data, composed.render.theme);
        if (r.fitOk && r.previewSvg) sticker = { preview_svg: r.previewSvg, pages: r.pages };
        else state = "unsupported";
      }
    } catch (_e) {
      state = "unsupported";
    }
  }
  t.render = clock() - st;
  t.compose_render = t.compose + t.render;
  const sources = s.sources ?? NO_SOURCES;
  return {
    status: 200,
    body: {
      contract: INSTANT_VIN_CONTRACT, state, want, decoded_vin: decodedVin,
      result: { ...composed.result, state: state as InstantVinComposition["result"]["state"] },
      sticker, enrichment: s.enrichment,
      data_revision: { decode: await decodeRevision(s.payload), epa: sources.epa, nhtsa: sources.nhtsa, templates: deps.templatesRevision ?? TEMPLATES_REVISION },
    },
  };
}

// The owner's authorization for one pull (instant_vin_authorize_pull, live). Anything
// but an explicit yes refuses: a missing function, an error and an unreadable
// row all mean no decode is requested.
export function pullAuthorized(answer: { data: unknown; error: unknown }): { ok: true } | { ok: false; reason: string } {
  if (answer.error) return { ok: false, reason: "pull_gate_unavailable" };
  const row = Array.isArray(answer.data) ? answer.data[0] : answer.data;
  if (!row || typeof row !== "object") return { ok: false, reason: "pull_gate_unavailable" };
  const r = row as { authorized?: unknown; reason?: unknown };
  if (r.authorized === true) return { ok: true };
  return { ok: false, reason: typeof r.reason === "string" && r.reason ? `pull_${r.reason}` : "pull_not_authorized" };
}

export type ClaimAnswer =
  | { kind: "authorized"; claimId: number }
  | { kind: "refused"; outcome: DecodeOutcome & { ok: false } }
  /** A repeated request_id whose first claim was authorized: what to answer depends on how that claim settled. */
  | { kind: "duplicate" }
  | { kind: "missing" };

/**
 * The claim ledger's answer (instant_vin_claim_decode, PROPOSED). "missing" only when the
 * function does not exist yet (PostgREST PGRST202, Postgres 42883), so the caller can use the
 * live per-pull gate; every other error is the ledger being unavailable, never a budget. Every
 * refusal names the ledger's decision in detail as claim_<decision>.
 */
export function claimDecision(answer: { data: unknown; error: unknown }): ClaimAnswer {
  const unavailable: ClaimAnswer = { kind: "refused", outcome: { ok: false, reason: "gate_unavailable", detail: "claim_gate_unavailable" } };
  const err = answer.error as { code?: unknown } | null;
  if (err) return err.code === "PGRST202" || err.code === "42883" ? { kind: "missing" } : unavailable;
  const row = Array.isArray(answer.data) ? answer.data[0] : answer.data;
  if (!row || typeof row !== "object") return unavailable;
  const r = row as { decision?: unknown; claim_id?: unknown; reason?: unknown; retry_after_ms?: unknown };
  const named = (v: unknown) => (typeof v === "string" && /^[a-z_]+$/.test(v) ? v : null);
  const decision = named(r.decision), reason = named(r.reason);
  const detail = decision ? `claim_${decision}` : reason ? `claim_${reason}` : "claim_refused";
  switch (r.decision) {
    case "authorized":
      return typeof r.claim_id === "number" && Number.isInteger(r.claim_id) && r.claim_id > 0
        ? { kind: "authorized", claimId: r.claim_id }
        : unavailable;
    case "in_flight":
      // The ledger answers in_flight for every repeat of an authorized request_id, settled or not.
      if (reason === "duplicate_request") return { kind: "duplicate" };
      return {
        kind: "refused",
        outcome: { ok: false, reason: "decode_in_flight", detail, retryAfterMs: typeof r.retry_after_ms === "number" && r.retry_after_ms > 0 ? r.retry_after_ms : 1500 },
      };
    case "recently_decoded":
      return { kind: "refused", outcome: { ok: false, reason: "recently_decoded", detail } };
    case "charge_uncertain":
      return { kind: "refused", outcome: { ok: false, reason: "charge_uncertain", detail } };
    case "duplicate_request":
      return { kind: "refused", outcome: { ok: false, reason: "duplicate_request", detail } };
    case "approval_required":
      return { kind: "refused", outcome: { ok: false, reason: "approval_required", detail } };
    case "store_required":
    case "store_not_in_tenant":
    case "store_not_enabled":
      return { kind: "refused", outcome: { ok: false, reason: r.decision, detail } };
    default:
      return { kind: "refused", outcome: { ok: false, reason: "budget_refused", detail } };
  }
}

/** instant_vin_authorization.pending_timeout_seconds default: a claim pending longer may have been charged. */
export const CLAIM_PENDING_TIMEOUT_MS = 30_000;

/**
 * A repeated request_id whose first claim was authorized, answered by how that claim settled
 * (instant_vin_claims.status, at), so a client retrying with the same id never loops on
 * decode_in_flight: still pending -> in flight; succeeded -> recently_decoded; uncertain, or
 * pending past the timeout -> charge_uncertain; anything else -> duplicate_request (that id
 * can never buy again; a new scan sends a new request_id). An unreadable row is the ledger
 * being unavailable.
 */
export function duplicateOutcome(answer: { data: unknown; error: unknown }, nowMs: number, pendingTimeoutMs = CLAIM_PENDING_TIMEOUT_MS): DecodeOutcome & { ok: false } {
  const row = answer.error ? null : Array.isArray(answer.data) ? answer.data[0] : answer.data;
  if (!row || typeof row !== "object") return { ok: false, reason: "gate_unavailable", detail: "claim_gate_unavailable" };
  const r = row as { status?: unknown; at?: unknown };
  const at = typeof r.at === "string" ? Date.parse(r.at) : NaN;
  const age = Number.isFinite(at) ? nowMs - at : Infinity;
  switch (r.status) {
    case "pending":
      return age < pendingTimeoutMs
        ? { ok: false, reason: "decode_in_flight", detail: "claim_in_flight", retryAfterMs: Math.max(500, Math.min(1500, pendingTimeoutMs - age)) }
        : { ok: false, reason: "charge_uncertain", detail: "claim_charge_uncertain" };
    case "succeeded":
      return { ok: false, reason: "recently_decoded", detail: "claim_recently_decoded" };
    case "uncertain":
      return { ok: false, reason: "charge_uncertain", detail: "claim_charge_uncertain" };
    default:
      return { ok: false, reason: "duplicate_request", detail: "claim_duplicate_request" };
  }
}

// ── Roles ─────────────────────────────────────────────────────────────────
// Mirrors src/lib/permissions/dealerRoleCapabilities.ts: the roles holding
// can_create_documents, with the legacy aliases staff and sales (salesperson).
// instantVinHardening.test.ts fails when the two drift.
export const INSTANT_VIN_DECODE_ROLES: readonly string[] = [
  "owner", "general_manager", "gsm", "admin", "manager", "sales_manager", "salesperson", "used_car_manager",
  "inventory_manager", "office", "finance", "compliance", "staff", "sales",
];
/** Of those, the manager roles (they also hold can_approve_print): only they may confirm buying a VIN again. */
export const INSTANT_VIN_REPURCHASE_ROLES: readonly string[] = [
  "owner", "general_manager", "gsm", "admin", "manager", "sales_manager", "used_car_manager", "inventory_manager",
];
const roleKey = (role: unknown) => (typeof role === "string" ? role.trim().toLowerCase() : "");
export const roleMayDecode = (role: unknown): boolean => INSTANT_VIN_DECODE_ROLES.includes(roleKey(role));
export const roleMayRepurchase = (role: unknown): boolean => INSTANT_VIN_REPURCHASE_ROLES.includes(roleKey(role));

export interface AuthorizeInput {
  /** body.tenant_id as sent. */
  tenantId: unknown;
  /** x-lookup-secret as sent, or "". */
  secret: string;
  /** The bearer token as sent, or "". */
  bearer: string;
}
export interface AuthorizeDb {
  /** INSTANT_VIN_SISTER_SECRET, or AUTOLABELS_LOOKUP_SECRET only while that is unset. */
  sisterSecret: string;
  /** Constant-time comparison. */
  equals(presented: string, configured: string): Promise<boolean>;
  /** An active or trial AutoLabels entitlement for the tenant. */
  entitled(tenantId: string): Promise<boolean>;
  /** The user a JWT names, or null. */
  userId(token: string): Promise<string | null>;
  /** The accepted membership of that user in the tenant, with its role, or null. */
  membership(userId: string, tenantId: string): Promise<{ role: unknown } | null>;
}

/**
 * Who is asking. The tenant id is canonicalized first and used in that one spelling from
 * here on. A sister app must present the sister secret and the tenant must hold an
 * AutoLabels entitlement; it is trusted for its own employee's capability (AutoFilm sends
 * confirm_repurchase once its employee confirms, whatever the role). A member needs a valid JWT, an accepted
 * membership, the entitlement, and a role that may create documents; only manager roles may
 * confirm a repurchase.
 */
export async function authorizeCaller(input: AuthorizeInput, db: AuthorizeDb): Promise<Caller | CallerRefusal | null> {
  const tenantId = canonicalUuid(input.tenantId);
  if (!tenantId) return null;
  if (input.secret) {
    if (!db.sisterSecret || !await db.equals(input.secret, db.sisterSecret)) return null;
    return await db.entitled(tenantId) ? { tenantId, via: "sister_app", mayRepurchase: true } : null;
  }
  if (!input.bearer) return null;
  const userId = await db.userId(input.bearer);
  if (!userId) return null;
  const [membership, entitled] = await Promise.all([db.membership(userId, tenantId), db.entitled(tenantId)]);
  if (!membership || !entitled) return null;
  if (!roleMayDecode(membership.role)) return { refused: "role_not_permitted" };
  return { tenantId, via: "member", mayRepurchase: roleMayRepurchase(membership.role) };
}

// ── Request body ──────────────────────────────────────────────────────────
/** The JSON object body, read no further than maxBytes. A non-object or unparsable body is {}. */
export async function readJsonObject(req: Request, maxBytes = REQUEST_BODY_MAX_BYTES): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false }> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    await req.body?.cancel().catch(() => {});
    return { ok: false };
  }
  if (!req.body) return { ok: true, body: {} };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false };
      }
      chunks.push(value);
    }
  } catch (_e) {
    return { ok: true, body: {} };
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.byteLength; }
  let parsed: unknown = {};
  try { parsed = JSON.parse(new TextDecoder().decode(bytes)); } catch (_e) { parsed = {}; }
  return { ok: true, body: parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {} };
}

// ── The live decode ───────────────────────────────────────────────────────
/** Per isolate: what was missing is not asked again until recheckMs passes; seen once it has answered. */
export interface ClaimsProbe { skip(): boolean; missing(): void; present(): void; seen?(): boolean }
export function claimsProbe(recheckMs = 60_000, now: () => number = () => Date.now()): ClaimsProbe {
  let missingUntil = 0, seen = false;
  return {
    skip: () => now() < missingUntil,
    missing: () => { missingUntil = now() + recheckMs; },
    present: () => { missingUntil = 0; seen = true; },
    seen: () => seen,
  };
}

export interface ProviderAdmission {
  admitted: boolean;
  eventId: number | null;
  reason?: string | null;
  policyReason?: string | null;
  accountReason?: string | null;
}

/** The shared provider gate could not decide (down, not installed, unreadable): not a budget answer. */
export function gateDown(g: ProviderAdmission): boolean {
  if (g.reason === "gate_unavailable") return true;
  if (g.reason === "call_policy") return g.policyReason === "policy_unavailable";
  if (g.reason === "store_policy") return g.policyReason === "gate_unavailable" || g.policyReason === "store_gate_not_installed";
  if (g.reason === "account_quota") return g.accountReason === "coordinator_unavailable" || g.accountReason === "coordinator_not_installed";
  return false;
}

export interface ProviderAnswer {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  body?: { cancel(): Promise<void> } | null;
  headers?: { get(name: string): string | null } | null;
}

export interface LiveDecodeDeps {
  /** INSTANT_VIN_FIXTURES=on: answer from the synthetic fixtures, never the provider. */
  fixtures: boolean;
  fixture(vin: string): unknown;
  /** A MarketCheck key is configured. */
  configured: boolean;
  /** INSTANT_VIN_DECODE_TIMEOUT_MS. */
  timeoutMs: number;
  claims: ClaimsProbe;
  claim(args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }>;
  /** instant_vin_claims (status, at) of the claim a request_id made. */
  claimRow(requestId: string): Promise<{ data: unknown; error: unknown }>;
  pull(args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }>;
  settle(args: { p_claim_id: number; p_outcome: string; p_http_status: number | null; p_latency_ms: number | null; p_provider_event_id: number | null }): Promise<unknown>;
  admit(opts?: { repeatConfirmed: boolean }): Promise<ProviderAdmission>;
  record(eventId: number | null, status: number | null, bodyText: string | null, note: string | null, headers: ProviderAnswer["headers"]): Promise<unknown>;
  /** The one NeoVIN request. Never retried. */
  request(signal: AbortSignal): Promise<ProviderAnswer>;
  /** Closes an admission whose request was never sent: it counts as no call and holds no quota. */
  release?(eventId: number | null): Promise<unknown>;
  nowMs?(): number;
  /**
   * Keeps the function alive until the promise settles (EdgeRuntime.waitUntil). When given, the
   * bookkeeping that follows the provider's answer (the provider ledger and the claim's
   * settlement, four database round trips) runs after the decode is returned instead of before
   * it. The answer never depended on them: each already fails quietly, and a claim nobody
   * settles is marked a possible charge by the ledger's own timeout. Absent, they are awaited.
   */
  defer?(work: Promise<unknown>): void;
}

const quietly = async (p: () => Promise<unknown>) => { try { await p(); } catch (_e) { /* bookkeeping never fails a decode */ } };

/**
 * The one MarketCheck NeoVIN purchase: fixtures, key, claim ledger (or the live per-pull gate
 * while the ledger is not installed), shared provider gate, then one request, sent only while
 * the request deadline has not passed and then given its whole timeout. Every outcome is
 * recorded on the provider ledger and, with a claim, settled: succeeded, rejected (404/422),
 * rate_limited, error (an HTTP error, or a request that failed before any answer), uncertain
 * (a timeout, or a 2xx whose body could not be read: it may have been charged), not_sent (the
 * gate refused, or the deadline had passed before the send).
 */
export async function liveDecode(d: LiveDecodeDeps, tenantId: string, vin: string, ctx: DecodeContext): Promise<DecodeOutcome> {
  if (d.fixtures) {
    const payload = d.fixture(vin);
    return payload ? { ok: true, payload, fixture: true, claimId: null } : { ok: false, reason: "provider_unsupported", detail: "no_fixture" };
  }
  if (!d.configured) return { ok: false, reason: "not_configured" };
  const nowMs = d.nowMs ?? (() => Date.now());

  let claim: ClaimAnswer = { kind: "missing" };
  if (!d.claims.skip()) {
    let answer: { data: unknown; error: unknown };
    try {
      answer = await d.claim({
        p_tenant_id: tenantId, p_vin: vin, p_via: ctx.via, p_request_id: ctx.requestId,
        p_actor_rep_id: ctx.actor.repId, p_actor_rooftop_id: ctx.actor.rooftopId, p_confirm_repurchase: ctx.confirmRepurchase,
        p_store_id: ctx.storeId ?? null,
      });
    } catch (_e) {
      answer = { data: null, error: { code: "thrown" } };
    }
    claim = claimDecision(answer);
    if (claim.kind !== "missing") { if (!answer.error) d.claims.present(); }
    // The ledger has answered in this isolate, so its absence is an outage: never the live gate.
    else if (d.claims.seen?.()) claim = { kind: "refused", outcome: { ok: false, reason: "gate_unavailable", detail: "claim_gate_unavailable" } };
    else d.claims.missing();
  }
  let claimId: number | null = null;
  if (claim.kind === "duplicate") {
    let row: { data: unknown; error: unknown };
    try { row = ctx.requestId ? await d.claimRow(ctx.requestId) : { data: null, error: { code: "no_request_id" } }; }
    catch (_e) { row = { data: null, error: { code: "thrown" } }; }
    return duplicateOutcome(row, nowMs());
  }
  if (claim.kind === "refused") return claim.outcome;
  if (claim.kind === "authorized") claimId = claim.claimId;
  else {
    let answer: { data: unknown; error: unknown };
    try { answer = await d.pull({ p_tenant_id: tenantId, p_vin: vin, p_via: ctx.via }); }
    catch (_e) { answer = { data: null, error: { code: "thrown" } }; }
    const pull = pullAuthorized(answer);
    if (!pull.ok) {
      return pull.reason === "pull_gate_unavailable"
        ? { ok: false, reason: "gate_unavailable", detail: pull.reason }
        : { ok: false, reason: "budget_refused", detail: pull.reason };
    }
  }
  const settle = (outcome: string, status: number | null, ms: number | null, eventId: number | null) => claimId === null
    ? Promise.resolve()
    : quietly(() => d.settle({ p_claim_id: claimId as number, p_outcome: outcome, p_http_status: status, p_latency_ms: ms, p_provider_event_id: eventId }));

  let gate: ProviderAdmission;
  try { gate = await d.admit({ repeatConfirmed: ctx.confirmRepurchase === true }); } catch (_e) { gate = { admitted: false, eventId: null, reason: "gate_unavailable" }; }
  if (!gate.admitted) {
    await settle("not_sent", null, null, null);
    if (gate.reason === "call_policy" && gate.policyReason === "vin_repeat_window") return { ok: false, reason: "already_decoded" };
    return gateDown(gate)
      ? { ok: false, reason: "gate_unavailable", detail: "provider_gate_unavailable" }
      : { ok: false, reason: "budget_refused", detail: gate.reason ?? null };
  }

  // The gates used up the deadline. Nothing is sent, so nothing is bought.
  if (ctx.remainingMs && ctx.remainingMs() <= 0) {
    await Promise.all([quietly(async () => d.release?.(gate.eventId)), settle("not_sent", null, null, gate.eventId)]);
    return { ok: false, reason: "deadline_exceeded" };
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), d.timeoutMs);
  const t = nowMs();
  const finish = async (outcome: string, status: number | null, bodyText: string | null, note: string | null, headers: ProviderAnswer["headers"]) => {
    // The latency is the provider's, taken now: the bookkeeping may run after the answer is returned.
    const ms = nowMs() - t;
    const work = Promise.all([
      quietly(() => d.record(gate.eventId, status, bodyText, note, headers ?? null)),
      settle(outcome, status, ms, gate.eventId),
    ]);
    if (d.defer) d.defer(work.catch(() => {})); else await work;
  };
  let res: ProviderAnswer;
  try {
    res = await d.request(abort.signal);
  } catch (_e) {
    clearTimeout(timer);
    // The exception text can carry the request URL, and with it the key: it is never logged or returned.
    // A timeout may still have been billed, so it is uncertain; a request that failed without an answer is an error.
    const timedOut = abort.signal.aborted;
    await finish(timedOut ? "uncertain" : "error", null, null, timedOut ? "timeout" : "network_error", null);
    return timedOut ? { ok: false, reason: "provider_timeout" } : { ok: false, reason: "provider_error", detail: "network" };
  }
  let payload: unknown = null;
  if (res.ok) {
    try { payload = await res.json(); } catch (_e) { payload = null; }
  } else {
    // An error answer's body is never read; it is released so the connection is not held.
    try { await res.body?.cancel(); } catch (_e) { /* already closed */ }
  }
  clearTimeout(timer);
  const headers = res.headers ?? null;
  if (res.status === 429) { await finish("rate_limited", 429, "rate limited", null, headers); return { ok: false, reason: "provider_rate_limited" }; }
  if (res.status === 404 || res.status === 422) { await finish("rejected", res.status, null, null, headers); return { ok: false, reason: "provider_unsupported" }; }
  if (!res.ok) { await finish("error", res.status, null, null, headers); return { ok: false, reason: "provider_error", detail: String(res.status) }; }
  if (!payload || typeof payload !== "object") {
    // Answered 2xx, so it may have been charged, but there is nothing to draw.
    const timedOut = abort.signal.aborted;
    await finish("uncertain", res.status, null, timedOut ? "timeout_reading_body" : "unreadable_body", headers);
    return timedOut ? { ok: false, reason: "provider_timeout" } : { ok: false, reason: "provider_error", detail: "unreadable" };
  }
  await finish("succeeded", res.status, null, null, headers);
  return { ok: true, payload, fixture: false, claimId };
}
