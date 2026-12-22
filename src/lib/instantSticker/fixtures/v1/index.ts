// Versioned synthetic fixtures for Instant Sticker, revision 1.
//
// Every vehicle here is made up: the VINs carry a 9-series serial that no
// manufacturer issued, and the facts come from the sticker renderer's own test
// records. They stand in for the shared VIN Intelligence service until its
// contract exists, and exercise each fuel panel and each refusal. Nothing in
// this folder is evidence of what a live lookup returns.

import type { FactoryStickerRenderData } from "@/lib/factorySticker/render/contract.ts";
import {
  VIN_INTELLIGENCE_PORT,
  type InventoryPort, type InventoryResult, type SourceCompleteness,
  type VinIntelligencePort, type VinIntelligenceResult,
} from "../../contract";
import gasoline from "./gasoline.json";
import diesel from "./diesel.json";
import hybrid from "./hybrid.json";
import phev from "./phev.json";
import ev from "./ev.json";
import partial from "./partial.json";
import unsupported from "./unsupported.json";
import long from "./long.json";

export const FIXTURE_DATASET_REVISION = "synthetic-fixtures-v1";

type Sources = { neovin: SourceCompleteness; epa: SourceCompleteness; nhtsa: SourceCompleteness };

export interface FixtureScenario {
  id: string;
  label: string;
  /** What to type or scan to reach this scenario. */
  entry: string;
  expects: string;
}

const data = (json: unknown): FactoryStickerRenderData => json as FactoryStickerRenderData;

const REPORTS: Record<string, { renderData: FactoryStickerRenderData; sources: Sources }> = {
  [gasoline.vin]: { renderData: data(gasoline), sources: { neovin: "complete", epa: "complete", nhtsa: "partial" } },
  [diesel.vin]: { renderData: data(diesel), sources: { neovin: "complete", epa: "missing", nhtsa: "missing" } },
  [hybrid.vin]: { renderData: data(hybrid), sources: { neovin: "complete", epa: "complete", nhtsa: "missing" } },
  [phev.vin]: { renderData: data(phev), sources: { neovin: "complete", epa: "partial", nhtsa: "partial" } },
  [ev.vin]: { renderData: data(ev), sources: { neovin: "complete", epa: "complete", nhtsa: "missing" } },
  [partial.vin]: { renderData: data(partial), sources: { neovin: "complete", epa: "partial", nhtsa: "partial" } },
  [unsupported.vin]: { renderData: data(unsupported), sources: { neovin: "complete", epa: "complete", nhtsa: "missing" } },
  [long.vin]: { renderData: data(long), sources: { neovin: "complete", epa: "complete", nhtsa: "partial" } },
};

export const FIXTURE_VINS = {
  gasoline: gasoline.vin,
  diesel: diesel.vin,
  hybrid: hybrid.vin,
  phev: phev.vin,
  ev: ev.vin,
  partial: partial.vin,
  unsupported: unsupported.vin,
  long: long.vin,
  inStock: "5N1DL1HT0TC900101",
  ambiguousStock: "5N1DL1HT0TC900102",
  inventoryDown: "5N1DL1HT0TC900103",
  providerDown: "5N1DL1HT0TC900104",
  ambiguousVariant: "5N1DL1HT0TC900105",
  unknown: "5N1DL1HT0TC900106",
  slow: "5N1DL1HT0TC900107",
} as const;

export const FIXTURE_STOCK = { known: "N90101", unknown: "N90999" } as const;

