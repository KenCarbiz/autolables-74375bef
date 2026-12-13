// Development-only actual-component verification. No fixture route is added to
// the application. Usage: NODE_PATH=/path/to/playwright/node_modules node
// scripts/autospy-inbox-browser.mjs /absolute/evidence/output
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { createServer } from "vite";
import react from "@vitejs/plugin-react-swc";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const repo = fileURLToPath(new URL("../", import.meta.url));
const base = join(repo, "scripts/autospy-inbox-browser");
if (!process.argv[2]) throw Error("Supply an evidence output directory outside src");
const evidence = resolve(process.argv[2]);
if (evidence === join(repo, "src") || evidence.startsWith(join(repo, "src") + "/")) throw Error("Browser evidence must stay outside the production source tree");
const files = ["src/components/autospy/MorningNotificationsV2.tsx", "src/components/autospy/MorningReportsV2.tsx", "src/lib/autospy/morningNotificationsV2Contract.ts", "src/lib/autospy/morningReportsV2Contract.ts", "src/lib/autospy/liveChevroletDashboardContract.ts", "src/pages/autospy/AutospyMorningNotificationsV2.tsx", "src/pages/autospy/AutospyMorningReportsV2.tsx", "src/index.css", "tailwind.config.ts", "scripts/autospy-inbox-browser/main.tsx", "scripts/autospy-inbox-browser/index.html", "scripts/autospy-inbox-browser.mjs"];
const hash = value => createHash("sha256").update(value).digest("hex");
const hashSource = async () => Object.fromEntries(await Promise.all(files.map(async name => [name, hash(await readFile(join(repo, name)))])));
const hashesBefore = await hashSource();
await mkdir(evidence, { recursive: true });
const generated = await mkdtemp(join(tmpdir(), "autospy-inbox-browser-"));
const generatedCssPath = join(generated, "app.css");
// Compile the actual application stylesheet/config into temporary output. The
// harness never changes or substitutes component source or decoder behavior.
execFileSync(process.execPath, [require.resolve("tailwindcss/lib/cli.js"), "--config", join(repo, "tailwind.config.ts"), "--input", join(repo, "src/index.css"), "--output", generatedCssPath, "--minify"], { cwd: repo, stdio: "pipe" });
const generatedCss = await readFile(generatedCssPath);
const server = await createServer({
  configFile: false, root: base, cacheDir: join(generated, "vite-cache"), logLevel: "warn",
  plugins: [react(), { name: "isolated-inbox-css", configureServer(vite) { vite.middlewares.use("/__inbox-styles.css", (_request, response) => { response.setHeader("Content-Type", "text/css"); response.setHeader("Cache-Control", "no-store"); response.end(generatedCss); }); } }],
  resolve: { alias: { "@": join(repo, "src"), react: join(repo, "node_modules/react"), "react-dom": join(repo, "node_modules/react-dom") } },
  optimizeDeps: { noDiscovery: true, include: ["react", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime", "zod"] },
  server: { host: "127.0.0.1", port: 0, strictPort: true, hmr: false, fs: { allow: [base, repo] } },
});
await server.listen();
const address = server.httpServer.address();
if (!address || typeof address === "string") throw Error("Expected isolated loopback server");
const origin = `http://127.0.0.1:${address.port}`;
let browser, failure = null;
const results = [];
const reportId = "44444444-4444-4444-8444-444444444444";
async function scenario(name, viewport, url, verify) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, timezoneId: "America/New_York" });
  const page = await context.newPage();
  const errors = [], blocked = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.route("**/*", async route => {
    const target = new URL(route.request().url());
    if (target.origin !== origin) { blocked.push(target.origin); await route.abort(); }
    else await route.continue();
  });
  const screenshot = `${evidence}/${name}.png`;
  try {
    await page.clock.install({ time: new Date("2026-12-13T10:59:00.000Z") });
    await page.clock.pauseAt(new Date("2026-12-13T11:00:00.000Z"));
    await page.goto(`${origin}${url}`, { waitUntil: "networkidle" });
    if (name.includes("dark")) await page.evaluate(() => document.documentElement.classList.add("dark"));
    const details = await verify(page, context);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.equal(overflow, false, `${name}: horizontal overflow`);
    assert.deepEqual(errors, [], `${name}: browser errors`);
    assert.deepEqual(blocked, [], `${name}: unexpected outbound requests`);
    await page.screenshot({ path: screenshot, fullPage: true });
    results.push({ name, viewport, pass: true, screenshot, details: details ?? null, horizontalOverflow: false, browserErrors: errors, outboundRequests: blocked });
    console.log(`PASS ${name}`);
  } catch (error) {
    await page.screenshot({ path: screenshot, fullPage: true }).catch(() => {});
    results.push({ name, viewport, pass: false, screenshot, error: error instanceof Error ? error.message : String(error), browserErrors: errors, outboundRequests: blocked });
    throw error;
  } finally {
    await context.close();
  }
}
const desktop = { width: 1440, height: 1000 }, mobile = { width: 390, height: 844 }, small = { width: 320, height: 740 };
const text = (page, value) => page.getByText(value, { exact: true }).waitFor();
const audit = page => page.evaluate(() => ({ listCalls: window.__audit.listCalls, seenCalls: window.__audit.seenCalls, reportCalls: window.__audit.reportCalls, events: window.__audit.events, abortedLists: window.__audit.listSignals.map(s => s.aborted), abortedSeen: window.__audit.seenSignals.map(s => s.aborted) }));
try {
  browser = await chromium.launch({ headless: true, ...(process.env.AUTOSPY_INBOX_BROWSER_EXECUTABLE ? { executablePath: process.env.AUTOSPY_INBOX_BROWSER_EXECUTABLE } : {}) });
  for (const [name, viewport] of [["desktop-due-mixed", desktop], ["mobile-due-mixed", mobile], ["small-mobile-due-mixed", small], ["dark-desktop-due-mixed", desktop], ["dark-mobile-due-mixed", mobile]]) {
    await scenario(name, viewport, "/?scenario=mixed", async page => {
      await text(page, "1 unseen · 1 seen · 2 due notifications");
      assert.equal(await page.getByRole("article").count(), 2);
      assert.equal(await page.getByRole("link", { name: "Open report for 2026-12-13" }).getAttribute("href"), `/autospy/chevrolet/morning-reports?report=${reportId}`);
      assert.equal((await audit(page)).seenCalls, 0);
      const targets = await page.locator("button,a").evaluateAll(elements => elements.map(element => element.getBoundingClientRect().height));
      assert.ok(targets.every(height => height >= 44), `${name}: minimum touch target`);
      const contrast = await page.getByRole("link", { name: "Open report for 2026-12-13" }).evaluate(element => {
        const styles = getComputedStyle(element);
        const luminance = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
        const foreground = luminance(styles.color), background = luminance(styles.backgroundColor);
        return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
      });
      assert.ok(contrast >= 4.5, `${name}: CTA text contrast ${contrast}`);
      return { ctaContrast: contrast, minimumTouchTargetHeight: Math.min(...targets) };
    });
  }
  await scenario("desktop-explicit-ack", desktop, "/?scenario=ack-delayed", async page => {
    await text(page, "1 unseen · 0 seen · 1 due notification");
    await page.getByRole("button", { name: "Mark notification for 2026-12-13 seen" }).click();
    await text(page, "Saving acknowledgement…");
    await text(page, "Unseen");
    await page.clock.runFor(13_000);
    assert.equal((await audit(page)).listCalls, 1);
    assert.equal((await audit(page)).seenCalls, 1);
    await page.evaluate(() => window.__resolveAck());
    await text(page, "0 unseen · 1 seen · 1 due notification");
    assert.deepEqual((await audit(page)).events, ["list:start", "list:end", "seen:start", "seen:end", "list:start", "list:end"]);
  });
  await scenario("mobile-empty", mobile, "/?scenario=empty", async page => {
    await text(page, "No morning notifications are due for this store.");
    assert.equal((await audit(page)).seenCalls, 0);
  });
  await scenario("mobile-invalid-response", mobile, "/?scenario=invalid", async page => {
    await text(page, "Morning notifications are unavailable for this store. Refresh to recheck access.");
    await page.clock.runFor(60_000);
    assert.equal((await audit(page)).listCalls, 1);
    assert.equal(await page.getByRole("article").count(), 0);
  });
  await scenario("desktop-revoked-renewal", desktop, "/?scenario=revoked", async page => {
    await text(page, "Report for 2026-12-13");
    await page.clock.runFor(13_000);
    await text(page, "Morning notifications are unavailable for this store. Refresh to recheck access.");
    assert.equal(await page.getByRole("article").count(), 0);
    await page.clock.runFor(60_000);
    assert.equal((await audit(page)).listCalls, 2);
  });
  await scenario("desktop-hung-renewal", desktop, "/?scenario=hung-renewal", async page => {
    await text(page, "Report for 2026-12-13");
    await page.clock.runFor(13_000);
    assert.equal(await page.getByRole("button", { name: "Mark notification for 2026-12-13 seen" }).isDisabled(), true);
    await page.clock.runFor(2_001);
    await text(page, "Notification access expired. Waiting for the current request to finish…");
    assert.equal(await page.getByRole("article").count(), 0);
    await page.clock.runFor(13_000);
    assert.equal((await audit(page)).abortedLists[1], true);
    assert.equal((await audit(page)).listCalls, 2);
  });
  await scenario("mobile-unknown-ack", mobile, "/?scenario=ack-failed", async page => {
    await text(page, "Report for 2026-12-13");
    await page.getByRole("button", { name: "Mark notification for 2026-12-13 seen" }).click();
    await text(page, "The acknowledgement could not be confirmed. Refresh to check the notification’s current status before trying again.");
    await page.clock.runFor(60_000);
    assert.equal((await audit(page)).listCalls, 1);
    assert.equal((await audit(page)).seenCalls, 1);
    assert.equal(await page.getByRole("article").count(), 0);
  });
  await scenario("desktop-hung-ack", desktop, "/?scenario=ack-hung", async page => {
    await text(page, "Report for 2026-12-13");
    await page.clock.runFor(5_000);
    await page.getByRole("button", { name: "Mark notification for 2026-12-13 seen" }).click();
    await page.clock.runFor(10_001);
    await text(page, "Notification access expired. Waiting for the current request to finish…");
    assert.equal(await page.getByRole("article").count(), 0);
    await page.clock.runFor(5_000);
    await text(page, "The acknowledgement could not be confirmed. Refresh to check the notification’s current status before trying again.");
    assert.equal((await audit(page)).abortedSeen[0], true);
    await page.evaluate(() => window.__resolveAck());
    assert.equal((await audit(page)).listCalls, 1);
    assert.equal((await audit(page)).seenCalls, 1);
  });
  await scenario("mobile-offline-ack", mobile, "/?scenario=ack-hung", async (page, context) => {
    await text(page, "Report for 2026-12-13");
    await page.getByRole("button", { name: "Mark notification for 2026-12-13 seen" }).click();
    await context.setOffline(true);
    await text(page, "Notification access is paused while this page is hidden or offline. Refresh when you return.");
    assert.equal((await audit(page)).abortedSeen[0], true);
    assert.equal(await page.getByRole("article").count(), 0);
    await context.setOffline(false);
    await page.clock.runFor(60_000);
    assert.equal((await audit(page)).listCalls, 1);
    assert.equal((await audit(page)).seenCalls, 1);
  });
  await scenario("desktop-hidden-ack", desktop, "/?scenario=ack-hung", async page => {
    await text(page, "Report for 2026-12-13");
    await page.getByRole("button", { name: "Mark notification for 2026-12-13 seen" }).click();
    // Simulate the browser visibility signal without changing production code.
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await text(page, "Notification access is paused while this page is hidden or offline. Refresh when you return.");
    assert.equal((await audit(page)).abortedSeen[0], true);
    assert.equal(await page.getByRole("article").count(), 0);
    await page.evaluate(() => {
      delete document.visibilityState;
      document.dispatchEvent(new Event("visibilitychange"));
      window.__resolveAck();
    });
    await page.clock.runFor(60_000);
    assert.equal((await audit(page)).listCalls, 1);
    assert.equal((await audit(page)).seenCalls, 1);
    await page.getByRole("button", { name: "Refresh notifications" }).click();
    await text(page, "Report for 2026-12-13");
    assert.equal((await audit(page)).listCalls, 2);
    assert.equal((await audit(page)).seenCalls, 1);
    return { visibilitySignal: "simulated Document visibilitychange; production component unchanged" };
  });
  await scenario("desktop-open-direct-report", desktop, "/", async page => {
    await text(page, "Report for 2026-12-13");
    assert.equal((await audit(page)).seenCalls, 0);
    await page.getByRole("link", { name: "Open report for 2026-12-13" }).click();
    await text(page, "$49,995.00");
    assert.deepEqual((await audit(page)).reportCalls, [reportId]);
    assert.equal((await audit(page)).listCalls, 0);
    assert.equal((await audit(page)).seenCalls, 0);
    await page.getByRole("button", { name: "Dealer evidence — CHEVY-01" }).click();
    await text(page, "Synthetic selected Chevrolet dealer");
  });
  await scenario("mobile-direct-report", mobile, `/autospy/chevrolet/morning-reports?report=${reportId}`, async page => {
    await text(page, "$49,995.00");
    assert.deepEqual((await audit(page)).reportCalls, [reportId]);
    assert.equal((await audit(page)).listCalls, 0);
  });
  await scenario("mobile-invalid-direct-report", mobile, "/autospy/chevrolet/morning-reports?report=invalid", async page => {
    await text(page, "This report link is invalid. Return to the morning report list to choose an available report.");
    assert.deepEqual((await audit(page)).reportCalls, []);
    assert.equal((await audit(page)).listCalls, 0);
  });
  await scenario("mobile-denied-direct-report", mobile, `/autospy/chevrolet/morning-reports?report=${reportId}&scenario=report-denied`, async page => {
    await text(page, "This report is unavailable. Access or source evidence may have changed. Return to the list to see its current status.");
    assert.deepEqual((await audit(page)).reportCalls, [reportId]);
    assert.equal((await audit(page)).listCalls, 0);
  });
} catch (error) {
  failure = error instanceof Error ? error.stack : String(error);
  console.error(failure);
  process.exitCode = 1;
} finally {
  const hashesAfter = await hashSource();
  const sourcesUnchanged = JSON.stringify(hashesAfter) === JSON.stringify(hashesBefore);
  if (!sourcesUnchanged) { failure = failure ?? "Production/harness source changed during browser verification"; process.exitCode = 1; }
  await writeFile(join(evidence, "results.json"), JSON.stringify({ harness: "isolated synthetic props with actual source imports", timestamp: new Date().toISOString(), gitCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim(), browserVersion: browser?.version() ?? null, allPassed: failure === null, failure, sourcesUnchanged, hashesBefore, hashesAfter, generatedCssSha256: hash(generatedCss), results }, null, 2));
  console.log(JSON.stringify({ passed: results.filter(result => result.pass).length, evidence: join(evidence, "results.json"), sourcesUnchanged }));
  await browser?.close();
  await server.close();
  await rm(generated, { recursive: true, force: true });
}
