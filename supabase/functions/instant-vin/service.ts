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
import {
  composeInstantVin, decideDecode, vinVerdict, INSTANT_VIN_CONTRACT, INSTANT_VIN_TEMPLATE_VERSION,
  type EpaInput, type InstantVinComposition, type InstantVinState, type InventoryVerdict, type NhtsaInput,
} from "./contract.ts";
import { neovinBody } from "../_shared/neovinExtract.ts";
import { NHTSA_SAFETY_VERSION, type NhtsaFacts } from "../_shared/nhtsaSafety.ts";
import {
  openSession, sealSession, type DecodeSession, type EnrichmentSources, type EnrichmentState, type EnrichmentStatus,
} from "./session.ts";
import { decodeRevision, EPA_LIVE, NHTSA_LIVE, type DataRevision } from "./revision.ts";
import type { FactoryStickerRenderData, FactoryStickerRenderResult, FactoryStickerTheme } from "../_shared/factorySticker/lib/render/contract.ts";

export interface InstantVinSwitches {
  master: boolean;
  rooftop: boolean;
  automaticMiss: boolean;
  /** dealer_profiles.settings.instant_vin.sister_apps.autofilm === true. Anything else refuses AutoFilm. */
  autofilm?: boolean;
}

export type Via = "member" | "sister_app";

export type DecodeRefusalReason =
  | "budget_refused" | "provider_unsupported" | "provider_timeout" | "provider_rate_limited" | "provider_error" | "not_configured"
  | "decode_in_flight" | "recently_decoded" | "charge_uncertain";
export type DecodeOutcome =
  | { ok: true; payload: unknown; fixture: boolean; claimId?: number | null }
  | { ok: false; reason: DecodeRefusalReason; detail?: string | null; retryAfterMs?: number | null };

export interface DecodeContext {
  via: Via;
  confirmRepurchase: boolean;
  requestId: string | null;
  actor: { repId: string | null; rooftopId: string | null };
}

export interface PreviewRender { previewSvg: string; pages: number; fitOk: boolean }

export type EpaFacts = { ymm: string; trim: string | null; payload: unknown };

export interface InstantVinDeps {
  now(): string;
  /** null when the caller is not authorized for this tenant. */
  authorize(): Promise<{ tenantId: string; via: Via } | null>;
  switches(tenantId: string): Promise<InstantVinSwitches>;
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
}

export interface InstantVinMetric {
  want: Want; state: InstantVinState; reason: string | null; reused_session: boolean; decoded: boolean;
  total_ms: number; decode_ms: number | null; enrich_ms: number | null; render_ms: number | null;
}

export type Want = "preview" | "enrich" | "pdf";

export interface InstantVinRequest {
  vin: unknown; entryKind?: unknown; want?: unknown; session?: unknown; mode?: unknown;
  confirmRepurchase?: unknown; requestId?: unknown; actor?: unknown;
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
    const live = await deps.epa(facts).catch((): EpaInput => ({ error: "timeout_or_network" }));
    return [live, live && !("error" in live && live.error === "timeout_or_network") ? EPA_LIVE : "none"];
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
  const es = epaState(e), ns = nhtsaState(n);
  const timings: Timings = { enrich: clock() - t0 };
  if (e.done && e.value.ms !== null) timings.epa = e.value.ms;
  if (n.done && n.value.ms !== null) timings.nhtsa = n.value.ms;
  return {
    epa: es.input, nhtsa: ns.input, enrichment: { epa: es.status, nhtsa: ns.status },
    sources: { epa: es.source, nhtsa: ns.source }, timings,
  };
}

// The ledger's own decision rides along as detail; a provider gate's reason never does.
const LEDGER_DETAIL = /^(pull|claim)_[a-z_]+$/;
const DETAILED: ReadonlySet<DecodeRefusalReason> = new Set(["budget_refused", "decode_in_flight", "recently_decoded", "charge_uncertain"]);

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
      return refusal(200, "unavailable", outcome.reason, { ...extra, repurchase_requires_confirmation: true });
    case "provider_unsupported":
      return refusal(200, "unsupported", outcome.reason);
    case "budget_refused":
    case "not_configured":
      return refusal(200, "disabled", outcome.reason, extra);
    default:
      return refusal(200, "unavailable", outcome.reason);
  }
}

