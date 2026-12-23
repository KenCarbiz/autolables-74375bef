// Instant VIN request flow with every side effect injected, so the suite
// executes the real ordering: validate, authorize, switches, sister-app
// binding, inventory, pull gate, decode, enrich, compose, preview, and the PDF
// only when asked. A render request redraws a signed reuse token and touches
// none of inventory, the pull ledger, the provider, EPA or NHTSA. Nothing is
// written to inventory and no decode is stored.
import {
  composeInstantVin, decideDecode, vinVerdict, INSTANT_VIN_CONTRACT, INSTANT_VIN_TEMPLATE_VERSION,
  type EpaInput, type InstantVinComposition, type InstantVinState, type InventoryVerdict, type NhtsaInput,
} from "./contract.ts";
import { NHTSA_SAFETY_VERSION } from "../_shared/nhtsaSafety.ts";
import type { FactoryStickerRenderData, FactoryStickerRenderResult, FactoryStickerTheme } from "../_shared/factorySticker/lib/render/contract.ts";
import type { StagedSticker } from "./preview.ts";
import type { Via } from "./ledger.ts";
import { issueReuseToken, verifyReuseToken } from "./reuse.ts";
import { dataRevision, decodeRevision, EPA_LIVE, NHTSA_LIVE, type DataRevision } from "./revision.ts";

export { pullAuthorized } from "./ledger.ts";
export type { Via } from "./ledger.ts";

export interface InstantVinSwitches {
  master: boolean;
  rooftop: boolean;
  automaticMiss: boolean;
  /** dealer_profiles.settings.instant_vin.sister_apps.autofilm === true. Anything else refuses AutoFilm. */
  autofilm?: boolean;
}

export interface DecodeTimings { pull_gate?: number; provider?: number }
export type DecodeRefusalReason =
  | "budget_refused" | "provider_unsupported" | "provider_timeout" | "provider_rate_limited" | "provider_error" | "not_configured"
  | "in_flight" | "duplicate_recent_pull";
export type DecodeOutcome =
  | { ok: true; payload: unknown; fixture: boolean; timings?: DecodeTimings; settle?: Promise<unknown> }
  | { ok: false; reason: DecodeRefusalReason; detail?: string | null; retryAfterSeconds?: number | null; timings?: DecodeTimings; settle?: Promise<unknown> };

type EpaFacts = { ymm: string; trim: string | null; payload: unknown };
type NhtsaCar = { year: string; make: string; model: string; drive: string | null };

export interface InstantVinDeps {
  now(): string;
  /** null when the caller is not authorized for this tenant. */
  authorize(): Promise<{ tenantId: string; via: Via } | null>;
  switches(tenantId: string): Promise<InstantVinSwitches>;
  /** The server's own answer about this tenant's inventory. A failed read is lookup_failure, never a miss. */
  inventory(tenantId: string, vin: string): Promise<InventoryVerdict>;
  decode(tenantId: string, vin: string, via: Via): Promise<DecodeOutcome>;
  epa(facts: EpaFacts): Promise<EpaInput>;
  nhtsa(car: NhtsaCar): Promise<NhtsaInput>;
  /** Preview first, PDF on demand. Preferred over render when both are given. */
  renderStaged?(data: FactoryStickerRenderData, theme: FactoryStickerTheme): Promise<StagedSticker>;
  /** The full pipeline, PDF included. */
  render?(data: FactoryStickerRenderData, theme: FactoryStickerTheme): Promise<FactoryStickerRenderResult>;
  /** INSTANT_VIN_REUSE_SECRET and its TTL; absent means no token is issued and render answers reuse_unavailable. */
  reuse?: { secret: string; ttlSeconds: number } | null;
  /** INSTANT_VIN_REFERENCE === "local": ask the bundled government index first, per dataset. */
  referenceLocal?: boolean;
  /** null: the dataset does not cover this vehicle, so the live source answers. */
  referenceEpa?(facts: EpaFacts): Promise<EpaInput | null>;
  referenceNhtsa?(car: NhtsaCar & { payload?: unknown }): Promise<NhtsaInput | null>;
  referenceRevision?(): { epa: string | null; nhtsa: string | null };
  /** Shared across concurrent requests in one isolate, keyed by tenant and VIN, so a preview and a PDF buy one decode. */
  inflight: Map<string, Promise<InstantVinCore>>;
  log(event: string, fields: Record<string, string | number | boolean | null>): void;
  clock?(): number;
  /** Unrounded stage timings of each answered request, for measurement. */
  observe?(timings: Record<string, number>, mode: "lookup" | "render"): void;
}

