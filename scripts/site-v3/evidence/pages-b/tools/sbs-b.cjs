const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const fs = require("fs");
const path = require("path");
const [cap, clean, out] = process.argv.slice(2).map((p) => path.resolve(p));
fs.mkdirSync(out, { recursive: true });
const map = {
  Desktop: "{p}-Desktop", iPad: "{p}-iPad", iPadPortrait: "{p}-iPadPortrait-base", Mobile: "{p}-MobileFull-base",
  "Desktop-Interactive-light": "{p}-Desktop-Interactive-light", "Desktop-Interactive-dark": "{p}-Desktop-Interactive-dark",
  "iPad-Interactive-light": "{p}-iPad-Interactive-light", "iPad-Interactive-dark": "{p}-iPad-Interactive-dark",
  "iPadPortrait-Interactive-light": "{p}-PortraitInteractive-light", "iPadPortrait-Interactive-dark": "{p}-PortraitInteractive-dark",
  "Mobile-Interactive-light": "{p}-MobileInteractive-light", "Mobile-Interactive-dark": "{p}-MobileInteractive-dark",
};
const jobs = [];
for (const page of ["choices", "records", "marketpass"]) {
  for (const [v, ref] of Object.entries(map)) jobs.push([path.join(cap, `app-${page}-${v}.jpg`), path.join(clean, ref.replace("{p}", page) + ".jpg"), `sbs-${page}-${v}.jpg`, "TARGET clean screen"]);
  for (const v of ["1440", "1366"]) jobs.push([path.join(cap, `app-${page}-${v}.jpg`), path.join(cap, `proto-${page}-${v}.jpg`), `sbs-${page}-${v}.jpg`, "PROTOTYPE dist, same viewport"]);
}
(async () => {
  const browser = await chromium.launch();
  const p = await browser.newPage({ viewport: { width: 400, height: 300 } });
  for (const [a, b, name, label] of jobs) {
    if (!fs.existsSync(a) || !fs.existsSync(b)) { console.log("missing", a, b); continue; }
    const html = `<html><body style="margin:0;font:14px Arial;background:#fff"><div style="display:flex;gap:20px;align-items:flex-start;padding:8px">
      <figure style="margin:0"><figcaption>BUILD React /site-v3</figcaption><img src="file://${a}"></figure>
      <figure style="margin:0"><figcaption>${label}</figcaption><img src="file://${b}"></figure></div></body></html>`;
    const f = path.join(out, "_tmp.html");
    fs.writeFileSync(f, html);
    await p.setViewportSize({ width: 400, height: 300 });
    await p.goto("file://" + f);
    await p.waitForFunction(() => [...document.images].every((i) => i.complete));
    await p.evaluate(() => { const [a, b] = document.images; b.style.width = a.naturalWidth + "px"; });
    const box = await p.evaluate(() => ({ w: document.body.scrollWidth, h: document.body.scrollHeight }));
    await p.setViewportSize({ width: box.w, height: Math.min(box.h, 8000) });
    await p.screenshot({ path: path.join(out, name), fullPage: true, type: "jpeg", quality: 80 });
  }
  fs.unlinkSync(path.join(out, "_tmp.html"));
  await browser.close();
  console.log("done");
})();