function parseActor(a: unknown): DecodeContext["actor"] {
  const o = a && typeof a === "object" ? a as Record<string, unknown> : {};
  const id = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v.toLowerCase() : null);
  return { repId: id(o.rep_id), rooftopId: id(o.rooftop_id) };
}

export async function runInstantVin(req: InstantVinRequest, deps: InstantVinDeps): Promise<InstantVinResponse> {
  const clock = deps.clock ?? defaultClock;
  const t0 = clock();
  const want = normalizeWant(req.want);
  const t: Timings = {};
  const out = await route(req, want, deps, t0, t);
  t.total = clock() - t0;
  const body = out.body;
  if (body.result) body.timings_ms = rounded(t);
  deps.observe?.({ ...t }, want);
  deps.metric?.({
    want, state: body.state, reason: body.reason ?? null,
    reused_session: body.session_reuse === "reused", decoded: !!body.result && body.session_reuse !== "reused",
    total_ms: Math.round(t.total), decode_ms: ms(t.decode), enrich_ms: ms(t.enrich), render_ms: ms(t.render),
  });
  return out;
}

async function route(req: InstantVinRequest, want: Want, deps: InstantVinDeps, t0: number, t: Timings): Promise<InstantVinResponse> {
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
  const who = await deps.authorize();
  t.authorize = clock() - s;
  if (!who) return refusal(403, "unauthorized", "unauthorized");
  s = clock();
  const sw = await deps.switches(who.tenantId);
  t.switches = clock() - s;
  // A sister app proves it holds the shared secret, not which rooftop its user works for, so the
  // rooftop must have bound it. Refused before a session opens and before inventory, the ledger or
  // the provider is reached.
  if (who.via === "sister_app" && sw.autofilm !== true) return refusal(403, "unauthorized", "sister_app_not_enabled");
  const gate = (inventory: InventoryVerdict) => decideDecode({
    entryKind, vin: verdict, inventory, authorized: true,
    masterEnabled: sw.master, rooftopEnabled: sw.rooftop, automaticMissEnabled: sw.automaticMiss,
  });
  // Switches are answered before anything else, so a disabled rooftop costs nothing and the
  // emergency stop also stops session reuse.
  const pre = gate("confirmed_miss");
  if (!pre.admit) return refusal(pre.reason === "disabled" ? 403 : 400, pre.state, pre.reason);

  // A presented session is the only way to enrichment and to a PDF of an earlier decode. A bad
  // session is refused; it never falls through to buying a new decode.
  if (presented) {
    s = clock();
    const opened = await openSession(deps.sessionKey, req.session, { tenantId: who.tenantId, vin, now: deps.now() });
    t.open = clock() - s;
    if (!opened.ok) return refusal(200, "unavailable", opened.reason, { want });
    return fromSession(opened.session, req.session as string, want, deps, t);
  }
  if (want === "enrich") return refusal(400, "unavailable", "session_missing", { want });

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
    via: who.via, confirmRepurchase: req.confirmRepurchase === true,
    requestId: typeof req.requestId === "string" && /^[0-9a-f-]{36}$/i.test(req.requestId) ? req.requestId.toLowerCase() : null,
    actor: parseActor(req.actor),
  };
  const key = `${who.tenantId}:${vin}`;
  s = clock();
  let decoding = deps.inflight.get(key);
  const joined = !!decoding;
  if (!decoding) {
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

  const enriched = await enrich(deps, decoded.payload, deps.enrichBudgetMs);
  Object.assign(t, enriched.timings);
  const session: DecodeSession = {
    v: 1, tenant_id: who.tenantId, vin, claim_id: decoded.claimId ?? null, decoded_at: deps.now(),
    expires_at: new Date(Date.parse(deps.now()) + deps.sessionTtlMs).toISOString(), fixture: decoded.fixture,
    payload: decoded.payload, epa: enriched.epa, nhtsa: enriched.nhtsa, enrichment: enriched.enrichment, sources: enriched.sources,
  };
  const built = await build(session, want, deps, t);
  deps.log("instant_vin_resolved", { state: built.body.state, via: who.via, fixture: decoded.fixture, joined, total_ms: Math.round(clock() - t0) });
  if (!built.body.result) return built;
  s = clock();
  const sealed = deps.sessionKey ? await sealSession(deps.sessionKey, session) : null;
  t.seal = clock() - s;
  return {
    status: built.status,
    body: {
      ...built.body,
      session: sealed, session_expires_at: sealed ? session.expires_at : null, session_reuse: sealed ? "issued" : "unconfigured",
    },
  };
}

