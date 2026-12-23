// Instant Sticker's screen-level view of the shared instant-vin service.
//
// The wire contract is "instant-vin/1" (src/lib/instantVin.ts, mirroring
// supabase/functions/instant-vin/contract.ts). This file names what the
// scan screen needs on top of it: the inventory port, the outcome of one
// scan, and the trace that times it. No table, endpoint or provider call is
// defined here.

import type { FactoryStickerRenderData } from "@/lib/factorySticker/render/contract.ts";
import {
  INSTANT_VIN_CONTRACT,
  type InstantVinDataRevision, type InstantVinRefusal, type InstantVinResult, type InstantVinTransport,
} from "@/lib/instantVin";

export { INSTANT_VIN_CONTRACT };
export type { InstantVinDataRevision, InstantVinRefusal, InstantVinResult, InstantVinTransport };

export type DataOrigin = "fixture" | "live";

export interface InventoryVehicleRef {
  id: string;
  vin: string;
  label: string | null;
}

export type InventoryResult =
  | { status: "in_stock"; vehicle: InventoryVehicleRef }
  | { status: "miss" }
  | { status: "ambiguous"; count: number }
  | { status: "failed" }
  | { status: "unauthorized" };

export interface InventoryPort {
  origin: DataOrigin;
  byVin(vin: string, opts: { signal: AbortSignal }): Promise<InventoryResult>;
  /** Absent when stock-number lookup is not connected. */
  byStockNumber?(stock: string, opts: { signal: AbortSignal }): Promise<InventoryResult>;
}

/** The instant-vin transport plus where its answers come from. */
export interface InstantVinPort {
  origin: DataOrigin;
  call: InstantVinTransport;
}

/** Why the caller may not use Instant Sticker; null means allowed. */
export type AccessDenial = "feature_off" | "rooftop_not_permitted" | "no_entitlement" | "no_capability";

export interface InstantStickerAccess {
  denial: AccessDenial | null;
}

/** Who is scanning, for the request and for the session reuse key. */
export interface ScanIdentity {
  userId: string;
  tenantId: string;
}

/** What a scan produced that the viewer draws: the server's own answer, never a client re-render. */
export interface StickerAnswer {
  result: InstantVinResult;
  /** The server's preview_svg, unchanged. Null when it drew nothing. */
  previewSvg: string | null;
  pages: number | null;
  dataRevision: InstantVinDataRevision | null;
  /** A reuse token is held for this VIN, so PDF and rescan go through render mode. */
  reusable: boolean;
  /** Epoch milliseconds after which the session copy is dropped. */
  expiresAt: number;
  serverTimings: Record<string, number> | null;
}

export type StickerVia = "lookup" | "session" | "render";

export type InstantStickerOutcome =
  | { kind: "unauthorized"; denial: AccessDenial | "inventory" | "server" | "no_tenant" }
  | { kind: "invalid_vin"; message: string }
  | { kind: "stock_miss"; stock: string; lookupConnected: boolean }
  | { kind: "in_stock"; vehicle: InventoryVehicleRef }
  /** instant-vin found the VIN in this tenant's inventory (it also reads the store feed). */
  | { kind: "server_match"; vin: string }
  | { kind: "ambiguous_match"; count: number | null }
  | { kind: "lookup_failed"; where: "inventory" | "server" }
  | { kind: "refused"; vin: string; refusal: InstantVinRefusal; reason: string; retryAfterSeconds: number | null; retryAt: number | null }
  | { kind: "service_error"; vin: string; why: "network" | "contract_mismatch" | "malformed" | "not_deployed" | "vin_mismatch" | "live_off" }
  | { kind: "result"; vin: string; answer: StickerAnswer; via: StickerVia }
  | { kind: "cancelled" };

export interface InstantStickerTrace {
  inventoryCalls: number;
  lookupCalls: number;
  renderCalls: number;
  /** Milliseconds; null when the step did not run. */
  inventoryMs: number | null;
  lookupMs: number | null;
  renderMs: number | null;
}

export interface InstantStickerRun {
  outcome: InstantStickerOutcome;
  trace: InstantStickerTrace;
}

export type FlowPhase = "inventory" | "reuse" | "lookup" | "render";

// ---------------------------------------------------------------------------
// Sample drawing reports. The Administration screen (InstantStickerAdminPanel)
// still times the approved templates by drawing these synthetic reports in the
// browser (prepare.ts). The scan screen does not use them: it shows the
// server's preview_svg.

export const VIN_INTELLIGENCE_PORT = {
  name: "instant-vin",
  version: "1",
  status: "shared_contract",
} as const;

export type SourceCompleteness = "complete" | "partial" | "missing";

export interface VinIntelligenceReport {
  portVersion: string;
  datasetRevision: string;
  origin: DataOrigin;
  vin: string;
  renderData: FactoryStickerRenderData;
  sources: { neovin: SourceCompleteness; epa: SourceCompleteness; nhtsa: SourceCompleteness };
}
