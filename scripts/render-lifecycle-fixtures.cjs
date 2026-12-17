// Renders the 11 lifecycle design fixtures from a running dev server for the
// handoff scorer: 1440x900 CSS px, device scale 1, fixed timezone, reduced motion.
// Usage: node scripts/render-lifecycle-fixtures.cjs <outDir> [baseUrl]
const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");

const IDS = [
  "AutoLabels_Workspace_01_Inventory_Desk",
  "AutoLabels_Workspace_02_Showroom_Header",
  "AutoLabels_Workspace_03_Print_Workbench",
  "AutoLabels_Workspace_04_Installation_Proof",
  "AutoLabels_Lifecycle_01_Intake",
  "AutoLabels_Lifecycle_02_Manager_Authorization",
  "AutoLabels_Lifecycle_03_Get_Ready",
  "AutoLabels_Lifecycle_04_Install_Verification",
  "AutoLabels_Lifecycle_05_Print_and_Replacement",
  "AutoLabels_Lifecycle_06_Retail_Clearance",
  "AutoLabels_Lifecycle_07_Deal_and_Delivery",
];

(async () => {
  const out = process.argv[2];
  const base = process.argv[3] || "http://127.0.0.1:8080";
  if (!out) throw new Error("Usage: render-lifecycle-fixtures.cjs <outDir> [baseUrl]");
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, timezoneId: "America/New_York", reducedMotion: "reduce" });
  const page = await ctx.newPage();
  for (const id of IDS) {
    await page.goto(`${base}/lifecycle/design-fixture/${id}`, { waitUntil: "networkidle" });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((i) => (i.complete ? null : i.decode().catch(() => null))));
    });
    await page.screenshot({ path: path.join(out, `${id}.png`) });
  }
  await browser.close();
})();