export interface InstantVinRequest { vin: unknown; entryKind?: unknown; want?: unknown; mode?: unknown; reuseToken?: unknown }

export interface InstantVinResponse {
  status: number;
  body: {
    contract: typeof INSTANT_VIN_CONTRACT;
    state: InstantVinState;
    reason?: string;
    result?: InstantVinComposition["result"];
    sticker?: { preview_svg?: string; pages: number; pdf_base64?: string } | null;
    timings_ms?: Record<string, number>;
    data_revision?: DataRevision;
    reuse_token?: string;
    reuse_expires_at?: string;
    retry_after_seconds?: number;
    detail?: string;
  };
}

type Timings = Record<string, number>;
export type InstantVinCore =
  | { kind: "refused"; response: InstantVinResponse; timings: Timings }
  | {
    kind: "ready";
    composed: InstantVinComposition;
    state: InstantVinState;
    /** Present only when the approved template laid the page out and the preview drew. */
    staged: StagedSticker | null;
    revision: DataRevision;
    fixture: boolean;
    timings: Timings;
  };

const refusal = (status: number, state: InstantVinState, reason: string): InstantVinResponse =>
  ({ status, body: { contract: INSTANT_VIN_CONTRACT, state, reason } });

const base64 = (bytes: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const defaultClock = () => performance.now();
const rounded = (t: Timings): Timings => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.max(0, Math.round(v))]));
const settled = async (p: Promise<unknown> | undefined) => { if (p) await p.catch(() => null); };

const stageWith = (deps: InstantVinDeps) => async (data: FactoryStickerRenderData, theme: FactoryStickerTheme): Promise<StagedSticker> => {
  if (deps.renderStaged) return deps.renderStaged(data, theme);
  if (!deps.render) throw new Error("instant_vin_no_renderer");
  const r = await deps.render(data, theme);
  return { layout: r.layout, svg: () => r.previewSvg, pdf: async () => r.pdfBytes };
};

const nhtsaUnavailable = (deps: InstantVinDeps): NhtsaInput => ({
  source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: deps.now(), status: "unavailable", ratings: null,
  safetyConcerns: [], vehicleIds: [], vehicleDescriptions: [], matchEvidence: "request_failed",
});

export function runInstantVin(req: InstantVinRequest, deps: InstantVinDeps): Promise<InstantVinResponse> {
  if (req.mode === "render") return runRender(req, deps);
  if (req.mode !== undefined && req.mode !== null && req.mode !== "lookup") return Promise.resolve(refusal(400, "unavailable", "invalid_mode"));
  return runLookup(req, deps);
}

// Who is asking, for which tenant, and whether that tenant has this switched on.
async function admitCaller(deps: InstantVinDeps, t: Timings, clock: () => number) {
  let s = clock();
  const who = await deps.authorize();
  t.authorize = clock() - s;
  if (!who) return { refused: refusal(403, "unauthorized", "unauthorized") } as const;
  s = clock();
  const sw = await deps.switches(who.tenantId);
  t.switches = clock() - s;
  // A sister app proves it holds the shared secret, not which rooftop its user works for, so the
  // rooftop must have bound it. Refused before inventory, the pull ledger or the provider is reached.
  if (who.via === "sister_app" && sw.autofilm !== true) return { refused: refusal(403, "unauthorized", "sister_app_not_enabled") } as const;
  return { who, sw } as const;
}

