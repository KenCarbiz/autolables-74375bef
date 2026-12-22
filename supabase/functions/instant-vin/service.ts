// Instant VIN request flow with every side effect injected, so the suite
// executes the real ordering: validate, authorize, switches, inventory,
// budget gate, decode, enrich, compose, render. Nothing is written anywhere.
import {
  composeInstantVin, decideDecode, vinVerdict, INSTANT_VIN_CONTRACT,
  type EpaInput, type InstantVinComposition, type InstantVinState, type InventoryVerdict, type NhtsaInput,
} from "./contract.ts";
import { NHTSA_SAFETY_VERSION } from "../_shared/nhtsaSafety.ts";
import type { FactoryStickerRenderData, FactoryStickerRenderResult, FactoryStickerTheme } from "../_shared/factorySticker/lib/render/contract.ts";

export interface InstantVinSwitches { master: boolean; rooftop: boolean; automaticMiss: boolean }
export type DecodeOutcome =
  | { ok: true; payload: unknown; fixture: boolean }
  | { ok: false; reason: "budget_refused" | "provider_unsupported" | "provider_timeout" | "provider_rate_limited" | "provider_error" | "not_configured"; detail?: string | null };

export interface InstantVinDeps {
  now(): string;
  /** null when the caller is not authorized for this tenant. */
  authorize(): Promise<{ tenantId: string; via: "member" | "sister_app" } | null>;
  switches(tenantId: string): Promise<InstantVinSwitches>;
  /** The server's own answer about this tenant's inventory. A failed read is lookup_failure, never a miss. */
  inventory(tenantId: string, vin: string): Promise<InventoryVerdict>;
  decode(tenantId: string, vin: string, via: "member" | "sister_app"): Promise<DecodeOutcome>;
  epa(facts: { ymm: string; trim: string | null; payload: unknown }): Promise<EpaInput>;
  nhtsa(car: { year: string; make: string; model: string; drive: string | null }): Promise<NhtsaInput>;
  render(data: FactoryStickerRenderData, theme: FactoryStickerTheme): Promise<FactoryStickerRenderResult>;
  /** Shared across concurrent requests in one isolate so a double scan buys one decode. */
  inflight: Map<string, Promise<InstantVinResponse>>;
  log(event: string, fields: Record<string, string | number | boolean | null>): void;
}

export interface InstantVinRequest { vin: unknown; entryKind?: unknown; want?: unknown }

export interface InstantVinResponse {
  status: number;
  body: {
    contract: typeof INSTANT_VIN_CONTRACT;
    state: InstantVinState;
    reason?: string;
    result?: InstantVinComposition["result"];
    sticker?: { preview_svg: string; pages: number; pdf_base64?: string } | null;
    timings_ms?: Record<string, number>;
  };
}

const refusal = (status: number, state: InstantVinState, reason: string): InstantVinResponse =>
  ({ status, body: { contract: INSTANT_VIN_CONTRACT, state, reason } });

const base64 = (bytes: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);

export async function runInstantVin(req: InstantVinRequest, deps: InstantVinDeps): Promise<InstantVinResponse> {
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
  // Switches are answered before inventory is read, so a disabled rooftop costs nothing.
  const pre = gate("confirmed_miss");
  if (!pre.admit) return refusal(pre.reason === "disabled" ? 403 : 400, pre.state, pre.reason);

  const key = `${who.tenantId}:${vin}:${req.want === "pdf" ? "pdf" : "data"}`;
  const running = deps.inflight.get(key);
  if (running) return running;

  const work = (async (): Promise<InstantVinResponse> => {
    const t0 = Date.now();
    const inventory = await deps.inventory(who.tenantId, vin);
    const admitted = gate(inventory);
    if (!admitted.admit) return refusal(200, admitted.state, admitted.reason);
    const tInventory = Date.now();

    const decoded = await deps.decode(who.tenantId, vin, who.via);
    if (!decoded.ok) {
      deps.log("instant_vin_decode_refused", { reason: decoded.reason, via: who.via });
      const state: InstantVinState = decoded.reason === "provider_unsupported" ? "unsupported"
        : decoded.reason === "budget_refused" || decoded.reason === "not_configured" ? "disabled" : "unavailable";
      return refusal(200, state, decoded.reason);
    }
    const tDecode = Date.now();

    const p = (decoded.payload && typeof decoded.payload === "object" ? decoded.payload : {}) as Record<string, unknown>;
    const year = text(p.year), make = text(p.make), model = text(p.model);
    const known = !!year && !!make && !!model;
    const [epa, nhtsa] = known
      ? await Promise.all([
        deps.epa({ ymm: `${year} ${make} ${model}`, trim: text(p.trim), payload: decoded.payload }).catch((): EpaInput => ({ error: "timeout_or_network" })),
        deps.nhtsa({ year: year!, make: make!, model: model!, drive: text(p.drivetrain) }).catch((): NhtsaInput => ({
          source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: deps.now(), status: "unavailable", ratings: null,
          safetyConcerns: [], vehicleIds: [], vehicleDescriptions: [], matchEvidence: "request_failed",
        })),
      ])
      : [null, null] as [EpaInput, NhtsaInput];
    const tEnrich = Date.now();

    let composed: InstantVinComposition;
    try {
      composed = composeInstantVin({ vin, payload: decoded.payload, epa, nhtsa, now: deps.now(), fixture: decoded.fixture });
    } catch (e) {
      return refusal(200, "unavailable", e instanceof Error ? e.message : "compose_failed");
    }

    let sticker: InstantVinResponse["body"]["sticker"] = null;
    let state: InstantVinState = composed.result.state;
    if (composed.render) {
      try {
        const r = await deps.render(composed.render.data, composed.render.theme);
        // fit.ok false is the renderer holding a page it could not lay out without clipping.
        if (r.layout.fit.ok && r.previewSvg) {
          sticker = { preview_svg: r.previewSvg, pages: r.layout.pages, ...(req.want === "pdf" ? { pdf_base64: base64(r.pdfBytes) } : {}) };
        } else state = "unsupported";
      } catch (_e) {
        state = "unsupported";
      }
    }
    const tRender = Date.now();
    deps.log("instant_vin_resolved", { state, via: who.via, fixture: decoded.fixture, total_ms: tRender - t0 });
    return {
      status: 200,
      body: {
        contract: INSTANT_VIN_CONTRACT, state, result: { ...composed.result, state: state as InstantVinComposition["result"]["state"] }, sticker,
        timings_ms: { inventory: tInventory - t0, decode: tDecode - tInventory, enrich: tEnrich - tDecode, compose_render: tRender - tEnrich, total: tRender - t0 },
      },
    };
  })();
  deps.inflight.set(key, work);
  try { return await work; } finally { deps.inflight.delete(key); }
}

// The owner's authorization for one pull (instant_vin_authorize_pull). Anything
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