async function fromSession(s: DecodeSession, token: string, want: Want, deps: InstantVinDeps, t: Timings): Promise<InstantVinResponse> {
  let next = s;
  if (want === "enrich") {
    const e = await enrich(deps, s.payload, deps.enrichFullBudgetMs, s);
    next = { ...s, epa: e.epa, nhtsa: e.nhtsa, enrichment: e.enrichment, sources: e.sources };
    Object.assign(t, e.timings);
  }
  const built = await build(next, want, deps, t);
  if (!built.body.result) return built;
  // Enrichment changes what is sealed, so it gets a fresh token with the ORIGINAL expiry; a PDF reuses the token it was given.
  const sealed = want === "enrich" && deps.sessionKey ? await sealSession(deps.sessionKey, next) : token;
  return {
    status: built.status,
    body: { ...built.body, session: sealed, session_expires_at: s.expires_at, session_reuse: "reused" },
  };
}

async function build(s: DecodeSession, want: Want, deps: InstantVinDeps, t: Timings): Promise<InstantVinResponse> {
  const clock = deps.clock ?? defaultClock;
  let st = clock();
  let composed: InstantVinComposition;
  try {
    // Composed as of the decode, so the session's later PDF carries the same result as its preview.
    composed = composeInstantVin({ vin: s.vin, payload: s.payload, epa: s.epa, nhtsa: s.nhtsa, now: s.decoded_at, fixture: s.fixture });
  } catch (e) {
    const detail = e instanceof Error ? e.message : "compose_failed";
    deps.log("instant_vin_compose_failed", { detail: detail.slice(0, 120) });
    // A fixed code to the caller; the exception text stays in the log.
    return refusal(200, "unavailable", detail === "instant_vin_vin_mismatch" ? "decoded_vin_mismatch" : "compose_failed", { want });
  }
  t.compose = clock() - st;
  const decodedVin = text(neovinBody(s.payload).vin)?.toUpperCase() ?? null;
  let sticker: Body["sticker"] = null;
  let state: InstantVinState = composed.result.state;
  st = clock();
  if (composed.render) {
    try {
      if (want === "pdf") {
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
      data_revision: { decode: await decodeRevision(s.payload), epa: sources.epa, nhtsa: sources.nhtsa, templates: INSTANT_VIN_TEMPLATE_VERSION },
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
  | { kind: "missing" };

/**
 * The claim ledger's answer (instant_vin_claim_decode, PROPOSED). "missing" only when the
 * function does not exist yet (PostgREST PGRST202, Postgres 42883), so the caller can use the
 * live per-pull gate; every other error refuses. Every refusal names the ledger's decision in
 * detail as claim_<decision>.
 */
export function claimDecision(answer: { data: unknown; error: unknown }): ClaimAnswer {
  const unavailable: ClaimAnswer = { kind: "refused", outcome: { ok: false, reason: "budget_refused", detail: "claim_gate_unavailable" } };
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
      return {
        kind: "refused",
        outcome: { ok: false, reason: "decode_in_flight", detail, retryAfterMs: typeof r.retry_after_ms === "number" && r.retry_after_ms > 0 ? r.retry_after_ms : 1500 },
      };
    case "recently_decoded":
      return { kind: "refused", outcome: { ok: false, reason: "recently_decoded", detail } };
    case "charge_uncertain":
      return { kind: "refused", outcome: { ok: false, reason: "charge_uncertain", detail } };
    default:
      return { kind: "refused", outcome: { ok: false, reason: "budget_refused", detail } };
  }
}
