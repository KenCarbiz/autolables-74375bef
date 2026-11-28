const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const fs = require("fs");
const path = require("path");

const OUT = path.resolve(process.argv[2] || path.join(__dirname, "captures"));
const APP = "http://127.0.0.1:5822";
const PROTO = "http://127.0.0.1:5821";
const pages = { recon: "/site-v3/used-inventory", pricing: "/site-v3/pricing", access: "/site-v3/dealer-inquiry" };
const viewports = [
  ["Desktop", 1280, 800],
  ["iPad", 1024, 768],
  ["iPadPortrait", 834, 1194],
  ["Mobile", 390, 844],
  ["1440", 1440, 900],
  ["1366", 1366, 768],
  ["Short", 1280, 640],
];

async function guard(ctx, blocked) {
  await ctx.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(APP) || url.startsWith(PROTO) || url.startsWith("data:")) return route.continue();
    blocked.push(url);
    return route.abort();
  });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const report = [];
  const blocked = [];
  for (const [page, route] of Object.entries(pages)) {
    for (const [vname, w, h] of viewports) {
      for (const [src, url] of [["app", APP + route], ["proto", `${PROTO}/#/${page}`]]) {
        const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
        await guard(ctx, blocked);
        const p = await ctx.newPage();
        await p.goto(url, { waitUntil: "networkidle" });
        await p.evaluate(() => document.fonts.ready);
        await p.mouse.move(5, h - 5);
        await p.waitForTimeout(300);
        const m = await p.evaluate(() => ({
          docH: document.documentElement.scrollHeight,
          docW: document.documentElement.scrollWidth,
          footerBottom: Math.round(document.querySelector("footer")?.getBoundingClientRect().bottom ?? 0),
        }));
        const file = path.join(OUT, `${src}-${page}-${vname}.jpg`);
        await p.screenshot({ path: file, fullPage: vname === "Mobile", type: "jpeg", quality: 82 });
        report.push({ src, page, vname, w, h, ...m, overflowY: m.docH > h, overflowX: m.docW > w });
        await ctx.close();
      }
    }
  }

  const ivps = [["Desktop", 1280, 800], ["iPad", 1024, 768], ["Portrait", 834, 1194], ["Mobile", 390, 844]];
  for (const [vname, w, h] of ivps) {
    for (const theme of ["light", "dark"]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
      await guard(ctx, blocked);
      const p = await ctx.newPage();
      await p.goto(APP + pages.recon, { waitUntil: "networkidle" });
      await p.evaluate(() => document.fonts.ready);
      await p.getByRole("button", { name: theme === "light" ? "Light" : "Dark" }).click();
      await p.mouse.move(5, h - 5);
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(OUT, `app-recon-${vname}-Interactive-${theme}.jpg`), fullPage: vname === "Mobile", type: "jpeg", quality: 82 });
      await ctx.close();
    }
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, "metrics.json"), JSON.stringify(report, null, 1));
  for (const r of report) console.log(r.src, r.page, r.vname, `doc ${r.docW}x${r.docH}`, r.overflowY ? "OVERFLOW-Y" : "", r.overflowX ? "OVERFLOW-X" : "");
  console.log("blocked external requests:", blocked.length, [...new Set(blocked.map((u) => new URL(u).host))].join(", "));
})();
