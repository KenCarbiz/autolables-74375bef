// Fit report: document height per viewport plus any content overflowing its box,
// overlapping the footer or clipped above main.
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const pages = (process.argv[2] || "used-inventory,pricing,dealer-inquiry").split(",");
const vps = ["1280x800","1024x768","834x1194","1366x768","1440x900","1536x1024","1194x834","1024x700","900x700","1280x700","1280x768","1280x640","834x1000","390x844","430x932"];
const out = [];
(async () => {
  const b = await chromium.launch();
  for (const pg of pages) for (const vp of vps) {
    const [w, h] = vp.split("x").map(Number);
    const ctx = await b.newContext({ viewport: { width: w, height: h } });
    await ctx.route("**/*", (r) => (r.request().url().startsWith("http://127.0.0.1") ? r.continue() : r.abort()));
    const p = await ctx.newPage();
    await p.goto("http://127.0.0.1:5822/site-v3/" + pg.replace("@", "?"), { waitUntil: "networkidle" });
    const r = await p.evaluate(() => {
      const main = document.querySelector("main");
      const kids = [...main.querySelectorAll(":scope > *, .split > *, .plans > *, .inquiry-layout > *")].filter(e => e.tagName !== "DIALOG");
      // overlap: any section child overflowing its parent box
      const bad = [];
      for (const e of main.querySelectorAll(".split, .plans, .inquiry-layout, .plan")) if (e.scrollHeight > e.clientHeight + 1) bad.push(e.className + ":" + (e.scrollHeight - e.clientHeight));
      const mr = main.getBoundingClientRect(), fr = document.querySelector("footer").getBoundingClientRect();
      const top = Math.min(...kids.map(k => k.getBoundingClientRect().top));
      const all = [...main.querySelectorAll("*")].filter((e) => !e.closest("dialog") && e.getClientRects().length);
      const maxBottom = Math.max(...all.map((e) => e.getBoundingClientRect().bottom));
      const intoFooter = Math.round(maxBottom - fr.top);
      return { intoFooter, doc: document.documentElement.scrollHeight, docW: document.documentElement.scrollWidth, bad, mainOverflow: main.scrollHeight - main.clientHeight, negTop: top < mr.top - 1 };
    });
    const fits = r.doc <= h;
    const line = [pg.padEnd(15), vp.padEnd(9), "doc", r.doc, fits ? "fits" : "scrolls", r.docW > w ? "X-OVERFLOW" : "", r.bad.length ? "INNER-OVERFLOW " + r.bad.join(",") : "", r.mainOverflow > 0 ? "MAIN-OVERFLOW " + r.mainOverflow : "", r.negTop ? "CLIPPED-TOP" : "", r.intoFooter > 1 ? "OVERLAPS-FOOTER " + r.intoFooter : ""].join(" ");
    console.log(line);
    out.push(line);
    await ctx.close();
  }
  await b.close();
  if (process.argv[3]) require("fs").writeFileSync(process.argv[3], out.join("\n") + "\n");
})();
