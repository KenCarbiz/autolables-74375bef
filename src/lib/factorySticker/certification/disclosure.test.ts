// The reconstructed-document disclosure on every page of every template.

import { describe, expect, it } from "vitest";
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { composeInstantVin, INSTANT_VIN_DISCLOSURE } from "../../../../supabase/functions/instant-vin/contract.ts";
import * as pdfLib from "pdf-lib";
import { runRenderPipeline, type FactoryStickerRenderData as EdgeRenderData, type FactoryStickerTheme as EdgeTheme } from "../../../../supabase/functions/_shared/factorySticker/lib/render/contract.ts";
import type { PdfLibModule } from "../../../../supabase/functions/_shared/factorySticker/lib/render/toPdf.ts";
import { REPRODUCTION_BANNER, REPRODUCTION_DISCLOSURE } from "../reproduction";
import type { LayoutModel } from "../render/layout";
import { completeRecord } from "./__fixtures__/completeRecord";
import { templateInventory } from "./__fixtures__/inventory";
import { renderEntry } from "./__fixtures__/templateCoverage";

// renderFactorySticker (the edge renderer) is runRenderPipeline over the same mirrored lib with pdf-lib.
const renderFactorySticker = (d: EdgeRenderData, t: EdgeTheme) => runRenderPipeline(d, t, pdfLib as unknown as PdfLibModule);

const norm = (s: string): string => s.replace(/[–—]/g, "-").replace(/\s+/g, " ").trim().toUpperCase();
const everyPage = (m: LayoutModel, text: string): boolean =>
  m.pages.length > 0 && m.pages.every((pg) => norm(pg.primitives.flatMap((p) => (p.kind === "text" ? [p.str] : [])).join(" ")).includes(norm(text)));
const rendered = templateInventory().filter((e) => e.vehicle);

describe("reconstructed-document disclosure", () => {
  it.each(rendered.map((e) => [e.id, e] as const))("%s prints the reproduction banner and disclosure on every page", (_id, e) => {
    const m = renderEntry(e, completeRecord(e.vehicle!));
    expect(m.fit.ok).toBe(true);
    expect(everyPage(m, REPRODUCTION_BANNER)).toBe(true);
    expect(everyPage(m, REPRODUCTION_DISCLOSURE)).toBe(true);
  });

  it.each(rendered.map((e) => [e.id, e] as const))("%s prints INSTANT_VIN_DISCLOSURE on every page when the render data carries it", (_id, e) => {
    const m = renderEntry(e, { ...completeRecord(e.vehicle!), disclaimers: [INSTANT_VIN_DISCLOSURE] });
    expect(m.fit.ok).toBe(true);
    expect(m.pages).toHaveLength(1);
    expect(everyPage(m, INSTANT_VIN_DISCLOSURE)).toBe(true);
  });

  // composeInstantVin puts the disclosure first in render.data.disclaimers (owner decision: required on every instant sticker).
  it("an instant-vin sticker prints INSTANT_VIN_DISCLOSURE on its one page, for every authentic INFINITI decode", async () => {
    const payloads = JSON.parse(gunzipSync(readFileSync(join(__dirname, "../__acceptance__/infinitiQx/neovin.json.gz"))).toString("utf8")) as Record<string, unknown>;
    for (const vin of Object.keys(payloads)) {
      const c = composeInstantVin({ vin, payload: payloads[vin], epa: null, nhtsa: null, now: "2026-12-22T00:00:00.000Z" });
      expect(c.render!.data.disclaimers[0], vin).toBe(INSTANT_VIN_DISCLOSURE);
      const out = await renderFactorySticker(c.render!.data, c.render!.theme);
      expect(out.layout.fit.ok, vin).toBe(true);
      expect(out.layout.pages, vin).toBe(1);
      expect(norm(out.layout.drawnStrings.join(" ")), vin).toContain(norm(INSTANT_VIN_DISCLOSURE));
      expect(norm(out.layout.drawnStrings.join(" ")), vin).toContain(norm(REPRODUCTION_BANNER));
    }
  }, 60_000);
});
