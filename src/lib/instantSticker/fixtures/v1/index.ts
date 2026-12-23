// Synthetic drawing samples, revision 1.
//
// Every vehicle here is made up: the VINs carry a 9-series serial that no
// manufacturer issued, and the facts come from the sticker renderer's own test
// records. The Administration screen draws them in the browser to time the
// approved templates (prepare.ts). The scan screen does not use them: it shows
// the drawing instant-vin returns. Nothing in this folder is evidence of what
// a live lookup returns.

import type { FactoryStickerRenderData } from "@/lib/factorySticker/render/contract.ts";
import { VIN_INTELLIGENCE_PORT, type SourceCompleteness, type VinIntelligenceReport } from "../../contract";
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
} as const;

/** A fresh copy of one sample report, or null for a VIN that has none. */
export function fixtureReport(vin: string): VinIntelligenceReport | null {
  const hit = REPORTS[vin];
  if (!hit) return null;
  return {
    portVersion: VIN_INTELLIGENCE_PORT.version,
    datasetRevision: FIXTURE_DATASET_REVISION,
    origin: "fixture",
    vin,
    renderData: structuredClone(hit.renderData),
    sources: hit.sources,
  };
}
