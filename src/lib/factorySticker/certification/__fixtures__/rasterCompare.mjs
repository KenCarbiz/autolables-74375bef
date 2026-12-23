// Rasterizes two directories of template SVGs (written by
// visualRegression.test.ts with CERTIFICATION_SVG_DIR) in headless Chromium at
// one fixed scale and compares them pixel by pixel.
//
// node rasterCompare.mjs <baselineDir> <candidateDir> <out.json> [pngDir] [scale]

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [baseDir, candDir, outFile, pngDir, scaleArg] = process.argv.slice(2);
if (!baseDir || !candDir || !outFile) {
  console.error("usage: node rasterCompare.mjs <baselineDir> <candidateDir> <out.json> [pngDir] [scale]");
  process.exit(2);
}
const SCALE = Number(scaleArg ?? 2);
if (pngDir) mkdirSync(pngDir, { recursive: true });

const files = readdirSync(baseDir).filter((f) => f.endsWith(".svg")).sort();
const candidates = new Set(readdirSync(candDir).filter((f) => f.endsWith(".svg")));
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.setContent("<!doctype html><html><body style='margin:0;background:#fff'></body></html>");

const results = [];
for (const f of files) {
  if (!candidates.has(f)) { results.push({ template: f.replace(/\.svg$/, ""), status: "missing_in_candidate" }); continue; }
  const a = readFileSync(join(baseDir, f), "utf8");
  const b = readFileSync(join(candDir, f), "utf8");
  const r = await page.evaluate(async ({ a, b, scale, wantPng }) => {
    const load = (svg) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("svg did not load"));
      img.src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svg)));
    });
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    const w = Math.round(ia.naturalWidth * scale), h = Math.round(ia.naturalHeight * scale);
    const draw = (img) => {
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const g = c.getContext("2d");
      g.fillStyle = "#ffffff"; g.fillRect(0, 0, w, h);
      g.drawImage(img, 0, 0, w, h);
      return { c, d: g.getImageData(0, 0, w, h).data };
    };
    const A = draw(ia), B = draw(ib);
    const sizeMatch = ia.naturalWidth === ib.naturalWidth && ia.naturalHeight === ib.naturalHeight;
    let exact = 0, tol = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let i = 0; i < A.d.length; i += 4) {
      const m = Math.max(Math.abs(A.d[i] - B.d[i]), Math.abs(A.d[i + 1] - B.d[i + 1]), Math.abs(A.d[i + 2] - B.d[i + 2]), Math.abs(A.d[i + 3] - B.d[i + 3]));
      if (m > 0) {
        exact++;
        const p = i / 4, x = p % w, y = (p - x) / w;
        if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
      }
      if (m > 16) tol++;
    }
    return {
      width: w, height: h, sizeMatch, pixels: w * h, differing: exact, differingOver16: tol,
      diffBox: x1 < 0 ? null : { x: x0 / scale, y: y0 / scale, w: (x1 - x0 + 1) / scale, h: (y1 - y0 + 1) / scale },
      pngA: wantPng ? A.c.toDataURL("image/png") : null,
      pngB: wantPng && exact ? B.c.toDataURL("image/png") : null,
    };
  }, { a, b, scale: SCALE, wantPng: !!pngDir });
  const id = f.replace(/\.svg$/, "");
  if (pngDir && r.pngA) writeFileSync(join(pngDir, `${id}.baseline.png`), Buffer.from(r.pngA.split(",")[1], "base64"));
  if (pngDir && r.pngB) writeFileSync(join(pngDir, `${id}.candidate.png`), Buffer.from(r.pngB.split(",")[1], "base64"));
  results.push({
    template: id, status: r.differing === 0 ? "identical" : "differs", svgIdentical: a === b, sizeMatch: r.sizeMatch,
    raster: `${r.width}x${r.height}`, pixels: r.pixels, differingPixels: r.differing, differingPixelsOver16: r.differingOver16,
    pixelAgreement: Math.round((1 - r.differing / r.pixels) * 1e6) / 1e6, diffBoxPt: r.diffBox,
  });
}
await browser.close();
writeFileSync(outFile, JSON.stringify({ scale: SCALE, compared: results.length, results }, null, 2) + "\n");
console.log(`${results.filter((x) => x.status === "identical").length}/${results.length} identical`);
