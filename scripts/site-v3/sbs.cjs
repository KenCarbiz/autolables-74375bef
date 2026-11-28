const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const fs = require("fs");
const path = require("path");

const [cap, clean, out] = process.argv.slice(2).map((p) => path.resolve(p));
const filter = process.argv[5] ? process.argv[5].split(",") : null;
fs.mkdirSync(out, { recursive: true });
const pats = {
  Desktop: "{p}-Desktop.jpg",
  iPad: "{p}-iPad.jpg",
  iPadPortrait: "{p}-iPadPortrait-base.jpg",
  Mobile: "{p}-MobileFull-base.jpg",
};
const jobs = [];
const interactive = process.env.INTERACTIVE;
if (interactive) {
  const I = path.resolve(interactive);
  const map = [
    ["home-Desktop-Interactive-light", "home-Desktop-Interactive-light"],
    ["home-Desktop-Interactive-dark", "home-Desktop-Interactive-dark"],
    ["home-iPad-Interactive-light", "home-iPad-Interactive-light"],
    ["home-iPad-Interactive-dark", "home-iPad-Interactive-dark"],
    ["home-Portrait-Interactive-dark", "home-PortraitInteractive-dark"],
    ["home-Mobile-Interactive-dark", "home-MobileInteractive-dark"],
    ["installation-Desktop-Interactive-dark", "installation-Desktop-Interactive-dark"],
    ["installation-iPad-Interactive-dark", "installation-iPad-Interactive-dark"],
    ["installation-Portrait-Interactive-dark", "installation-PortraitInteractive-dark"],
    ["installation-Mobile-Interactive-dark", "installation-MobileInteractive-dark"],
    ["documents-Desktop-buyers", "documents-Desktop-buyers"],
    ["documents-Desktop-new", "documents-Desktop-new"],
    ["documents-Desktop-addendum", "documents-Desktop-addendum"],
  ];
  for (const [mine, ref] of map) jobs.push([path.join(I, `app-${mine}.jpg`), path.join(clean, `${ref}.jpg`), `sbs-${mine}.jpg`, "TARGET clean screen"]);
}
for (const page of ["home", "documents", "installation"]) {
  if (filter && !filter.includes(page)) continue;
  for (const [v, pat] of Object.entries(pats)) {
    jobs.push([path.join(cap, `app-${page}-${v}.jpg`), path.join(clean, pat.replace("{p}", page)), `sbs-${page}-${v}.jpg`, "TARGET clean screen"]);
  }
  for (const v of ["1440", "1366"]) {
    jobs.push([path.join(cap, `app-${page}-${v}.jpg`), path.join(cap, `proto-${page}-${v}.jpg`), `sbs-${page}-${v}.jpg`, "PROTOTYPE dist, same viewport"]);
  }
}

(async () => {
  const browser = await chromium.launch();
  const p = await browser.newPage({ viewport: { width: 400, height: 300 } });
  for (const [a, b, name, label] of jobs) {
    if (!fs.existsSync(a) || !fs.existsSync(b)) continue;
    const html = `<html><body style="margin:0;font:14px Arial;background:#fff"><div style="display:flex;gap:20px;align-items:flex-start;padding:8px">
      <figure style="margin:0"><figcaption>BUILD React /site-v3</figcaption><img id="a" src="file://${a}"></figure>
      <figure style="margin:0"><figcaption>${label}</figcaption><img id="b" src="file://${b}"></figure></div></body></html>`;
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
  }
  fs.unlinkSync(path.join(out, "_tmp.html"));
  await browser.close();
  console.log("done");
})();
