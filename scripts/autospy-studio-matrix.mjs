// Opens every Demo Studio acceptance view in Chromium against a running dev
// server and checks that it rendered: the view's phrase is on the page and
// no page error fired. Usage: node scripts/autospy-studio-matrix.mjs [origin] [outDir]
// Screenshots are written only when outDir is given.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Resolved through require so a globally installed Playwright also works.
const { chromium } = createRequire(import.meta.url)("playwright");

const origin = process.argv[2] ?? "http://127.0.0.1:5199";
const offline = process.env.AUTOSPY_FIXTURE_OFFLINE === "1";
if (offline && !["127.0.0.1", "localhost"].includes(new URL(origin).hostname)) throw new Error("Offline fixture capture must use loopback");
const outDir = process.argv[3];
if (outDir) mkdirSync(outDir, { recursive: true });

const src = readFileSync(new URL("../src/lib/autospyStudio/viewMatrix.ts", import.meta.url), "utf8");
const body = src.slice(src.indexOf("export const STUDIO_VIEWS"));
const D = "/autospy-studio-fixture/demos/demo-scranton-norwich";
const G = "state=generated";
const SIL = "3GCUDDED4TG102187";
// The matrix is plain data; evaluate its array literal with the three constants it uses.
const views = new Function("D", "G", "SIL", `return ${body.slice(body.indexOf("["), body.lastIndexOf("]") + 1)};`)(D, G, SIL);

