const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const fs = require("fs");
const path = require("path");
const OUT = path.resolve(process.argv[2]);
const only = process.argv[3] ? process.argv[3].split(",") : null;
const APP = "http://127.0.0.1:5812";
const PROTO = "http://127.0.0.1:5811";
const pages = {
  choices: ["/site-v3/choices", "Interactive choices"],
  records: ["/site-v3/records", "Record packet"],
  marketpass: ["/site-v3/marketpass", "Document view"],
};
const vps = [["Desktop", 1280, 800], ["iPad", 1024, 768], ["iPadPortrait", 834, 1194], ["Mobile", 390, 844]];
const extra = [["1440", 1440, 900], ["1366", 1366, 768], ["Short", 1280, 640]];
fs.mkdirSync(OUT, { recursive: true });
const log = [];
const check = (name, ok, x = "") => log.push(`${ok ? "PASS" : "FAIL"} ${name} ${x}`);
const settle = async (p) => { await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(250); };
const dims = (p) => p.evaluate(() => {
  const cta = document.querySelector(".cta-band").getBoundingClientRect().top;
  const vis = [...document.querySelectorAll(".proof-art, .preview-column > .fineprint")].filter((e) => e.offsetParent);
  const last = Math.max(...vis.map((e) => e.getBoundingClientRect().bottom));
  return { h: document.documentElement.scrollHeight, w: document.documentElement.scrollWidth, clear: Math.round(cta - last) };
});
const fits = (vn, d, h) => vn === "Mobile" || (vn === "Short" ? d.clear >= 0 : d.h <= h && d.clear >= 0);
const label = (vn) => (vn === "Short" ? "scrolls without overlap" : vn === "Mobile" ? "scrolls" : "fits without overlap");

(async () => {
  const browser = await chromium.launch();
  for (const [key, [route, uiTab]] of Object.entries(pages)) {
    if (only && !only.includes(key)) continue;
    for (const [vn, w, h] of [...vps, ...extra]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
      const p = await ctx.newPage();
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      const full = vn === "Mobile";
      await p.goto(APP + route, { waitUntil: "networkidle" });
      await p.mouse.move(w - 3, h - 3);
      await settle(p);
      let d = await dims(p);
      check(`${key} ${vn} base ${label(vn)}`, fits(vn, d, h), `docH=${d.h} vh=${h} clear=${d.clear}`);
      check(`${key} ${vn} base no x-overflow`, d.w <= w, `docW=${d.w}`);
      await p.screenshot({ path: `${OUT}/app-${key}-${vn}.jpg`, fullPage: full, type: "jpeg", quality: 82 });
      await p.getByRole("tab", { name: uiTab }).click();
      await p.mouse.move(w - 3, h - 3);
      await settle(p);
      d = await dims(p);
      check(`${key} ${vn} ui ${label(vn)}`, fits(vn, d, h), `docH=${d.h} vh=${h} clear=${d.clear}`);
      if (vps.find((v) => v[0] === vn)) {
        await p.screenshot({ path: `${OUT}/app-${key}-${vn}-Interactive-light.jpg`, fullPage: full, type: "jpeg", quality: 82 });
        await p.getByRole("button", { name: "Dark" }).click();
        await p.mouse.move(w - 3, h - 3);
        await p.waitForTimeout(150);
        check(`${key} ${vn} dark pressed`, (await p.getByRole("button", { name: "Dark" }).getAttribute("aria-pressed")) === "true");
        check(`${key} ${vn} device dark`, (await p.locator(".device").getAttribute("data-theme")) === "dark");
        await p.screenshot({ path: `${OUT}/app-${key}-${vn}-Interactive-dark.jpg`, fullPage: full, type: "jpeg", quality: 82 });
        await p.locator(".preview-stage").focus();
        check(`${key} ${vn} focus opposite`, (await p.locator(".device").getAttribute("data-theme")) === "light");
        await p.getByRole("button", { name: "Dark" }).focus();
        check(`${key} ${vn} blur restores`, (await p.locator(".device").getAttribute("data-theme")) === "dark");
        if (key === "choices") {
          const grp = (n) => p.getByRole("group", { name: `${n} decision` });
          const total = () => p.locator(".selection-total b").textContent();
          check(`${key} ${vn} optionals unselected`, (await p.locator(".decisions button[aria-pressed=true]").count()) === 0 && (await total()) === "$0");
          await grp("Interior protection").getByRole("button", { name: "Accept" }).click();
          await grp("Vehicle service contract").getByRole("button", { name: "Decline" }).click();
          check(`${key} ${vn} subtotal $495`, (await total()) === "$495", await total());
          check(`${key} ${vn} accept pressed`, (await grp("Interior protection").getByRole("button", { name: "Accept" }).getAttribute("aria-pressed")) === "true");
          await p.mouse.move(w - 3, h - 3);
          await p.waitForTimeout(150);
          d = await dims(p);
          check(`${key} ${vn} accepted ${label(vn)}`, fits(vn, d, h), `docH=${d.h} clear=${d.clear}`);
          await p.screenshot({ path: `${OUT}/app-${key}-${vn}-accepted-dark.jpg`, fullPage: full, type: "jpeg", quality: 82 });
        }
        if (key === "records") {
          await p.getByRole("button", { name: "Explore the record safeguards" }).click();
          check(`${key} ${vn} dialog opens`, await p.locator("dialog[open]").isVisible());
          await p.keyboard.press("Escape");
          check(`${key} ${vn} dialog closes`, (await p.locator("dialog[open]").count()) === 0);
        }
        const txt = await p.evaluate(() => document.querySelector("main").innerText);
        check(`${key} ${vn} no Passport in copy`, !/passport/i.test(txt.replace(/MarketPASS/g, "")));
      }
      check(`${key} ${vn} no console errors`, errors.length === 0, errors.join(" | ").slice(0, 300));
      await ctx.close();
      if (vps.find((v) => v[0] === vn) || vn === "1440" || vn === "1366") {
        for (const [suffix, q] of [["", ""], ["-Interactive-light", "?view=ui"], ["-Interactive-dark", "?view=ui&theme=dark"]]) {
          if (suffix && !vps.find((v) => v[0] === vn)) continue;
          const c2 = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
          const q2 = await c2.newPage();
          await q2.goto(`${PROTO}/${q}#/${key}`, { waitUntil: "networkidle" });
          await q2.mouse.move(w - 3, h - 3);
          await settle(q2);
          const pd = await dims(q2);
          log.push(`INFO proto ${key} ${vn}${suffix} docH=${pd.h}`);
          await q2.screenshot({ path: `${OUT}/proto-${key}-${vn}${suffix}.jpg`, fullPage: full, type: "jpeg", quality: 82 });
          await c2.close();
        }
      }
    }
  }
  await browser.close();
  fs.writeFileSync(`${OUT}/checks.txt`, log.join("\n") + "\n");
  console.log(log.join("\n"));
})();
