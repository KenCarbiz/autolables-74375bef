import assert from "node:assert/strict";
import {buildBackgroundManifest, loadSources, FAMILIES, OEMS} from "./background-generation-manifest.mjs";

const src = loadSources();
let n = 0;
const t = (name, fn) => { fn(); n++; };
const appr = (over = {}) => ({expansion: "placement", oem: "infiniti", family: "marketpass-angled-dusk", value: "right", approved_by: "ken", evidence_sha256: "a".repeat(64), approved_on: "2026-12-15", ...over});

t("the base stays at 24 background version slots and 88 native entries", () => {
  const m = buildBackgroundManifest(src);
  assert.equal(m.backgroundVersionSlots, 24); assert.equal(m.baseEntries, 88); assert.equal(m.base.length, 88);
});
t("every OEM has all six families", () => {
  const m = buildBackgroundManifest(src);
  for (const oem of OEMS) for (const f of FAMILIES) assert.ok(m.base.some((r) => r.oem === oem && r.family === f.id), `${oem} ${f.id}`);
});
t("nothing is authorized and every entry is held", () => {
  const m = buildBackgroundManifest(src);
  assert.equal(m.generationAuthorized, false); assert.equal(m.paidDispatch, false); assert.equal(m.historicalArtworkEligible, false);
  assert.ok([...m.base, ...m.expansions].every((r) => r.generationAuthorized === false));
  assert.ok(m.base.every((r) => r.status.startsWith("held:")));
  assert.ok(m.expansions.every((r) => r.status.startsWith("held:")));
});
t("masters forbid dealer names and historical artwork", () => {
  const m = buildBackgroundManifest(src);
  assert.ok(m.base.every((r) => r.constraints.includes("no-dealer-name-or-signage") && r.constraints.includes("no-historical-artwork")));
  assert.throws(() => buildBackgroundManifest(src, [appr({dealer_name: "Harte"})]), /dealer-specific field/);
});
t("Hyundai uses signature facades and the others classic", () => {
  const inv = buildBackgroundManifest(src).base.filter((r) => r.destination === "inventory");
  assert.ok(inv.filter((r) => r.oem === "hyundai").every((r) => r.deviceProfile.startsWith("inventory-oem-signature")));
  assert.ok(inv.filter((r) => r.oem !== "hyundai").every((r) => r.deviceProfile.startsWith("inventory-oem-classic")));
});
t("placements expand to one composition each and stay held without approval", () => {
  const p = buildBackgroundManifest(src).expansions.filter((x) => x.expansion === "placement");
  assert.equal(p.length, 112);
  assert.ok(p.every((x) => x.compositions.length === 1));
  assert.ok(!p.some((x) => x.destination === "customer-room"));
});
t("an exact approval moves only that expansion to planning", () => {
  const m = buildBackgroundManifest(src, [appr()]);
  const ok = m.expansions.filter((x) => x.status === "approved-for-planning");
  assert.equal(ok.length, 5);
  assert.ok(ok.every((x) => x.oem === "infiniti" && x.family === "marketpass-angled-dusk" && x.placement === "right" && x.generationAuthorized === false));
  assert.notEqual(m.manifestSha256, buildBackgroundManifest(src).manifestSha256);
});
t("Customer Room expansions cannot be approved here", () => {
  assert.throws(() => buildBackgroundManifest(src, [appr({family: "customer-room-premium-dusk", expansion: "season", value: "winter"})]), /Customer Room/);
});
t("malformed approvals are refused", () => {
  assert.throws(() => buildBackgroundManifest(src, [appr({evidence_sha256: "x"})]), /invalid/);
  assert.throws(() => buildBackgroundManifest(src, [appr({oem: "toyota"})]), /invalid/);
  assert.throws(() => buildBackgroundManifest(src, [appr({expansion: "dealer"})]), /invalid/);
});
t("excluded device profiles appear only as held expansions", () => {
  const m = buildBackgroundManifest(src);
  assert.ok(!m.base.some((r) => /square|cr-showroom/.test(r.deviceProfile)));
  const d = m.expansions.filter((x) => x.expansion === "device-profile");
  assert.equal(d.length, 16);
  assert.ok(d.every((x) => /square|cr-showroom/.test(x.deviceProfile)));
});
t("seasons are listed per entry and held; base masters are season-free", () => {
  const m = buildBackgroundManifest(src);
  assert.ok(m.base.every((r) => r.season === "master"));
  assert.equal(m.expansions.filter((x) => x.expansion === "season").length, 88 * 4);
});
t("the manifest is deterministic", () => assert.equal(buildBackgroundManifest(src).manifestSha256, buildBackgroundManifest(src).manifestSha256));
console.log(`${n} background generation manifest cases passed (planning only; nothing authorized)`);
