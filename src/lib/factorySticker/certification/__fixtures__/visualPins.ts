// Pinned renders for the certification visual gate (visualRegression.test.ts),
// shared with the main-vs-branch comparison and the screenshot scripts.

import { buildRenderLayout, type BuildRenderOptions, type FactoryStickerRenderData, type FactoryStickerTheme } from "../../render/contract";
import { themeFor } from "../../render/__fixtures__/renderData";
import type { LayoutModel } from "../../render/layout";
import { completeRecord } from "./completeRecord";
import { FUEL_CLASSES, templateInventory, withFuel } from "./inventory";
import { entryTheme, instantRecord } from "./templateCoverage";

export function digest(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export const fileName = (id: string): string => id.replace(/[^a-z0-9.@-]+/gi, "_");

export interface PinnedInput {
  id: string;
  data: FactoryStickerRenderData;
  theme: FactoryStickerTheme;
  options: BuildRenderOptions;
  /** Drawn on the sample path: an approved template rendered directly with a record of another fuel class. */
  sample: boolean;
}

/** The input of every pinned render, by id. */
export function pinnedInputs(): PinnedInput[] {
  const out: PinnedInput[] = [];
  const seen = new Set<string>();
  const add = (x: PinnedInput) => {
    if (seen.has(x.id)) return;
    seen.add(x.id);
    out.push(x);
  };
  for (const e of templateInventory()) {
    if (!e.vehicle) continue;
    const v = e.vehicle;
    const theme = entryTheme(e);
    add({ id: e.id, data: instantRecord(completeRecord(v)), theme, options: {}, sample: false });
    if (e.family === "generic_brand_layout" && !e.id.includes("@")) {
      for (const fuel of FUEL_CLASSES) if (fuel !== "gasoline") add({ id: `${e.id}@${fuel}`, data: instantRecord(completeRecord(withFuel(v, fuel))), theme, options: {}, sample: false });
    }
    if (e.routable && e.family !== "generic_brand_layout") {
      for (const fuel of FUEL_CLASSES) {
        add({ id: `${e.id}@${fuel}`, data: instantRecord(completeRecord(withFuel(v, fuel))), theme: themeFor(null), options: { sampleTemplateId: e.id }, sample: true });
      }
    }
  }
  return out;
}

/** Every pinned render, by id. */
export function pinnedRenders(): Array<{ id: string; model: LayoutModel }> {
  return pinnedInputs().map((x) => ({ id: x.id, model: buildRenderLayout(x.data, x.theme, undefined, x.options) }));
}
