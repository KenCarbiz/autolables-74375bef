// TEST ONLY. Seeds synthetic records through the real routes, then captures each screen in Chromium.
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import { call, log, run, serve, stop } from "./bridge.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const OUT = process.env.HARNESS_OUT, DIST = process.env.HARNESS_DIST;
const SUPER = "66000000-0000-4000-8000-000000000001", REVIEWER = "66000000-0000-4000-8000-000000000002";
const sha = (s) => createHash("sha256").update(s).digest("hex");

const COLUMNS = ["tenant", "store", "stay", "instance", "version", "rendition", "grant", "approval", "photograph"];
const world = async (condition, beside = null) => Object.fromEntries((await run(`SELECT * FROM nd_test.world('${condition}',NULL,54,${beside ? `'${beside}'` : "NULL"})`)).split("|").slice(0, 9).map((v, i) => [COLUMNS[i], v]));
const a = await world("used"), b = await world("used", a.tenant), c = await world("new");
const name = (store, n) => run(`UPDATE public.dealer_stores SET display_name='${n}' WHERE id='${store}'`);
await name(a.store, "Sample INFINITI North"); await name(b.store, "Sample INFINITI South"); await name(c.store, "Example INFINITI Shoreline");
await run(`UPDATE public.dealer_groups SET name='Sample Motor Group' WHERE tenant_id='${a.tenant}'`);
await run(`UPDATE public.dealer_groups SET name='Example Auto Group' WHERE tenant_id='${c.tenant}'`);
// The generation seed's own rooftop keeps a plain synthetic name.
await run(`UPDATE public.dealer_stores SET display_name='Test Rooftop (generation seed)' WHERE display_name='Synthetic store'`);
await run(`UPDATE public.dealer_groups SET name='Test Group (generation seed)' WHERE name='Synthetic group'`);

const owner = randomUUID(), manager = randomUUID(), groupAdmin = randomUUID(), clerk = randomUUID();
await run(`INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES('${a.tenant}','${owner}','owner',now()),('${a.tenant}','${manager}','manager',now()),('${a.tenant}','${groupAdmin}','general_manager',now()),('${a.tenant}','${clerk}','sales',now())`);
const assign = (userId, scope, storeId, reason) => call(SUPER, "command-center/scope-assign", { tenantId: a.tenant, userId, scope, storeId, reason });
await assign(manager, "store", a.store, "Manages the North rooftop");
const southId = await assign(manager, "store", b.store, "Covering the South rooftop");
await assign(groupAdmin, "group", null, "Group general manager");
const old = await assign(clerk, "store", a.store, "Temporary cover");
await call(SUPER, "command-center/scope-revoke", { assignmentId: old, reason: "Cover ended" });

const doc = { newMode: null, usedMode: null, cpoMode: null, seasonMode: null, newEligible: null, usedEligible: null, cpoEligible: null };
await call(groupAdmin, `settings/groups/${a.tenant}`, { expectedRevision: "0", document: { ...doc, seasonMode: "automatic", usedMode: "actual-enhanced", usedEligible: true }, reason: "Group standard" });
const north = await call(manager, `settings/stores/${a.store}`);
await call(manager, `settings/stores/${a.store}`, { expectedRevision: north.revision, document: { ...doc, newMode: "factory", seasonMode: "year-round" }, reason: "North keeps one neutral scene and inherits the rest" });
// The platform closes certified pre-owned artwork, so the dealership screens have a closed control to show.
const state = await call(SUPER, "command-center/artwork-controls");
await call(SUPER, "command-center/platform-policy", { expectedRevision: state.policy.revision, policy: { channels: state.policy.channels, conditions: { new: true, used: true, cpo: false }, defaults: state.policy.defaults }, reason: "Certified pre-owned program not started" });