async function runLookup(req: InstantVinRequest, deps: InstantVinDeps): Promise<InstantVinResponse> {
  const clock = deps.clock ?? defaultClock;
  const t0 = clock();
  const entryKind = req.entryKind === "stock" ? "stock" : "vin";
  const verdict = vinVerdict(req.vin);
  if (entryKind === "stock") return refusal(400, "confirmed_miss", "stock_entry");
  if (!verdict.ok) return refusal(400, "candidate", `invalid_vin:${verdict.reason}`);
  const vin = verdict.vin;
  const wantPdf = req.want === "pdf";

  const t: Timings = {};
  const caller = await admitCaller(deps, t, clock);
  if ("refused" in caller) return caller.refused!;
  const { who, sw } = caller;
  const gate = (inventory: InventoryVerdict) => decideDecode({
    entryKind, vin: verdict, inventory, authorized: true,
    masterEnabled: sw.master, rooftopEnabled: sw.rooftop, automaticMissEnabled: sw.automaticMiss,
  });
  // Switches are answered before inventory is read, so a disabled rooftop costs nothing.
  const pre = gate("confirmed_miss");
  if (!pre.admit) return refusal(pre.reason === "disabled" ? 403 : 400, pre.state, pre.reason);

  // One decode per tenant and VIN in this isolate, whatever each caller wants back.
  const key = `${who.tenantId}:${vin}`;
  let core = deps.inflight.get(key);
  if (!core) {
    const started = resolveCore(who.tenantId, vin, who.via, gate, deps, clock);
    core = started;
    deps.inflight.set(key, started);
    started.finally(() => { if (deps.inflight.get(key) === started) deps.inflight.delete(key); }).catch(() => null);
  }
  const c = await core;
  Object.assign(t, c.timings);
  if (c.kind === "refused") {
    t.total = clock() - t0;
    deps.observe?.({ ...t }, "lookup");
    return c.response;
  }

  let state = c.state;
  let sticker: InstantVinResponse["body"]["sticker"] = null;
  if (c.staged) {
    sticker = { preview_svg: c.staged.svg(), pages: c.staged.layout.pages };
    if (wantPdf) {
      const s = clock();
      try {
        sticker.pdf_base64 = base64(await c.staged.pdf());
      } catch (_e) {
        sticker = null;
        state = "unsupported";
      }
      t.render_pdf = clock() - s;
    }
  }
  const result = { ...c.composed.result, state: state as InstantVinComposition["result"]["state"] };
  const body: InstantVinResponse["body"] = { contract: INSTANT_VIN_CONTRACT, state, result, sticker };

  let reuse: { token: string; expiresAt: string } | null = null;
  if (deps.reuse?.secret && sticker && c.composed.render) {
    const s = clock();
    const iat = Math.floor(Date.parse(deps.now()) / 1000);
    const exp = iat + deps.reuse.ttlSeconds;
    reuse = {
      token: await issueReuseToken(deps.reuse.secret, {
        v: 1, tid: who.tenantId, vin, via: who.via, iat, exp, rev: c.revision, result, render: c.composed.render,
      }),
      expiresAt: new Date(exp * 1000).toISOString(),
    };
    t.reuse_token = clock() - s;
  }
  t.total = clock() - t0;
  t.enrich = Math.max(t.epa ?? 0, t.nhtsa ?? 0);
  t.compose_render = (t.compose ?? 0) + (t.render_preview ?? 0) + (t.render_pdf ?? 0);
  deps.log("instant_vin_resolved", { state, via: who.via, fixture: c.fixture, total_ms: Math.round(t.total) });
  deps.observe?.({ ...t }, "lookup");
  body.timings_ms = rounded(t);
  body.data_revision = c.revision;
  if (reuse) {
    body.reuse_token = reuse.token;
    body.reuse_expires_at = reuse.expiresAt;
  }
  return { status: 200, body };
}

