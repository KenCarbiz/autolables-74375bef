// Instant VIN request flow with every side effect injected, so the suite
// executes the real ordering: validate, authorize, switches, inventory,
// coordinated decode, bounded enrichment, compose, preview. Nothing is written
// anywhere by this module.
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
import {
  composeInstantVin, decideDecode, vinVerdict, INSTANT_VIN_CONTRACT,
  type EpaInput, type InstantVinComposition, type InstantVinState, type InventoryVerdict, type NhtsaInput,
} from "./contract.ts";
import { neovinBody } from "../_shared/neovinExtract.ts";
import { NHTSA_SAFETY_VERSION, type NhtsaFacts } from "../_shared/nhtsaSafety.ts";
import { openSession, sealSession, type DecodeSession, type EnrichmentState, type EnrichmentStatus } from "./session.ts";
import type { FactoryStickerRenderData, FactoryStickerRenderResult, FactoryStickerTheme } from "../_shared/factorySticker/lib/render/contract.ts";

export interface InstantVinSwitches { master: boolean; rooftop: boolean; automaticMiss: boolean }

export type DecodeRefusalReason =
  | "budget_refused" | "provider_unsupported" | "provider_timeout" | "provider_rate_limited" | "provider_error" | "not_configured"
  | "decode_in_flight" | "recently_decoded" | "charge_uncertain";
export type DecodeOutcome =
  | { ok: true; payload: unknown; fixture: boolean; claimId?: number | null }
  | { ok: false; reason: DecodeRefusalReason; detail?: string | null; retryAfterMs?: number | null };

export interface DecodeContext {
  via: "member" | "sister_app";
  confirmRepurchase: boolean;
  requestId: string | null;
  actor: { repId: string | null; rooftopId: string | null };
}

export interface PreviewRender { previewSvg: string; pages: number; fitOk: boolean }

export interface InstantVinDeps {
  now(): string;
  /** null when the caller is not authorized for this tenant. */
  authorize(): Promise<{ tenantId: string; via: "member" | "sister_app" } | null>;
  switches(tenantId: string): Promise<InstantVinSwitches>;
  /** The server's own answer about this tenant's inventory. A failed read is lookup_failure, never a miss. */
  inventory(tenantId: string, vin: string): Promise<InventoryVerdict>;
  decode(tenantId: string, vin: string, ctx: DecodeContext): Promise<DecodeOutcome>;
  epa(facts: { ymm: string; trim: string | null; payload: unknown }): Promise<EpaInput>;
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
}

export interface InstantVinMetric {
  want: Want; state: InstantVinState; reason: string | null; reused_session: boolean; decoded: boolean;
  total_ms: number; decode_ms: number | null; enrich_ms: number | null; render_ms: number | null;
}

export type Want = "preview" | "enrich" | "pdf";

export interface InstantVinRequest {
  vin: unknown; entryKind?: unknown; want?: unknown; session?: unknown;
  confirmRepurchase?: unknown; requestId?: unknown; actor?: unknown;
}

export interface InstantVinResponse {
  status: number;
  body: {
    contract: typeof INSTANT_VIN_CONTRACT;
    state: InstantVinState;
    reason?: string;
    want?: Want;
    result?: InstantVinComposition["result"];
    decoded_vin?: string | null;
    sticker?: { preview_svg: string; pages: number; pdf_base64?: string } | null;
    session?: string | null;
    session_expires_at?: string | null;
    session_reuse?: "issued" | "reused" | "unconfigured";
    enrichment?: EnrichmentState;
    retry_after_ms?: number;
    repurchase_requires_confirmation?: boolean;
    timings_ms?: Record<string, number>;
  };
}

const refusal = (status: number, state: InstantVinState, reason: string, extra: Partial<InstantVinResponse["body"]> = {}): InstantVinResponse =>
  ({ status, body: { contract: INSTANT_VIN_CONTRACT, state, reason, ...extra } });

const base64 = (bytes: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);

export const normalizeWant = (w: unknown): Want => (w === "pdf" ? "pdf" : w === "enrich" ? "enrich" : "preview");