await call(SUPER, "command-center/delivery-revoke", { approvalId: c.approval, reason: "Re-review requested" });
const stays = (await call(SUPER, "command-center/photographs")).stays;
const intake = (stay, label) => call(SUPER, "command-center/photograph-intake", { stayId: stay, sha256: sha(label), mimeType: "image/jpeg", byteCount: 4215330, width: 4032, height: 3024, sourceRef: "Dealer upload ticket 1042", rightsEvidenceRef: "Dealer photo licence 2027-01" });
await intake(c.stay, "harness pending photograph");
const gone = await intake(b.stay, "harness revoked photograph");
await call(SUPER, "command-center/photograph-revoke", { photographId: gone, reason: "Wrong vehicle in the frame" });
if (!stays.length) throw new Error("no open stay");

// A second camera profile: geometry set and evidence recorded by the Super Admin, waiting for another verifier.
// A certified design target for that profile, written as the database owner the way 05_fixture.sql writes the MarketPASS one.
await run(`INSERT INTO public.mp_camera_design_targets(camera_profile,revision,contract_repository,contract_commit,contract_sha256,scene_contract_sha256,orientation,
 yaw_deg_from_head_on,camera_height_m,lens_equivalent_mm,roll_deg,wheel_steering_deg,reason,authored_by,status,certified_by,certified_at,certification_evidence_sha256)
 SELECT 'ri-signature-straight',revision,contract_repository,contract_commit,contract_sha256,scene_contract_sha256,orientation,
 yaw_deg_from_head_on,camera_height_m,lens_equivalent_mm,roll_deg,wheel_steering_deg,'synthetic retail target',authored_by,status,certified_by,certified_at,certification_evidence_sha256
 FROM public.mp_camera_design_targets WHERE camera_profile='mp-locked-straight'`);
await call(SUPER, "command-center/camera-geometry", { profile: "ri-signature-straight", expectedRevision: "1", geometry: { vehicleYawDeg: 38, cameraHeightM: 0.65, lensMm: 70, steeringDeg: 0, specRef: "Retail measurement sheet 7" }, reason: "Measured retail geometry" });
const cameras = (await call(SUPER, "command-center/calibration")).cameras;
const ri = cameras.find((x) => x.profile === "ri-signature-straight");
await call(SUPER, "command-center/camera-evidence", { profile: ri.profile, expectedRevision: ri.revision, geometryFingerprint: ri.geometryFingerprint, evidenceRef: "Retail measurement sheet 7", evidenceSha256: sha("sheet 7"), reason: "Recorded from the measurement sheet" });

await mkdir(OUT, { recursive: true });
const { server, local } = await serve(DIST);
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome" });
const problems = [];
const open = async (screen, as, width) => {
  const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: "light" });
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`${screen} ${width}: ${e.message}`));
  await page.goto(`${local}/?screen=${screen}&as=${as}`);
  return page;
};
const shot = async (page, file, locator) => {
  await page.waitForTimeout(500);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 0) problems.push(`${file}: page scrolls sideways by ${overflow}px`);
  await (locator ?? page).screenshot({ path: `${OUT}/${file}.png`, ...(locator ? {} : { fullPage: true }) });
  // A phone page is very tall, so its first screens are also kept at a readable size.
  if (!locator && file.endsWith("-390")) await page.screenshot({ path: `${OUT}/${file}-top.png`, fullPage: true, clip: { x: 0, y: 0, width: 390, height: 1700 } });
};
const tab = async (page, label, ready) => { await page.getByRole("tab", { name: label }).click(); await page.getByText(ready).first().waitFor(); };

const CONSOLE = [
  ["01-artwork-controls", "Artwork controls", "Allowed MarketPASS layouts"],
  ["02-dealership-access", "Dealership access", "Assign access"],
  ["03-delivery-approvals", "Delivery approvals", "Composition approvals"],
  ["04-calibration", "Calibration", "Digest provenance"],
  ["05-vin-photographs", "VIN photographs", "Record a VIN photograph"],
  ["06-history-and-costs", "History and costs", "Approval history"],
];
for (const [file, label, ready] of CONSOLE) {
  for (const width of file === "04-calibration" || file === "06-history-and-costs" ? [1440, 390] : [1440]) {
    const page = await open("console", SUPER, width);
    await tab(page, label, ready);
    if (file === "06-history-and-costs") await page.getByText("Generation cost per rooftop").waitFor();
    await shot(page, `${file}-${width}`);
    if (file === "06-history-and-costs" && width === 1440) await shot(page, "11-cost-not-recorded-1440", page.locator("section[aria-labelledby='mp-generation-history']"));
    await page.context().close();
  }
}