async function resolveCore(
  tenantId: string, vin: string, via: Via,
  gate: (inventory: InventoryVerdict) => ReturnType<typeof decideDecode>,
  deps: InstantVinDeps, clock: () => number,
): Promise<InstantVinCore> {
  const t: Timings = {};
  let s = clock();
  let inventory: InventoryVerdict;
  try {
    inventory = await deps.inventory(tenantId, vin);
  } catch (_e) {
    inventory = "lookup_failure";
  }
  t.inventory = clock() - s;
  const admitted = gate(inventory);
  if (!admitted.admit) return { kind: "refused", response: refusal(200, admitted.state, admitted.reason), timings: t };

  s = clock();
  let decoded: DecodeOutcome;
  try {
    decoded = await deps.decode(tenantId, vin, via);
  } catch (_e) {
    decoded = { ok: false, reason: "provider_error" };
  }
  const decodeWall = clock() - s;
  t.pull_gate = decoded.timings?.pull_gate ?? 0;
  t.decode = decoded.timings?.provider ?? Math.max(0, decodeWall - t.pull_gate);
  try {
    if (!decoded.ok) {
      deps.log("instant_vin_decode_refused", { reason: decoded.reason, via, detail: decoded.detail ?? null });
      const state: InstantVinState = decoded.reason === "provider_unsupported" ? "unsupported"
        : decoded.reason === "budget_refused" || decoded.reason === "not_configured" ? "disabled" : "unavailable";
      const response = refusal(200, state, decoded.reason);
      if (decoded.reason === "budget_refused" && typeof decoded.detail === "string" && /^pull_[a-z_]+$/.test(decoded.detail)) {
        response.body.detail = decoded.detail;
      }
      if ((decoded.reason === "in_flight" || decoded.reason === "duplicate_recent_pull") && typeof decoded.retryAfterSeconds === "number") {
        response.body.retry_after_seconds = decoded.retryAfterSeconds;
      }
      return { kind: "refused", response, timings: t };
    }
    return await buildReady(vin, decoded, deps, clock, t);
  } finally {
    await settled(decoded.settle);
  }
}

async function buildReady(
  vin: string, decoded: Extract<DecodeOutcome, { ok: true }>, deps: InstantVinDeps, clock: () => number, t: Timings,
): Promise<InstantVinCore> {
  const revisionDecode = decodeRevision(decoded.payload);
  const p = (decoded.payload && typeof decoded.payload === "object" ? decoded.payload : {}) as Record<string, unknown>;
  const year = text(p.year), make = text(p.make), model = text(p.model);
  let epa: EpaInput = null, nhtsa: NhtsaInput = null;
  let epaSource = "none", nhtsaSource = "none";
  if (year && make && model) {
    let ref: { epa: string | null; nhtsa: string | null } = { epa: null, nhtsa: null };
    if (deps.referenceLocal && deps.referenceRevision) {
      try { ref = deps.referenceRevision(); } catch (_e) { /* no revision: the live sources answer */ }
    }
    const facts: EpaFacts = { ymm: `${year} ${make} ${model}`, trim: text(p.trim), payload: decoded.payload };
    const car: NhtsaCar = { year, make, model, drive: text(p.drivetrain) };
    const epaStage = async (): Promise<[EpaInput, string]> => {
      if (ref.epa && deps.referenceEpa) {
        try {
          const hit = await deps.referenceEpa(facts);
          if (hit) return [hit, `local:${ref.epa}`];
        } catch (_e) { /* the live source answers instead */ }
      }
      try {
        const live = await deps.epa(facts);
        return [live, live && !("error" in live && live.error === "timeout_or_network") ? EPA_LIVE : "none"];
      } catch (_e) {
        return [{ error: "timeout_or_network" }, "none"];
      }
    };
    const nhtsaStage = async (): Promise<[NhtsaInput, string]> => {
      if (ref.nhtsa && deps.referenceNhtsa) {
        try {
          const hit = await deps.referenceNhtsa({ ...car, payload: decoded.payload });
          if (hit) return [hit, `local:${ref.nhtsa}`];
        } catch (_e) { /* the live source answers instead */ }
      }
      try {
        const live = await deps.nhtsa(car);
        return [live, live && live.status !== "unavailable" ? NHTSA_LIVE : "none"];
      } catch (_e) {
        return [nhtsaUnavailable(deps), "none"];
      }
    };
    const timed = async <T>(key: string, f: () => Promise<T>): Promise<T> => {
      const s = clock();
      try { return await f(); } finally { t[key] = clock() - s; }
    };
    [[epa, epaSource], [nhtsa, nhtsaSource]] = await Promise.all([timed("epa", epaStage), timed("nhtsa", nhtsaStage)]);
  }
  const revision = dataRevision(await revisionDecode, epaSource, nhtsaSource);

  let s = clock();
  let composed: InstantVinComposition;
  try {
    composed = composeInstantVin({ vin, payload: decoded.payload, epa, nhtsa, now: deps.now(), fixture: decoded.fixture });
  } catch (e) {
    t.compose = clock() - s;
    return { kind: "refused", response: refusal(200, "unavailable", e instanceof Error ? e.message : "compose_failed"), timings: t };
  }
  t.compose = clock() - s;

  let staged: StagedSticker | null = null;
  let state: InstantVinState = composed.result.state;
  if (composed.render) {
    s = clock();
    try {
      const st = await stageWith(deps)(composed.render.data, composed.render.theme);
      // fit.ok false is the renderer holding a page it could not lay out without clipping.
      if (st.layout.fit.ok && st.svg()) staged = st;
      else state = "unsupported";
    } catch (_e) {
      state = "unsupported";
    }
    t.render_preview = clock() - s;
  }
  return { kind: "ready", composed, state, staged, revision, fixture: decoded.fixture, timings: t };
}

