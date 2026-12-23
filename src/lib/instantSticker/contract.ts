// Instant Sticker's screen-level view of the shared instant-vin service.
//
// The wire contract is "instant-vin/1" (src/lib/instantVin.ts, mirroring
// supabase/functions/instant-vin/contract.ts). This file names what the
// scan screen needs on top of it: the inventory port, the instant-vin port,
// who is scanning and for which store. The outcome of one scan is in flow.ts.
// No table, endpoint or provider call is defined here.

import type { FactoryStickerRenderData } from "@/lib/factorySticker/render/contract.ts";
import { INSTANT_VIN_CONTRACT, type InstantVinDataRevision, type InstantVinResult, type InstantVinTransport } from "@/lib/instantVin";

export { INSTANT_VIN_CONTRACT };
export type { InstantVinDataRevision, InstantVinResult, InstantVinTransport };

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

/** Who is scanning, and for which store: the request scope and the session key. */
export interface ScanIdentity {
  userId: string;
  tenantId: string;
  /** The dealer_stores.id the scan is for; null when the tenant has no store on record. */
  storeId: string | null;
}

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
