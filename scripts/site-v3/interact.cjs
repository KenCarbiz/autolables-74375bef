const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const fs = require("fs");
const path = require("path");
const OUT = path.resolve(process.argv[2]);
const APP = "http://127.0.0.1:5802";
fs.mkdirSync(OUT, { recursive: true });
const log = [];
const check = (name, ok, extra = "") => log.push(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`);

(async () => {
  const browser = await chromium.launch();
  const vps = [["Desktop", 1280, 800], ["iPad", 1024, 768], ["Portrait", 834, 1194], ["Mobile", 390, 844]];
  for (const [vn, w, h] of vps) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const p = await ctx.newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("console", (m) => m.type() === "error" && errors.push(m.text()));

    await p.goto(APP + "/site-v3", { waitUntil: "networkidle" });
    await p.getByRole("tab", { name: "Connected record" }).click();
    await p.mouse.move(5, h - 5);
    await p.waitForTimeout(150);
    await p.screenshot({ path: `${OUT}/app-home-${vn}-Interactive-light.jpg`, fullPage: vn === "Mobile", type: "jpeg", quality: 82 });
    await p.getByRole("button", { name: "Dark" }).click();
    await p.mouse.move(5, h - 5);
    await p.waitForTimeout(150);
    check(`${vn} home dark pressed`, (await p.getByRole("button", { name: "Dark" }).getAttribute("aria-pressed")) === "true");
    check(`${vn} home device dark`, (await p.locator(".device").getAttribute("data-theme")) === "dark");
    await p.screenshot({ path: `${OUT}/app-home-${vn}-Interactive-dark.jpg`, fullPage: vn === "Mobile", type: "jpeg", quality: 82 });
    if (vn !== "Mobile") {
      await p.locator(".preview-stage").hover();
      check(`${vn} hover shows opposite`, (await p.locator(".device").getAttribute("data-theme")) === "light");
      await p.mouse.move(5, h - 5);
      check(`${vn} leave restores`, (await p.locator(".device").getAttribute("data-theme")) === "dark");
    }
    await p.locator(".preview-stage").focus();
    check(`${vn} focus shows opposite`, (await p.locator(".device").getAttribute("data-theme")) === "light");
    await p.getByRole("button", { name: "Dark" }).focus();
    check(`${vn} blur restores`, (await p.locator(".device").getAttribute("data-theme")) === "dark");
    const m = await p.evaluate(() => document.documentElement.scrollHeight);
    check(`${vn} home connected-record no overflow`, vn === "Mobile" || m <= h, `docH=${m}`);

    await p.goto(APP + "/site-v3/installation", { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Dark" }).click();
    await p.mouse.move(5, h - 5);
    await p.screenshot({ path: `${OUT}/app-installation-${vn}-Interactive-dark.jpg`, fullPage: vn === "Mobile", type: "jpeg", quality: 82 });

    await p.goto(APP + "/site-v3/documents", { waitUntil: "networkidle" });
    for (const [label, key] of [["FTC Buyers Guide", "buyers"], ["New-car dealer addendum", "new"], ["Used-car dealer addendum", "addendum"], ["Used-car window sticker", "used"]]) {
      await p.getByRole("tab", { name: new RegExp(label) }).click();
      const prev = await p.locator(".paper-stage").getAttribute("data-preview");
      const sel = await p.getByRole("tab", { name: new RegExp(label) }).getAttribute("aria-selected");
      check(`${vn} doc ${key}`, prev === key && sel === "true");
      const dh = await p.evaluate(() => document.documentElement.scrollHeight);
      check(`${vn} doc ${key} no overflow`, vn === "Mobile" || dh <= h, `docH=${dh}`);
      if (vn === "Desktop" || key === "buyers") await p.screenshot({ path: `${OUT}/app-documents-${vn}-${key}.jpg`, fullPage: vn === "Mobile", type: "jpeg", quality: 82 });
    }
    await p.getByRole("tab", { name: /Used-car window sticker/ }).focus();
    await p.keyboard.press("ArrowDown");
    check(`${vn} doc arrow key`, (await p.locator(".paper-stage").getAttribute("data-preview")) === "buyers");

    if (w < 1280) {
      await p.getByRole("button", { name: "Menu" }).click();
      await p.waitForTimeout(100);
      await p.screenshot({ path: `${OUT}/app-menu-${vn}-open.jpg` });
      await p.getByRole("link", { name: "Pricing" }).focus();
      await p.keyboard.press("Escape");
      const exp = await p.getByRole("button", { name: "Menu" }).getAttribute("aria-expanded");
      const focused = await p.evaluate(() => document.activeElement?.getAttribute("aria-label"));
      check(`${vn} menu escape`, exp === "false" && focused === "Menu", `${exp} ${focused}`);
    } else {
      await p.getByRole("button", { name: "Product" }).click();
      await p.screenshot({ path: `${OUT}/app-product-menu-${vn}.jpg` });
      await p.getByRole("link", { name: "MarketPASS" }).first().focus();
      await p.keyboard.press("Escape");
      const exp = await p.getByRole("button", { name: "Product" }).getAttribute("aria-expanded");
      const focused = await p.evaluate(() => document.activeElement?.textContent?.trim());
      check(`${vn} product escape`, exp === "false" && focused === "Product", `${exp} ${focused}`);
    }
    await p.getByRole("button", { name: "Document and print safeguards" }).click();
    check(`${vn} dialog opens`, await p.locator("dialog[open]").isVisible());
    await p.keyboard.press("Escape");
    check(`${vn} dialog closes`, (await p.locator("dialog[open]").count()) === 0);
    check(`${vn} no console errors`, errors.length === 0, errors.join(" | ").slice(0, 300));
    await ctx.close();
  }
  await browser.close();
  fs.writeFileSync(`${OUT}/interaction-checks.txt`, log.join("\n") + "\n");
  console.log(log.join("\n"));
})();