async function runRender(req: InstantVinRequest, deps: InstantVinDeps): Promise<InstantVinResponse> {
  const clock = deps.clock ?? defaultClock;
  const t0 = clock();
  const wantPdf = req.want === "pdf";
  const t: Timings = {};
  const caller = await admitCaller(deps, t, clock);
  if ("refused" in caller) return caller.refused!;
  const { who, sw } = caller;
  if (!sw.master || !sw.rooftop) return refusal(403, "disabled", "disabled");
  if (!deps.reuse?.secret) return refusal(200, "unavailable", "reuse_unavailable");

  let s = clock();
  const verdict = await verifyReuseToken(deps.reuse.secret, req.reuseToken, {
    tenantId: who.tenantId, nowS: Math.floor(Date.parse(deps.now()) / 1000),
  });
  t.verify = clock() - s;
  if (!verdict.ok) return refusal(200, "unavailable", verdict.reason);
  const token = verdict.payload;
  const asked = text(req.vin)?.toUpperCase();
  if (asked && asked !== token.vin) return refusal(200, "unavailable", "reuse_invalid");

  s = clock();
  let sticker: NonNullable<InstantVinResponse["body"]["sticker"]>;
  try {
    const st = await stageWith(deps)(token.render.data, token.render.theme);
    if (!st.layout.fit.ok) return refusal(200, "unsupported", "render_failed");
    if (wantPdf) {
      sticker = { pages: st.layout.pages, pdf_base64: base64(await st.pdf()) };
      t.render_pdf = clock() - s;
    } else {
      const svg = st.svg();
      if (!svg) return refusal(200, "unsupported", "render_failed");
      sticker = { preview_svg: svg, pages: st.layout.pages };
      t.render_preview = clock() - s;
    }
  } catch (_e) {
    return refusal(200, "unsupported", "render_failed");
  }
  t.total = clock() - t0;
  deps.log("instant_vin_rendered", { want: wantPdf ? "pdf" : "svg", via: who.via, total_ms: Math.round(t.total) });
  deps.observe?.({ ...t }, "render");
  return {
    status: 200,
    body: {
      contract: INSTANT_VIN_CONTRACT, state: "ready", result: token.result, sticker,
      data_revision: { ...token.rev, templates: INSTANT_VIN_TEMPLATE_VERSION },
      timings_ms: rounded(t),
    },
  };
}