views.push({id:"dealer-01",name:"Chevrolet Morning",path:"/autospy-dealer-fixture",expect:"Your Daily Inventory"},{id:"dealer-02",name:"Chevrolet Morning mobile",path:"/autospy-dealer-fixture",viewport:"mobile",expect:"Your Daily Inventory"},{id:"dealer-03",name:"Chevrolet filtered inventory",path:"/autospy-dealer-fixture",clicks:["4 Vehicles to review"],expect:"4 sample vehicles"});
views.push({id:"dealer-04",name:"VIN Intelligence detail",path:"/autospy-dealer-fixture",clicks:["4 Vehicles to review","View 2026 Silverado 1500 LT details"],expect:"No approved head-on artwork"},{id:"dealer-05",name:"VIN Intelligence mobile",path:"/autospy-dealer-fixture",viewport:"mobile",clicks:["4 Vehicles to review","View 2026 Silverado 1500 LT details"],expect:"No approved head-on artwork"});
views.push({id:"dealer-06",name:"Inventory grid",path:"/autospy-dealer-fixture",clicks:["Inventory Intelligence"],expect:"6 sample vehicles"},{id:"dealer-07",name:"Inventory list mobile",path:"/autospy-dealer-fixture",viewport:"mobile",clicks:["Inventory Intelligence","list view"],expect:"6 sample vehicles"},{id:"dealer-08",name:"Pricing Desk worksheet",path:"/autospy-dealer-fixture",clicks:["Pricing Desk","Market position","Match comparison"],expect:"Same as the sample comparison"},{id:"dealer-09",name:"Pricing Desk mobile",path:"/autospy-dealer-fixture",viewport:"mobile",clicks:["Pricing Desk","Market position","Beat by $250"],expect:"$250 below"});
views.push({id:"dealer-10",name:"Manager assignment queue",path:"/autospy-dealer-fixture",clicks:["Pricing Desk","Market position","Match comparison","Create local assignment"],expect:"1 local assignments"},{id:"dealer-11",name:"Manager assignment mobile",path:"/autospy-dealer-fixture",viewport:"mobile",clicks:["Manager Assignments"],expect:"No matching assignments"},{id:"dealer-12",name:"Customer presentation sample",path:"/autospy-dealer-fixture",clicks:["Customer Presentations"],expect:"Sample only — not for customer use"},{id:"dealer-13",name:"Customer presentation mobile",path:"/autospy-dealer-fixture",viewport:"mobile",clicks:["Customer Presentations"],expect:"Customer issuance unavailable"});
views.push({id:"dealer-14",name:"Competitive Intelligence",path:"/autospy-dealer-fixture",clicks:[{name:"Competitive Intelligence",sampleCompetitors:[1,2,3,4,5]},{name:"Sample competitor 06",sampleCompetitors:[1,2,3,4,5,6]}],expect:"6 of 10 sample competitors selected"},{id:"dealer-15",name:"Competitive watched mobile",path:"/autospy-dealer-fixture",viewport:"mobile",clicks:["Competitive Intelligence","Watch 2026 Silverado 1500 LT","Watched vehicles only"],expect:"1 sample comparison rows"},{id:"dealer-16",name:"Report archive",path:"/autospy-dealer-fixture",clicks:["Reports & Settings","Capture sample report"],expect:"1 sample reports"},{id:"dealer-17",name:"Report settings mobile",path:"/autospy-dealer-fixture",viewport:"mobile",clicks:["Reports & Settings"],expect:"Delivery disabled"});
views.push({id:"dealer-18",name:"Inventory equipment drilldown",path:"/autospy-dealer-fixture",clicks:["Inventory Intelligence","Equipment for 2026 Traverse LT"],expect:"Equipment Match"},{id:"dealer-19",name:"Inventory history drilldown mobile",path:"/autospy-dealer-fixture",viewport:"mobile",clicks:["Inventory Intelligence","Price history for 2026 Traverse LT"],expect:"No verified price history"},{id:"dealer-20",name:"VIN selected vehicle pricing",path:"/autospy-dealer-fixture",clicks:["Inventory Intelligence","View 2026 Traverse LT details","Adjust price"],expect:"$45,265"});
views.push({id:"dealer-21",name:"One tap rank improvement",path:"/autospy-dealer-fixture",clicks:["Pricing Desk","Move up one position"],expect:"#2 of 6"},{id:"dealer-22",name:"One tap first position mobile",path:"/autospy-dealer-fixture",viewport:"mobile",clicks:["Pricing Desk","Market position","Move to #1"],expect:"#1 of 6"});
views.push({id:"dealer-23",name:"Compact pricing preferences mobile",path:"/autospy-dealer-fixture",viewport:"mobile",clicks:["Pricing Desk","Pricing control settings"],expect:"Pinned shortcut"},{id:"dealer-24",name:"Compact pricing actions",path:"/autospy-dealer-fixture",clicks:["Pricing Desk","Market position"],expect:"Custom beat amount"});
views.push({id:"dealer-25",name:"Market leadership model goals",path:"/autospy-dealer-fixture",clicks:["0 / 2 Leadership vs. Goal"],expect:"Market Leadership Strategy"},{id:"dealer-26",name:"Leadership goal settings mobile",path:"/autospy-dealer-fixture",viewport:"mobile",clicks:["0 / 2 Leadership vs. Goal","Configure goals"],expect:"Minimum winning units"},{id:"dealer-27",name:"Leadership trim drilldown",path:"/autospy-dealer-fixture",clicks:["0 / 2 Leadership vs. Goal","By trim","Review leadership for Silverado 1500 LT"],expect:"1 sample vehicles"});
views.push({id:"dealer-28",name:"Strategic rank thresholds",path:"/autospy-dealer-fixture",viewport:"mobile",clicks:["0 / 2 Leadership vs. Goal","Configure goals","Top 3"],expect:"Target rank or better"});
const browser = await chromium.launch();
let failed = 0;
for (const v of views) {
  const mobile = v.viewport === "mobile";
  const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: outDir ? 2 : 1, timezoneId: "America/New_York" });
  if (offline) await page.route("**/*", route => {
    const url = new URL(route.request().url());
    return url.origin === new URL(origin).origin || ["data:", "blob:"].includes(url.protocol) ? route.continue() : route.abort();
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin + v.path, { waitUntil: "networkidle" });
  for (const action of v.clicks ?? []) {
    const step = typeof action === "string" ? { name: action } : action;
    const { name } = step;
    const target = page.getByRole("button", { name, exact: true }).or(page.getByRole("tab", { name, exact: true })).or(page.getByRole("checkbox", { name, exact: true })).first();
    await target.click();
    await page.waitForTimeout(name === "Generate preview" ? 1800 : 500);
    // Verify the initial five Chevrolet slots and the sixth selection against
    // the actual checkboxes, not just a replacement count in the rendered copy.
    if (step.sampleCompetitors) {
      const group = page.getByRole("group", { name: "Sample competitor selections", exact: true });
      const count = await group.getByRole("checkbox", { checked: true }).count();
      if (count !== step.sampleCompetitors.length) errors.push(`After ${name}: ${count} checked competitors, expected ${step.sampleCompetitors.length}`);
      for (let i = 1; i <= 10; i++) {
        const label = `Sample competitor ${String(i).padStart(2, "0")}`;
        const checked = await group.getByRole("checkbox", { name: label, exact: true }).isChecked();
        if (checked !== step.sampleCompetitors.includes(i)) errors.push(`After ${name}: incorrect selection for ${label}`);
      }
      const summary = `${step.sampleCompetitors.length} of 10 sample competitors selected`;
      if (!(await page.locator("body").innerText()).includes(summary)) errors.push(`After ${name}: missing selection summary "${summary}"`);
    }
  }
  await page.waitForTimeout(400);
  const text = await page.locator("body").innerText();
  await page.evaluate(() => document.fonts.ready);
  const layout = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth - window.innerWidth, brokenImages: Array.from(document.images).filter(img => img.complete && img.naturalWidth === 0).map(img => img.alt || "image") }));
  if (mobile && layout.overflow > 2) errors.push(`Mobile document overflows by ${layout.overflow}px`);
  if (layout.brokenImages.length) errors.push(`Broken images: ${layout.brokenImages.join(", ")}`);
  const ok = text.toLowerCase().includes(v.expect.toLowerCase()) && errors.length === 0;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${v.id} ${v.name}${ok ? "" : ` (missing "${v.expect}"${errors.length ? `; errors: ${errors.join(" | ")}` : ""})`}`);
  if (outDir) await page.screenshot({ path: join(outDir, `${v.id}-${v.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}${mobile ? "-390" : "-1440"}.png`), fullPage: true });
  await page.close();
}
await browser.close();
console.log(`${views.length - failed} of ${views.length} views rendered`);
process.exit(failed ? 1 : 0);