export const FIXTURE_SCENARIOS: readonly FixtureScenario[] = [
  { id: "gasoline", label: "Gasoline", entry: FIXTURE_VINS.gasoline, expects: "Sticker on the approved INFINITI template" },
  { id: "diesel", label: "Diesel, no EPA record", entry: FIXTURE_VINS.diesel, expects: "Sticker, with fuel economy stated as not provided" },
  { id: "hybrid", label: "Hybrid", entry: FIXTURE_VINS.hybrid, expects: "Sticker on the approved Hyundai hybrid template" },
  { id: "phev", label: "Plug-in hybrid", entry: FIXTURE_VINS.phev, expects: "Sticker on the approved Jeep plug-in template" },
  { id: "ev", label: "Electric", entry: FIXTURE_VINS.ev, expects: "Sticker on the approved Cadillac electric template" },
  { id: "partial", label: "Partial EPA and NHTSA", entry: FIXTURE_VINS.partial, expects: "Sticker, with missing values named" },
  { id: "long", label: "Long equipment list", entry: FIXTURE_VINS.long, expects: "Sticker that still fits one page" },
  { id: "unsupported", label: "No approved template", entry: FIXTURE_VINS.unsupported, expects: "Refused: no approved template for this make" },
  { id: "ambiguousVariant", label: "More than one build matches", entry: FIXTURE_VINS.ambiguousVariant, expects: "Refused: no build is chosen" },
  { id: "inStock", label: "Already in inventory", entry: FIXTURE_VINS.inStock, expects: "Hands off to the existing vehicle workspace" },
  { id: "stockHit", label: "Stock number in inventory", entry: FIXTURE_STOCK.known, expects: "Hands off to the existing vehicle workspace" },
  { id: "stockMiss", label: "Stock number not found", entry: FIXTURE_STOCK.unknown, expects: "No lookup is made" },
  { id: "ambiguousStock", label: "Two inventory matches", entry: FIXTURE_VINS.ambiguousStock, expects: "No lookup is made" },
  { id: "inventoryDown", label: "Inventory check fails", entry: FIXTURE_VINS.inventoryDown, expects: "No lookup is made" },
  { id: "providerDown", label: "VIN service fails", entry: FIXTURE_VINS.providerDown, expects: "Error with a retry" },
  { id: "unknown", label: "VIN not known to the service", entry: FIXTURE_VINS.unknown, expects: "Nothing to show" },
  { id: "invalid", label: "Invalid VIN", entry: "5N1DL1HT0TC90000", expects: "Rejected before any lookup" },
  { id: "slow", label: "Slow lookup, for cancelling", entry: FIXTURE_VINS.slow, expects: "Stays in progress until cancelled" },
];

const wait = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); }, { once: true });
  });

const IN_STOCK = { id: "fixture-vehicle-0101", vin: FIXTURE_VINS.inStock, label: "2026 INFINITI QX60 SPORT, stock N90101" };

export interface FixtureOptions {
  /** Artificial delay per call, so the in-progress state is visible. Zero in tests. */
  delayMs?: number;
}

export function fixtureInventory(options: FixtureOptions = {}): InventoryPort {
  const delay = options.delayMs ?? 0;
  return {
    origin: "fixture",
    async byVin(vin, { signal }): Promise<InventoryResult> {
      if (delay) await wait(delay, signal);
      if (vin === FIXTURE_VINS.inStock) return { status: "in_stock", vehicle: IN_STOCK };
      if (vin === FIXTURE_VINS.ambiguousStock) return { status: "ambiguous", count: 2 };
      if (vin === FIXTURE_VINS.inventoryDown) return { status: "failed" };
      return { status: "miss" };
    },
    async byStockNumber(stock, { signal }): Promise<InventoryResult> {
      if (delay) await wait(delay, signal);
      return stock === FIXTURE_STOCK.known ? { status: "in_stock", vehicle: IN_STOCK } : { status: "miss" };
    },
  };
}

export function fixtureIntelligence(options: FixtureOptions = {}): VinIntelligencePort {
  const delay = options.delayMs ?? 0;
  return {
    origin: "fixture",
    async lookup(vin, { signal }): Promise<VinIntelligenceResult> {
      if (vin === FIXTURE_VINS.slow) { await wait(60_000, signal); return { status: "not_found" }; }
      if (delay) await wait(delay, signal);
      if (vin === FIXTURE_VINS.providerDown) return { status: "provider_error", retryable: true };
      if (vin === FIXTURE_VINS.ambiguousVariant) {
        return { status: "ambiguous_variant", candidates: ["QX60 SPORT AWD", "QX60 SPORT FWD"] };
      }
      const hit = REPORTS[vin];
      if (!hit) return { status: "not_found" };
      return {
        status: "ok",
        report: {
          portVersion: VIN_INTELLIGENCE_PORT.version,
          datasetRevision: FIXTURE_DATASET_REVISION,
          origin: "fixture",
          vin,
          renderData: structuredClone(hit.renderData),
          sources: hit.sources,
        },
      };
    },
  };
}
