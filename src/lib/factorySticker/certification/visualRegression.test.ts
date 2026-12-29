// Regression gate for every rendered OEM template. The FNV-1a digest of each
// SVG is pinned in visualBaseline.json, so any change to what a template draws
// fails here:
// - <id>: the template as automatic routing serves it, with the instant
//   disclosure first in the render disclaimers (as composeInstantVin sends it);
// - <id>@<fuel>: every routable approved template drawn directly (the sample
//   path) with a complete gasoline, diesel, hybrid, plug-in and electric record;
// - generic:<brand>[@<fuel>]: the generic layout under every brand theme for
//   every fuel class (never served automatically, pinned so it cannot drift).
// The baseline also pins the templates revision it was drawn under: a re-pin
// that changes any drawing while INSTANT_VIN_TEMPLATES_REVISION stays the same
// is refused, so a drawing change always ships with a RENDERER_VERSION bump.
// CERTIFICATION_SVG_DIR=<dir> also writes each SVG; CERTIFICATION_WRITE=1 re-pins.

import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { layoutToSvg } from "../render/previewSvg";
import { INSTANT_VIN_TEMPLATES_REVISION } from "../../../../supabase/functions/instant-vin/contract.ts";
import { FUEL_CLASSES, templateInventory } from "./__fixtures__/inventory";
import { digest, fileName, pinnedRenders } from "./__fixtures__/visualPins";

const BASELINE = join(__dirname, "visualBaseline.json");

interface Pin { svg: string; page: string; bytes: number }
interface Baseline { schema: 2; templatesRevision: string; renders: Record<string, Pin> }

describe("rendered OEM templates match the pinned baseline", () => {
  it("draws every pinned render exactly as pinned, under the pinned templates revision", () => {
    const dir = process.env.CERTIFICATION_SVG_DIR;
    if (dir) mkdirSync(dir, { recursive: true });
    const now: Record<string, Pin> = {};
    for (const { id, model: m } of pinnedRenders()) {
      const svg = m.fit.ok && m.pages.length === 1 ? layoutToSvg(m) : `unfit:${JSON.stringify(m.fit)}`;
      now[id] = { svg: digest(svg), page: `${m.width}x${m.height}`, bytes: svg.length };
      if (dir && m.fit.ok) writeFileSync(join(dir, `${fileName(id)}.svg`), svg);
    }
    const pinned = (existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : { renders: {} }) as Baseline;
    if (process.env.CERTIFICATION_WRITE) {
      const drifted = Object.keys(now).filter((id) => pinned.renders?.[id] && pinned.renders[id].svg !== now[id].svg);
      if (drifted.length && pinned.templatesRevision === INSTANT_VIN_TEMPLATES_REVISION) {
        throw new Error(`drawings changed (${drifted.slice(0, 5).join(", ")}...) under the same templates revision: bump RENDERER_VERSION first`);
      }
      writeFileSync(BASELINE, `${JSON.stringify({ schema: 2, templatesRevision: INSTANT_VIN_TEMPLATES_REVISION, renders: now }, null, 2)}\n`);
      Object.assign(pinned, JSON.parse(readFileSync(BASELINE, "utf8")));
    }
    expect(pinned.schema).toBe(2);
    expect(pinned.templatesRevision, "re-pin with CERTIFICATION_WRITE=1 after bumping RENDERER_VERSION").toBe(INSTANT_VIN_TEMPLATES_REVISION);
    expect(Object.keys(now).sort()).toEqual(Object.keys(pinned.renders).sort());
    const drifted = Object.keys(now).filter((id) => now[id].svg !== pinned.renders[id].svg);
    expect(drifted, "re-pin with CERTIFICATION_WRITE=1 only for an approved change").toEqual([]);
  }, 300_000);

  it("pins every routable approved template for each fuel class, and the generic layout for each fuel class", () => {
    const pinned = JSON.parse(readFileSync(BASELINE, "utf8")) as Baseline;
    const routable = templateInventory().filter((e) => e.routable && e.vehicle && e.family !== "generic_brand_layout");
    expect(routable.length).toBe(34);
    for (const e of routable) for (const fuel of FUEL_CLASSES) expect(pinned.renders[`${e.id}@${fuel}`], `${e.id}@${fuel}`).toBeDefined();
    for (const fuel of FUEL_CLASSES.filter((f) => f !== "gasoline")) expect(pinned.renders[`generic:autolabels_fallback@${fuel}`]).toBeDefined();
  });
});
