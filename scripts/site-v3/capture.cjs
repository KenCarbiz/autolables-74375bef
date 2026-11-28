const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const fs = require("fs");
const path = require("path");

const OUT = process.argv[2];
const only = process.argv[3] ? process.argv[3].split(",") : null;
const APP = "http://127.0.0.1:5802";
const PROTO = "http://127.0.0.1:5801";
const pages = { home: "/site-v3", documents: "/site-v3/documents", installation: "/site-v3/installation" };
const viewports = [
  ["Desktop", 1280, 800],
  ["iPad", 1024, 768],
  ["iPadPortrait", 834, 1194],
  ["Mobile", 390, 844],
  ["1440", 1440, 900],
  ["1366", 1366, 768],
  ["Short", 1280, 640],
];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const report = [];
  for (const [page, route] of Object.entries(pages)) {
    if (only && !only.includes(page)) continue;
    for (const [vname, w, h] of viewports) {
      for (const [src, url] of [["app", APP + route], ["proto", `${PROTO}/#/${page}`]]) {
        if (src === "proto" && !["1440", "1366"].includes(vname)) continue;
        const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
        const p = await ctx.newPage();
        await p.goto(url, { waitUntil: "networkidle" });
        await p.evaluate(() => document.fonts.ready);
        await p.waitForTimeout(300);
        const m = await p.evaluate(() => ({
          docH: document.documentElement.scrollHeight,
          docW: document.documentElement.scrollWidth,
          font: getComputedStyle(document.querySelector("h1")).fontFamily,
        }));
        const file = path.join(OUT, `${src}-${page}-${vname}.jpg`);
        await p.screenshot({ path: file, fullPage: vname === "Mobile", type: "jpeg", quality: 82 });
        report.push({ src, page, vname, w, h, ...m, overflowY: m.docH > h, overflowX: m.docW > w });
        await ctx.close();
      }
    }
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, "metrics.json"), JSON.stringify(report, null, 1));
  for (const r of report) console.log(r.src, r.page, r.vname, `doc ${r.docW}x${r.docH}`, r.overflowY ? "OVERFLOW-Y" : "", r.overflowX ? "OVERFLOW-X" : "");
})();