const NHTSA_UNAVAILABLE = "request_failed";

type Settled<T> = { done: true; value: T } | { done: false };
function within<T>(p: Promise<T>, ms: number): Promise<Settled<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Settled<T>>((r) => { timer = setTimeout(() => r({ done: false }), Math.max(0, ms)); });
  return Promise.race([p.then((value): Settled<T> => ({ done: true, value })), late]).finally(() => clearTimeout(timer));
}

/** What the composed result needs for EPA: a final answer, "unavailable" (source down), or deferred (still running). */
function epaState(s: Settled<EpaInput>): { input: EpaInput; status: EnrichmentStatus } {
  if (!s.done) return { input: { error: "enrichment_deferred" }, status: "deferred" };
  const v = s.value;
  if (v && "error" in v && v.error === "timeout_or_network") return { input: v, status: "unavailable" };
  return { input: v, status: "complete" };
}
function nhtsaState(s: Settled<NhtsaInput>): { input: NhtsaInput; status: EnrichmentStatus } {
  if (!s.done) return { input: null, status: "deferred" };
  if (s.value && s.value.status === "unavailable") return { input: s.value, status: "unavailable" };
  return { input: s.value, status: "complete" };
}

interface Enriched { epa: EpaInput; nhtsa: NhtsaInput; enrichment: EnrichmentState; ms: number }

async function enrich(
  deps: InstantVinDeps, payload: unknown, budgetMs: number,
  prior?: { epa: EpaInput; nhtsa: NhtsaInput; enrichment: EnrichmentState },
): Promise<Enriched> {
  const t = Date.now();
  const p = neovinBody(payload);
  const year = text(p.year), make = text(p.make), model = text(p.model);
  if (!year || !make || !model) return { epa: null, nhtsa: null, enrichment: { epa: "not_applicable", nhtsa: "not_applicable" }, ms: 0 };
  // A final answer already in the session is kept; only deferred or unavailable sources are asked again.
  const keepEpa = prior && prior.enrichment.epa === "complete";
  const keepNhtsa = prior && prior.enrichment.nhtsa === "complete";
  const epaP: Promise<EpaInput> = keepEpa ? Promise.resolve(prior!.epa)
    : deps.epa({ ymm: `${year} ${make} ${model}`, trim: text(p.trim), payload }).catch((): EpaInput => ({ error: "timeout_or_network" }));
  const nhtsaP: Promise<NhtsaInput> = keepNhtsa ? Promise.resolve(prior!.nhtsa)
    // Body, doors and cab narrow the tested variant before a rating is chosen, not after.
    : deps.nhtsa({ year, make, model, drive: text(p.drivetrain), body: text(p.body_type), doors: text(p.doors), cab: text(p.cab_type) }).catch((): NhtsaInput => ({
      source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: deps.now(), status: "unavailable", ratings: null,
      safetyConcerns: [], vehicleIds: [], vehicleDescriptions: [], matchEvidence: NHTSA_UNAVAILABLE,
    }));
  const [e, n] = await Promise.all([within(epaP, budgetMs), within(nhtsaP, budgetMs)]);
  const es = epaState(e), ns = nhtsaState(n);
  return { epa: es.input, nhtsa: ns.input, enrichment: { epa: es.status, nhtsa: ns.status }, ms: Date.now() - t };
}

