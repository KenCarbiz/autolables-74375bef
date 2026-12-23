// Screenshots of every routable approved OEM template, each drawn from the
// complete synthetic certification record exactly as Instant VIN serves it
// (instant disclosure first in the disclaimers), as PNG at deviceScaleFactor 2
// (SVG -> Chromium), plus an index.html contact sheet. Every value is invented.
// Run: bun scripts/instant-vin/oem-screens.ts <out-dir>
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { approvedTemplateRoute, RENDERER_VERSION } from "../../src/lib/factorySticker/render/contract";
import { layoutToSvg } from "../../src/lib/factorySticker/render/previewSvg";
import { themeFor } from "../../src/lib/factorySticker/render/__fixtures__/renderData";
import { completeRecord } from "../../src/lib/factorySticker/certification/__fixtures__/completeRecord";
import { templateInventory } from "../../src/lib/factorySticker/certification/__fixtures__/inventory";
import { instantRecord, renderEntry } from "../../src/lib/factorySticker/certification/__fixtures__/templateCoverage";
import { INSTANT_VIN_DISCLOSURE, INSTANT_VIN_TEMPLATES_REVISION } from "../../supabase/functions/instant-vin/contract";

const out = resolve(process.argv[2] ?? "");
if (!process.argv[2]) throw new Error("usage: oem-screens.ts <out-dir>");
mkdirSync(out, { recursive: true });
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch();
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]!));
const rows: Array<{ id: string; file: string; caption: string }> = [];
for (const e of templateInventory().filter((x) => x.routable && x.vehicle && x.family !== "generic_brand_layout")) {
  const data = instantRecord(completeRecord(e.vehicle!));
  const route = approvedTemplateRoute(data, themeFor(null));
  const m = renderEntry(e, data);
  if (!m.fit.ok || !route) throw new Error(`${e.id}: not drawn on its approved template`);
  const svg = layoutToSvg(m);
  const ctx = await browser.newContext({ viewport: { width: Math.ceil(m.width), height: Math.ceil(m.height) }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.setContent(`<!doctype html><style>html,body{margin:0;background:#fff}svg{display:block}</style>${svg}`, { waitUntil: "load" });
  const file = `${e.id.replace(/[^a-z0-9.-]+/gi, "_")}.png`;
  await page.screenshot({ path: resolve(out, file), fullPage: false });
  await ctx.close();
  writeFileSync(resolve(out, file.replace(/\.png$/, ".svg")), svg);
  const v = e.vehicle!;
  rows.push({ id: e.id, file, caption: `${route.kind}:${route.key} | ${v.year} ${v.make} ${v.model} ${v.trim} | ${v.fuelClass} | ${m.width}x${m.height} pt, ${m.pages.length} page | disclosure ${m.drawnStrings.join(" ").includes(INSTANT_VIN_DISCLOSURE.slice(0, 60)) ? "printed" : "MISSING"}` });
  console.log(`${e.id} -> ${file}`);
}
await browser.close();
writeFileSync(resolve(out, "index.html"), `<!doctype html><meta charset="utf-8"><title>Approved OEM templates</title>
<style>body{font:13px system-ui,sans-serif;margin:16px;background:#f4f4f5;color:#111}h1{font-size:18px}p{max-width:900px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:16px}figure{margin:0;background:#fff;border:1px solid #d4d4d8;border-radius:8px;padding:8px}
img{width:100%;height:auto;display:block;border:1px solid #e4e4e7}figcaption{margin-top:6px;font-size:12px;word-break:break-word}b{display:block}</style>
<h1>Approved OEM templates on the Instant VIN path (${rows.length})</h1>
<p>Each page is the template drawn from the complete synthetic certification record (every value invented) as Instant VIN serves it, with the instant disclosure first in the render disclaimers. Renderer ${RENDERER_VERSION}, templates revision ${INSTANT_VIN_TEMPLATES_REVISION}. Chromium, deviceScaleFactor 2. Not a comparison with any manufacturer label.</p>
<div class="grid">${rows.map((r) => `<figure><a href="${r.file}"><img src="${r.file}" alt="${esc(r.id)}"></a><figcaption><b>${esc(r.id)}</b>${esc(r.caption)}</figcaption></figure>`).join("\n")}</div>
`);
console.log(`${rows.length} templates -> ${out}/index.html`);
