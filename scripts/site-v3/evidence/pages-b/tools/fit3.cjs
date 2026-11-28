const { chromium } = require(process.env.PLAYWRIGHT_PATH);
(async () => {
  const b = await chromium.launch();
  for (const [key, tab] of [["choices","Interactive choices"],["records","Record packet"],["marketpass","Document view"]]) for (const [w,h] of [[1280,640],[1280,720],[1280,760],[1280,761],[1366,768],[1194,834],[1536,1024],[1280,951],[1280,1000],[1920,1080],[1440,960],[900,1194],[768,1024],[834,1112],[1100,800],[1024,700],[1024,741],[1024,761],[1024,767],[1180,768],[1100,740],[1280,1060],[1280,1061],[1600,1100],[1000,1151],[1000,700]]) {
    const p = await b.newPage({ viewport: { width: w, height: h } });
    await p.goto(`http://127.0.0.1:5812/site-v3/${key}`, { waitUntil: "networkidle" });
    await p.getByRole("tab", { name: tab }).click();
    if (key === "choices") { await p.getByRole("button", { name: "Accept" }).first().click(); }
    await p.waitForTimeout(200);
    const r = await p.evaluate(() => {
      const scr = document.querySelector(".device-screen");
      const ctaTop = document.querySelector(".cta-band").getBoundingClientRect().top;
      const note = document.querySelector(".preview-column > .fineprint").getBoundingClientRect().bottom;
      const dev = document.querySelector(".device").getBoundingClientRect().bottom;
      // deepest content bottom inside screen
      let deep = 0; scr.querySelectorAll("*").forEach(e => { const r = e.getBoundingClientRect(); if (r.height) deep = Math.max(deep, r.bottom); });
      const sb = scr.getBoundingClientRect().bottom;
      return { gapNoteCta: Math.round(ctaTop - note), devVsCta: Math.round(ctaTop - dev), screenSpare: Math.round(sb - deep), scr: `${scr.scrollHeight}/${scr.clientHeight}`, docH: document.documentElement.scrollHeight };
    });
    const ok = r.gapNoteCta >= 0 && r.screenSpare >= 0 && true;
    console.log(ok ? "OK  " : "BAD ", key, w, h, JSON.stringify(r));
    await p.close();
  }
  await b.close();
})();
