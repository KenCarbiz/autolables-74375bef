// Instant Sticker's view of the shared RooftopOS VIN Intelligence service.
//
// PROVISIONAL. The shared contract is owned by the RooftopOS spine, not by this
// module, and was not in the repository when this was written. Everything here
// is the smallest client-side port the screen needs so it can be built and
// tested against versioned synthetic fixtures. When the shared contract lands,
// only the live adapter in liveAdapters.ts changes; no table, endpoint or
// provider call is defined here.

import type { FactoryStickerRenderData } from "@/lib/factorySticker/render/contract.ts";

export const VIN_INTELLIGENCE_PORT = {
  name: "rooftopos-vin-intelligence",
  /** Version of this provisional port, not of the shared contract. */
  version: "0.1.0-provisional",
  status: "awaiting_shared_contract",
} as const;

export type DataOrigin = "fixture" | "live";

export type SourceCompleteness = "complete" | "partial" | "missing";

export interface VinIntelligenceReport {
  portVersion: string;
  /** Revision of the dataset the answer was read from. */
  datasetRevision: string;
  origin: DataOrigin;
  vin: string;
  /** Normalized NeoVIN, EPA and NHTSA facts in the shape the approved templates already read. */
  renderData: FactoryStickerRenderData;
  sources: { neovin: SourceCompleteness; epa: SourceCompleteness; nhtsa: SourceCompleteness };
}

export type VinIntelligenceResult =
  | { status: "ok"; report: VinIntelligenceReport }
  /** More than one build matches the VIN; the caller must not pick one. */
  | { status: "ambiguous_variant"; candidates: string[] }
  | { status: "not_found" }
  | { status: "provider_error"; retryable: boolean }
  | { status: "unauthorized" }
  | { status: "budget_exhausted" }
  | { status: "unavailable" };

export interface VinIntelligencePort {
  origin: DataOrigin;
  lookup(vin: string, opts: { signal: AbortSignal }): Promise<VinIntelligenceResult>;
}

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

/** Why the caller may not use Instant Sticker; null means allowed. */
export type AccessDenial = "feature_off" | "rooftop_not_permitted" | "no_entitlement" | "no_capability";

export interface InstantStickerAccess {
  denial: AccessDenial | null;
}

export type InstantStickerOutcome =
  | { kind: "unauthorized"; denial: AccessDenial | "inventory" | "provider" }
  | { kind: "invalid_vin"; message: string }
  | { kind: "stock_miss"; stock: string; lookupConnected: boolean }
  | { kind: "in_stock"; vehicle: InventoryVehicleRef }
  | { kind: "ambiguous_match"; count: number }
  | { kind: "lookup_failed" }
  | { kind: "not_found"; vin: string }
  | { kind: "ambiguous_variant"; vin: string; candidates: string[] }
  | { kind: "provider_failed"; vin: string; retryable: boolean; reason: "error" | "budget" | "unavailable" }
  | { kind: "report"; vin: string; report: VinIntelligenceReport }
  | { kind: "cancelled" };

export interface InstantStickerTrace {
  inventoryCalls: number;
  providerCalls: number;
  /** Milliseconds; null when the step did not run. */
  inventoryMs: number | null;
  providerMs: number | null;
}

export interface InstantStickerRun {
  outcome: InstantStickerOutcome;
  trace: InstantStickerTrace;
}
