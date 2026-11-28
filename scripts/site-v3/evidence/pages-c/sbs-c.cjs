const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const fs = require("fs");
const path = require("path");

const [cap, clean, out] = process.argv.slice(2).map((p) => path.resolve(p));
fs.mkdirSync(out, { recursive: true });
const pats = { Desktop: "{p}-Desktop.jpg", iPad: "{p}-iPad.jpg", iPadPortrait: "{p}-iPadPortrait-base.jpg", Mobile: "{p}-MobileFull-base.jpg" };
const jobs = [];
for (const page of ["recon", "pricing", "access"]) {
  for (const [v, pat] of Object.entries(pats)) {
    jobs.push([path.join(cap, `app-${page}-${v}.jpg`), path.join(clean, pat.replace("{p}", page)), `sbs-${page}-${v}.jpg`, "TARGET clean screen"]);
  }
  for (const v of ["1440", "1366", "Short"]) {
    jobs.push([path.join(cap, `app-${page}-${v}.jpg`), path.join(cap, `proto-${page}-${v}.jpg`), `sbs-${page}-${v}.jpg`, "PROTOTYPE dist, same viewport"]);
  }
}
const interactive = [
  ["recon-Desktop-Interactive-light", "recon-Desktop-Interactive-light"],
  ["recon-Desktop-Interactive-dark", "recon-Desktop-Interactive-dark"],
  ["recon-iPad-Interactive-light", "recon-iPad-Interactive-light"],
  ["recon-iPad-Interactive-dark", "recon-iPad-Interactive-dark"],
  ["recon-Portrait-Interactive-light", "recon-PortraitInteractive-light"],
  ["recon-Portrait-Interactive-dark", "recon-PortraitInteractive-dark"],
  ["recon-Mobile-Interactive-light", "recon-MobileInteractive-light"],
  ["recon-Mobile-Interactive-dark", "recon-MobileInteractive-dark"],
];
for (const [mine, ref] of interactive) jobs.push([path.join(cap, `app-${mine}.jpg`), path.join(clean, `${ref}.jpg`), `sbs-${mine}.jpg`, "TARGET clean screen"]);

(async () => {
  const browser = await chromium.launch();
  const p = await browser.newPage({ viewport: { width: 400, height: 300 } });
  let n = 0;
  for (const [a, b, name, label] of jobs) {
    if (!fs.existsSync(a) || !fs.existsSync(b)) {
      console.log("missing", fs.existsSync(a) ? b : a);
      continue;
    }
    const html = `<html><body style="margin:0;font:14px Arial;background:#fff"><div style="display:flex;gap:20px;align-items:flex-start;padding:8px">
      <figure style="margin:0"><figcaption>BUILD React /site-v3</figcaption><img src="file://${a}"></figure>
      <figure style="margin:0"><figcaption>${label}</figcaption><img src="file://${b}"></figure></div></body></html>`;
    const f = path.join(out, "_tmp.html");
    fs.writeFileSync(f, html);
    await p.setViewportSize({ width: 400, height: 300 });
    await p.goto("file://" + f);
    await p.waitForFunction(() => [...document.images].every((i) => i.complete));
    await p.evaluate(() => {
      const [a, b] = document.images;
      b.style.width = a.naturalWidth + "px";
    });
    const box = await p.evaluate(() => ({ w: document.body.scrollWidth, h: document.body.scrollHeight }));
    await p.setViewportSize({ width: box.w, height: Math.min(box.h, 8000) });
    await p.screenshot({ path: path.join(out, name), fullPage: true, type: "jpeg", quality: 80 });
    n++;
  }
  if (fs.existsSync(path.join(out, "_tmp.html"))) fs.unlinkSync(path.join(out, "_tmp.html"));
  await browser.close();
  console.log("side-by-sides:", n);
})();