// Dealership: the manager's own list, a rooftop with inheritance and a closed control, and the group.
let page = await open("settings", manager, 1440);
await page.getByText("North: rooftop overrides").waitFor();
await shot(page, "07-my-scope-and-rooftop-1440");
await shot(page, "12-platform-closed-control-1440", page.locator("section", { has: page.getByRole("heading", { name: "Vehicle artwork eligibility" }) }));
await page.context().close();
page = await open("settings", manager, 390);
await page.getByText("North: rooftop overrides").waitFor();
await shot(page, "07-my-scope-and-rooftop-390");
await page.context().close();
page = await open("settings", groupAdmin, 1440);
await page.getByRole("button", { name: /Dealer group settings/ }).click();
await page.getByText("Sample Motor Group: group settings").waitFor();
await shot(page, "08-group-settings-1440");
await page.context().close();

// A refused write: the manager has the sister store open when the Super Admin takes it away, then saves.
page = await open("settings", manager, 1440);
await page.getByRole("button", { name: /Sample INFINITI South/ }).click();
await page.getByText("South: rooftop overrides").waitFor();
await page.getByLabel("Set season").selectOption("automatic");
await call(SUPER, "command-center/scope-revoke", { assignmentId: southId, reason: "South has its own manager now" });
await page.getByRole("button", { name: "Save changes" }).click();
await page.getByRole("dialog").getByLabel(/Reason/).fill("Follow the season at South");
await page.getByRole("dialog").getByRole("button", { name: "Save settings" }).click();
await page.getByRole("alert").getByText("The server refused this account").waitFor();
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: `${OUT}/10-refused-sister-store-write-1440.png` });
await page.getByRole("button", { name: "Reload current state" }).click();
await page.getByText("North: rooftop overrides").waitFor();
await shot(page, "10b-after-reload-sister-store-gone-1440");
await page.context().close();

for (const width of [1440]) {
  page = await open("review", REVIEWER, width);
  await page.getByText("VIN photographs to decide").waitFor();
  await shot(page, `09-reviewer-queue-${width}`);
  await page.context().close();
}
page = await open("review", SUPER, 1440);
await page.getByText("Review queue: Access refused").waitFor();
await shot(page, "13-reviewer-queue-refuses-super-admin-1440");
await page.context().close();

// Every screen at phone and tablet widths: no sideways scroll, and no button smaller than 40px.
const sideways = async (page, what) => {
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    small: [...document.querySelectorAll("[data-mp-admin] button")].filter((b) => { const x = b.getBoundingClientRect(); return x.width && (x.height < 40 || x.width < 40); }).map((b) => b.textContent || b.getAttribute("aria-label")),
  }));
  if (r.overflow > 0) problems.push(`${what}: page scrolls sideways by ${r.overflow}px`);
  if (r.small.length) problems.push(`${what}: small targets ${[...new Set(r.small)].slice(0, 5).join(", ")}`);
};
let checked = 0;
for (const width of [390, 820]) {
  for (const [file, label, ready] of CONSOLE) {
    const p = await open("console", SUPER, width); await tab(p, label, ready); await sideways(p, `${file} ${width}`); await p.context().close(); checked++;
  }
  for (const [screen, as, ready] of [["settings", groupAdmin, "What you can manage"], ["review", REVIEWER, "VIN photographs to decide"]]) {
    const p = await open(screen, as, width); await p.getByText(ready).waitFor(); await p.waitForTimeout(500); await sideways(p, `${screen} ${width}`); await p.context().close(); checked++;
  }
}
console.log(`${checked} screen and width combinations checked at 390 and 820`);

await browser.close(); server.close(); stop();
console.log(log.filter((l) => l.startsWith("POST") || !l.endsWith("200")).join("\n"));
console.log(problems.length ? `PROBLEMS\n${problems.join("\n")}` : "no page errors and no sideways scroll");