function decodeRefusal(outcome: DecodeOutcome & { ok: false }): InstantVinResponse {
  switch (outcome.reason) {
    case "decode_in_flight":
      return refusal(200, "provider_pending", outcome.reason, { retry_after_ms: outcome.retryAfterMs ?? 1500 });
    case "recently_decoded":
    case "charge_uncertain":
      return refusal(200, "unavailable", outcome.reason, { repurchase_requires_confirmation: true });
    case "provider_unsupported":
      return refusal(200, "unsupported", outcome.reason);
    case "budget_refused":
    case "not_configured":
      return refusal(200, "disabled", outcome.reason);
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
  const t0 = Date.now();
  const want = normalizeWant(req.want);
  const out = await route(req, want, deps, t0);
  const timings = out.body.timings_ms;
  deps.metric?.({
    want, state: out.body.state, reason: out.body.reason ?? null,
    reused_session: out.body.session_reuse === "reused", decoded: !!timings && typeof timings.decode === "number",
    total_ms: Date.now() - t0, decode_ms: timings?.decode ?? null, enrich_ms: timings?.enrich ?? null, render_ms: timings?.render ?? null,
  });
  return out;
}

async function route(req: InstantVinRequest, want: Want, deps: InstantVinDeps, t0: number): Promise<InstantVinResponse> {
  const entryKind = req.entryKind === "stock" ? "stock" : "vin";
  const verdict = vinVerdict(req.vin);
  if (entryKind === "stock") return refusal(400, "confirmed_miss", "stock_entry");
  if (!verdict.ok) return refusal(400, "candidate", `invalid_vin:${verdict.reason}`);
  const vin = verdict.vin;

  const who = await deps.authorize();
  if (!who) return refusal(403, "unauthorized", "unauthorized");
  const sw = await deps.switches(who.tenantId);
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
  if (req.session !== undefined && req.session !== null && req.session !== "") {
    const opened = await openSession(deps.sessionKey, req.session, { tenantId: who.tenantId, vin, now: deps.now() });
    if (!opened.ok) return refusal(200, "unavailable", opened.reason, { want });
    return fromSession(opened.session, req.session as string, want, deps, t0);
  }
  if (want === "enrich") return refusal(400, "unavailable", "session_missing", { want });

  const inventory = await deps.inventory(who.tenantId, vin);
  const admitted = gate(inventory);
  if (!admitted.admit) return refusal(200, admitted.state, admitted.reason);
  const tInventory = Date.now();

  const ctx: DecodeContext = {
    via: who.via, confirmRepurchase: req.confirmRepurchase === true,
    requestId: typeof req.requestId === "string" && /^[0-9a-f-]{36}$/i.test(req.requestId) ? req.requestId.toLowerCase() : null,
    actor: parseActor(req.actor),
  };
  const key = `${who.tenantId}:${vin}`;
  let decoding = deps.inflight.get(key);
  const joined = !!decoding;
  if (!decoding) {
    decoding = deps.decode(who.tenantId, vin, ctx);
    deps.inflight.set(key, decoding);
    decoding.finally(() => { if (deps.inflight.get(key) === decoding) deps.inflight.delete(key); }).catch(() => {});
  }
  const decoded = await decoding;
  const tDecode = Date.now();
  if (!decoded.ok) {
    deps.log("instant_vin_decode_refused", { reason: decoded.reason, via: who.via, joined });
    return decodeRefusal(decoded);
  }

  const enriched = await enrich(deps, decoded.payload, deps.enrichBudgetMs);
  const tEnrich = Date.now();
  const session: DecodeSession = {
    v: 1, tenant_id: who.tenantId, vin, claim_id: decoded.claimId ?? null, decoded_at: deps.now(),
    expires_at: new Date(Date.parse(deps.now()) + deps.sessionTtlMs).toISOString(), fixture: decoded.fixture,
    payload: decoded.payload, epa: enriched.epa, nhtsa: enriched.nhtsa, enrichment: enriched.enrichment,
  };
  const built = await build(session, want, deps);
  const tRender = Date.now();
  const sealed = deps.sessionKey ? await sealSession(deps.sessionKey, session) : null;
  deps.log("instant_vin_resolved", { state: built.body.state, via: who.via, fixture: decoded.fixture, joined, total_ms: tRender - t0 });
  return {
    status: built.status,
    body: {
      ...built.body,
      session: sealed, session_expires_at: sealed ? session.expires_at : null, session_reuse: sealed ? "issued" : "unconfigured",
      timings_ms: { inventory: tInventory - t0, decode: tDecode - tInventory, enrich: tEnrich - tDecode, render: tRender - tEnrich, total: tRender - t0 },
    },
  };
}

async function fromSession(s: DecodeSession, token: string, want: Want, deps: InstantVinDeps, t0: number): Promise<InstantVinResponse> {
  let next = s;
  let tEnrich = Date.now();
  if (want === "enrich") {
    const e = await enrich(deps, s.payload, deps.enrichFullBudgetMs, s);
    next = { ...s, epa: e.epa, nhtsa: e.nhtsa, enrichment: e.enrichment };
    tEnrich = Date.now();
  }
  const built = await build(next, want, deps);
  const tRender = Date.now();
  // Enrichment changes what is sealed, so it gets a fresh token with the ORIGINAL expiry; a PDF reuses the token it was given.
  const sealed = want === "enrich" && deps.sessionKey ? await sealSession(deps.sessionKey, next) : token;
  return {
    status: built.status,
    body: {
      ...built.body, session: sealed, session_expires_at: s.expires_at, session_reuse: "reused",
      timings_ms: { enrich: tEnrich - t0, render: tRender - tEnrich, total: tRender - t0 },
    },
  };
}

async function build(s: DecodeSession, want: Want, deps: InstantVinDeps): Promise<InstantVinResponse> {
  let composed: InstantVinComposition;
  try {
    composed = composeInstantVin({ vin: s.vin, payload: s.payload, epa: s.epa, nhtsa: s.nhtsa, now: deps.now(), fixture: s.fixture });
  } catch (e) {
    const detail = e instanceof Error ? e.message : "compose_failed";
    deps.log("instant_vin_compose_failed", { detail: detail.slice(0, 120) });
    // A fixed code to the caller; the exception text stays in the log.
    return refusal(200, "unavailable", detail === "instant_vin_vin_mismatch" ? "decoded_vin_mismatch" : "compose_failed", { want });
  }
  const decodedVin = text(neovinBody(s.payload).vin)?.toUpperCase() ?? null;
  let sticker: InstantVinResponse["body"]["sticker"] = null;
  let state: InstantVinState = composed.result.state;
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
  return {
    status: 200,
    body: {
      contract: INSTANT_VIN_CONTRACT, state, want, decoded_vin: decodedVin,
      result: { ...composed.result, state: state as InstantVinComposition["result"]["state"] },
      sticker, enrichment: s.enrichment,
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
 * function does not exist yet (PostgREST PGRST202), so the caller can use the live per-pull gate;
 * every other error refuses.
 */
export function claimDecision(answer: { data: unknown; error: unknown }): ClaimAnswer {
  const err = answer.error as { code?: unknown } | null;
  if (err) return err.code === "PGRST202" ? { kind: "missing" } : { kind: "refused", outcome: { ok: false, reason: "budget_refused", detail: "claim_gate_unavailable" } };
  const row = Array.isArray(answer.data) ? answer.data[0] : answer.data;
  if (!row || typeof row !== "object") return { kind: "refused", outcome: { ok: false, reason: "budget_refused", detail: "claim_gate_unavailable" } };
  const r = row as { decision?: unknown; claim_id?: unknown; reason?: unknown; retry_after_ms?: unknown };
  const reason = typeof r.reason === "string" && r.reason ? r.reason : null;
  switch (r.decision) {
    case "authorized":
      return typeof r.claim_id === "number" && Number.isInteger(r.claim_id) && r.claim_id > 0
        ? { kind: "authorized", claimId: r.claim_id }
        : { kind: "refused", outcome: { ok: false, reason: "budget_refused", detail: "claim_gate_unavailable" } };
    case "in_flight":
      return { kind: "refused", outcome: { ok: false, reason: "decode_in_flight", retryAfterMs: typeof r.retry_after_ms === "number" ? r.retry_after_ms : 1500 } };
    case "recently_decoded":
      return { kind: "refused", outcome: { ok: false, reason: "recently_decoded" } };
    case "charge_uncertain":
      return { kind: "refused", outcome: { ok: false, reason: "charge_uncertain" } };
    default:
      return { kind: "refused", outcome: { ok: false, reason: "budget_refused", detail: reason ? `claim_${reason}` : "claim_refused" } };
  }
}
