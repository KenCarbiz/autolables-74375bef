// Regression gate for every rendered OEM template. Each template draws the
// complete certification record; the FNV-1a digest of its SVG is pinned in
// visualBaseline.json, so any change to what a template draws fails here.
// CERTIFICATION_SVG_DIR=<dir> also writes each SVG for rasterized comparison
// (__fixtures__/rasterCompare.mjs); CERTIFICATION_WRITE=1 re-pins the digests.

import { describe, expect, it } from "vitest";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { layoutToSvg } from "../render/previewSvg";
import { completeRecord } from "./__fixtures__/completeRecord";
import { templateInventory } from "./__fixtures__/inventory";
import { renderEntry } from "./__fixtures__/templateCoverage";

const BASELINE = join(__dirname, "visualBaseline.json");

function digest(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

const fileName = (id: string): string => id.replace(/[^a-z0-9.-]+/gi, "_");

describe("rendered OEM templates match the pinned baseline", () => {
  it("draws every rendered template exactly as pinned", () => {
    const dir = process.env.CERTIFICATION_SVG_DIR;
    if (dir) mkdirSync(dir, { recursive: true });
    const now: Record<string, { svg: string; page: string; bytes: number }> = {};
    for (const e of templateInventory()) {
      if (!e.vehicle) continue;
      const m = renderEntry(e, completeRecord(e.vehicle));
      expect(m.fit.ok, e.id).toBe(true);
      const svg = layoutToSvg(m);
      now[e.id] = { svg: digest(svg), page: `${m.width}x${m.height}`, bytes: svg.length };
      if (dir) writeFileSync(join(dir, `${fileName(e.id)}.svg`), svg);
    }
    if (process.env.CERTIFICATION_WRITE) writeFileSync(BASELINE, `${JSON.stringify({ schema: 1, templates: now }, null, 2)}\n`);
    const pinned = JSON.parse(readFileSync(BASELINE, "utf8")) as { templates: typeof now };
    expect(Object.keys(now).sort()).toEqual(Object.keys(pinned.templates).sort());
    const drifted = Object.keys(now).filter((id) => now[id].svg !== pinned.templates[id].svg);
    expect(drifted, "re-pin with CERTIFICATION_WRITE=1 only for an approved change").toEqual([]);
  }, 120_000);
});
