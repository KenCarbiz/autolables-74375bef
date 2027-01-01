// node services/marketpass-media-storage/test-native-delivery-authority.mjs
// The producer authority over synthetic database rows. Every plant starts from a world
// that derives pins; every guard is then removed from a copy of the module to show its
// plant stops being refused as expected. No database, network, credentials or real VIN.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ARTWORK_CONTRACT, validateCrossPlatformArtwork } from "./cross-platform-artwork.mjs";
import { EXISTING_READS, PENDING_READS, createNativeDeliveryAuthority } from "./native-delivery-authority.mjs";
import { REGISTERED_LAYOUTS, SIGNED_REFUSALS, canonicalJson, compositionCode, crossPlatformExpected, loadLayoutRegistry, pinsDigest, revision, timestamp, token, validPins, validProducerOrigin } from "./native-delivery-contract.mjs";
import { PLANTS } from "./native-delivery-plants.mjs";
import { NOW, ORIGIN, createWorld, id, mutant } from "./native-delivery-test-fixtures.mjs";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("✗", m); } };
const throws = (f) => { try { f(); return false; } catch { return true; } };
const root = fileURLToPath(new URL("../../", import.meta.url));
const derive = (w, t = w.target()) => createNativeDeliveryAuthority(w.config, w.ports).derive(t);

// Baselines: all four compositions, and used and CPO with their own photography.
for (const lighting of ["daylight", "dusk"]) for (const position of ["center", "right"]) {
  const d = await derive(createWorld({ lighting, position }));
  ok(d.ok && d.pins.composition.lighting === lighting && d.pins.composition.position === position && validPins(d.pins) && d.pinsDigest === pinsDigest(d.pins), `${lighting}/${position} derives pins`);
  ok(d.publicationAuthorized === false && d.paidDispatch === false, `${lighting}/${position} authorizes no publication or dispatch`);
}
for (const condition of ["used", "cpo"]) {
  // As the database returns them: no OEM decode and no codes for a used vehicle.
  const w = createWorld({ condition }); Object.assign(w.rows.vehicle, { decode_verified: false, paint_code: null, roof_code: null, wheel_code: null });
  const d = await derive(w);
  ok(d.ok && d.pins.identity.sourceKind === "actual-enhanced" && d.pins.identity.appearanceSha === null, `${condition} derives its own photography`);
}
{
  const w = createWorld(), d = await derive(w);
  ok(validateCrossPlatformArtwork(d.reference, crossPlatformExpected(d.pins, new Date(d.expiresMs).toISOString()), NOW).ok, "shared validator accepts the derived pins");
  ok(d.pins.composition.registryRevision === d.pins.revisions.head, "registry revision is bound to revisions.head");
  ok(new Set(w.calls).size === EXISTING_READS.length + PENDING_READS.length && [...EXISTING_READS, ...PENDING_READS].every((n) => w.calls.includes(n)), "every declared read is made, and no other");
  w.rows.layout.rooftop_layout = null;
  ok((await derive(w)).pinsDigest === d.pinsDigest, "with no rooftop layout recorded, a layout Super Admin allows derives");
  w.now += 1000;
  ok((await derive(w)).pinsDigest === d.pinsDigest, "pins digest does not move with the clock");
}

// Every plant is refused, with its reason and its honest fallback.
for (const x of PLANTS) {
  const w = createWorld(x.world); x.mutate(w);
  const d = await derive(w);
  ok(d.ok === false && d.reason === x.reason && d.fallback === x.fallback, `[${x.finding}] ${x.name} -> ${x.reason}/${x.fallback} (got ${d.reason}/${d.fallback})`);
  ok(!("pins" in d), `[${x.finding}] ${x.name} returns no pins`);
}

// The request itself: registered layouts, native profile, own channel, own origin.
const scope = (over) => (w) => w.target({ scope: { ...w.target().scope, ...over } });
for (const [name, make] of [
  ["unregistered layout", (w) => w.target({ composition: { layout: "L1", lighting: "daylight", position: "center" } })],
  ["unregistered lighting", (w) => w.target({ composition: { layout: "01-overview", lighting: "noon", position: "center" } })],
  ["unregistered position", (w) => w.target({ composition: { layout: "01-overview", lighting: "daylight", position: "left" } })],
  ["missing composition", (w) => w.target({ composition: null })],
  ["Customer Room channel", (w) => w.target({ channel: "customer-room" })], ["Inventory channel", (w) => w.target({ channel: "website-vdp" })],
  ["Customer Room profile", (w) => w.target({ profile: "cr-desktop" })], ["another MarketPASS profile", (w) => w.target({ profile: "ultrawide-3440x1440" })],
  ["another environment", (w) => w.target({ environment: "elsewhere" })], ["another producer origin", (w) => w.target({ producerOrigin: "https://other.autolabels.example" })],
  ["malformed VIN", scope({ vin: "SHORT" })], ["malformed tenant", scope({ tenantId: "1" })],
  ["evidence passed by the caller", (w) => ({ ...w.target(), evidence: { inStock: true } })],
  ["deliver without held pins", (w) => w.target({ operation: "deliver" })], ["authorize carrying pins", (w) => w.target({ pinsDigest: "0".repeat(64) })],
]) { const w = createWorld(), d = await derive(w, make(w)); ok(d.ok === false && d.reason === "request" && w.calls.length === 0, `request: ${name} refused before any read`); }
{
  const w = createWorld(), d = await derive(w);
  ok((await derive(w, w.deliverTarget(d.pins, d.pinsDigest))).ok, "deliver with the held pins derives");
  ok((await derive(w, w.deliverTarget(d.pins, d.pinsDigest, { registryRevision: "6" }))).reason === "pins-stale", "deliver for an older registry head is stale");
  ok((await derive(w, w.deliverTarget(d.pins, "0".repeat(64)))).reason === "pins-stale", "deliver for other pins is stale");
}

// Construction: no bare predicate for history, one origin rule, no missing port.
for (const [name, edit] of [
  ["bare historical predicate", (w) => { w.config.historicalGate = { ok: true, isHistorical: () => false }; }],
  ["historical gate for another manifest", (w) => { w.config.historicalPin = { ...w.config.historicalPin, manifest_sha256: "0".repeat(64) }; }],
  ["synthetic gate against the committed pin", (w) => { delete w.config.historicalPin; }],
  ["origin with a path", (w) => { w.config.producerOrigin = `${ORIGIN}/x`; }], ["no brand", (w) => { w.config.brand = ""; }], ["no environment", (w) => { delete w.config.environment; }],
  ["no trust port", (w) => { delete w.ports.readTrust; }], ["no rpc port", (w) => { delete w.ports.rpc; }],
]) { const w = createWorld(); edit(w); ok(throws(() => createNativeDeliveryAuthority(w.config, w.ports)), `construction refuses ${name}`); }
for (const [v, good] of [[ORIGIN, true], ["https://a.b.example", true], ["http://a.example", false], ["https://a.example:8443", false], ["https://u@a.example", false], ["https://a.example/", false], ["https://localhost", false], ["https://10.0.0.1", false], ["https://-a.example", false], ["https://..", false], ["https://A.example", false], [null, false]]) ok(validProducerOrigin(v) === good, `origin ${v} -> ${good}`);

// A port that never answers is unavailable evidence, not a clean answer.
{ const w = createWorld(); w.config.deadlineMs = 20; const rpc = w.ports.rpc; w.ports.rpc = (n, a) => (n === "mp_native_delivery_registry" ? new Promise(() => {}) : rpc(n, a)); ok((await derive(w)).reason === "evidence-unavailable", "stalled read is refused at the deadline"); }

// Layout registry: exact identifiers, and agreement with both repositories.
const registry = JSON.parse(readFileSync(new URL("./marketpass-layout-registry-v1.json", import.meta.url), "utf8"));
ok(REGISTERED_LAYOUTS.length === 8 && loadLayoutRegistry(registry).layouts.length === 8, "eight registered layouts");
const altered = (edit) => { const r = structuredClone(registry); edit(r); return throws(() => loadLayoutRegistry(r)); };
ok(altered((r) => { r.layouts = Array.from({ length: 8 }, (_, n) => ({ id: `L${n + 1}` })); }), "eight other unique tokens are not the registry");
ok(altered((r) => { r.layouts.pop(); }), "seven layouts refused"); ok(altered((r) => { r.layouts[7].id = "09-new"; }), "one substituted layout refused"); ok(altered((r) => { r.compositions[0].lighting = "daylight"; }), "altered composition table refused");
const here5 = [...readFileSync(join(root, "supabase/functions/public-listing-view/marketpassPilot.ts"), "utf8").matchAll(/\{ id: "(\d\d-[a-z]+)", label: "([^"]+)" \}/g)].map((m) => [m[1], m[2]]);
ok(here5.length === 5 && here5.every(([i, label], n) => registry.layouts[n].id === i && registry.layouts[n].label === label), "the five layouts AutoLabels itself renders are the registry's first five");
const contract = JSON.parse(readFileSync(join(root, "scripts/marketpass-media/composition-contract-v1.json"), "utf8")).compositions.filter((c) => c.family === "cinematic");
ok(contract.length === 4 && contract.every((c) => compositionCode({ lighting: c.scene === "cinematic" ? "dusk" : c.scene, position: c.anchor === "centered" ? "center" : c.anchor }) === c.code), "composition codes agree with the composition contract");
if (process.env.MARKETPASS_AUTOFILM_ROOT && existsSync(process.env.MARKETPASS_AUTOFILM_ROOT)) {
  const git = (...a) => execFileSync("git", ["-C", process.env.MARKETPASS_AUTOFILM_ROOT, ...a], { encoding: "utf8" }), at = `${registry.source.commit}:${registry.source.path}`;
  ok(git("rev-parse", at).trim() === registry.source.git_blob, "pinned AutoFilm layout file blob");
  const ids = [...git("show", at).split("MP_LAYOUTS")[1 + 1].matchAll(/\{ id: '([^']+)', label: '([^']+)' \}/g)].map((m) => `${m[1]}/${m[2]}`);
  ok(ids.join() === registry.layouts.map((l) => `${l.id}/${l.label}`).join(), "registry equals AutoFilm's MP_LAYOUTS");
} else console.log("note: MARKETPASS_AUTOFILM_ROOT not set; the registry was not compared with an AutoFilm checkout");

// Revision and timestamp rules agree with the shared validator over one corpus.
{
  const d = await derive(createWorld()), raw = { ...d.reference, contract: ARTWORK_CONTRACT }, until = new Date(d.expiresMs).toISOString();
  const shared = (k, v) => { const revisions = { ...raw.revisions, [k]: v }; return validateCrossPlatformArtwork({ ...raw, revisions }, { ...crossPlatformExpected(d.pins, until), revisions }, NOW).ok; };
  const corpus = ["0", "1", "7", "07", "-1", "1.0", "9223372036854775807", "9223372036854775808", "r7", "a b", "a:b.c-d_e", "-a", "", " 1", "1\n", 7, null, undefined, "x".repeat(128), "x".repeat(129)];
  for (const v of corpus) {
    ok(shared("platform", v) === revision(v), `platform revision ${JSON.stringify(v)} agrees`);
    ok(shared("head", v) === (revision(v) && v !== "0"), `head revision ${JSON.stringify(v)} agrees`);
    ok(shared("source", v) === token(v), `source revision ${JSON.stringify(v)} agrees`);
    for (const [k, rule] of [["platform", revision(v)], ["head", revision(v) && v !== "0"], ["snapshot", revision(v) && v !== "0"], ["source", token(v)]]) {
      const pins = structuredClone(d.pins); pins.revisions[k] = v; if (k === "head") pins.composition.registryRevision = v;
      ok(validPins(pins) === rule, `pins ${k} ${JSON.stringify(v)} agrees`);
    }
  }
  const time = (v) => validateCrossPlatformArtwork({ ...raw, expiresAt: until }, crossPlatformExpected(d.pins, v), NOW).ok;
  for (const v of ["2027-01-04T15:01:00.000Z", "2027-02-30T12:00:00.000Z", "2027-13-01T12:00:00.000Z", "2027-01-04T25:00:00.000Z", "2027-01-04T15:01:00Z", "2027-01-04T24:00:00.000Z", "nonsense", "", null, undefined, 5]) {
    let mine; ok(!throws(() => { mine = timestamp(v); }), `timestamp ${v} does not throw`);
    ok(time(v) === mine > NOW, `timestamp ${v} agrees`);
  }
}
ok(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] }) === '{"a":[2,{"c":2,"d":1}],"b":1}', "canonical json orders keys");

// The declared reads against the SQL in this repository.
const sql = ["supabase/migrations", "supabase/proposed"].flatMap((d) => readdirSync(join(root, d)).filter((f) => f.endsWith(".sql")).map((f) => readFileSync(join(root, d, f), "utf8"))).join("\n");
for (const n of EXISTING_READS) ok(new RegExp(`FUNCTION public\\.${n}\\(`).test(sql), `${n} is defined in this repository`);
for (const n of PENDING_READS) ok(!sql.includes(n), `${n} is still pending; move it to EXISTING_READS and update the document`);

// Remove each guard in turn: its plant must stop being refused as expected.
const A = "native-delivery-authority.mjs", C = "native-delivery-contract.mjs", GUARDS = [
  ["requested layout is not the rooftop's layout", [[A, 'need(l.rooftop_layout === null || t.composition.layout === l.rooftop_layout, "composition");', ""]]],
  ["requested lighting is not the selected composition", [[A, 'need(c?.composition === code, "composition");', ""]]],
  ["artwork registered under another composition", [[A, "g.composition_code === code && ", ""]]],
  ["artwork not approved for the requested layout", [[A, " && g.approved_layouts.includes(t.composition.layout)", ""]]],
  ["registry head differs from revisions.head", [[A, "g.head_revision === e.revisions.head && ", ""], [C, " || c.registryRevision !== p.revisions.head", ""]]],
  ["artwork revision differs from revisions.head", [[A, "g.artwork_revision === e.revisions.head && ", ""]]],
  ["superseded head", [[A, " && g.superseded_by === null", ""]]],
  ["registry background digest differs", [[A, " && g.background_sha === i.backgroundSha", ""]]],
  ["vehicle record for another inventory instance", [[A, " && v.instance_id === s.instanceId", ""]]],
  ["grant revision moved", [[A, " && a.grant_revision === t.grantRevision", ""]]],
  ["mapping revision moved", [[A, " && a.mapping_revision === t.mappingRevision", ""]]],
  ["revoked background", [[A, 'need(r.revoked === false, "revoked");', ""]]],
  ["revocation state not stated", [[A, "r.revoked === false", "r.revoked !== true"]]],
  ["ancestor is a calibration render", [[A, "r.calibration === false && ", ""]]],
  ["ancestor calibration flag absent", [[A, "r.calibration === false && ", "r.calibration !== true && "]]],
  ["ancestor is on the 2560x1440 calibration canvas but flagged false", [[A, " && !(r.width === CALIBRATION_CANVAS.width && r.height === CALIBRATION_CANVAS.height)", ""]]],
  ["historical ancestor", [[A, 'need(!wanted.some((d) => gate.isHistorical(d)), "historical");', ""]]],
  ["digest evidence missing for an ancestor", [[A, 'need(rows.length === wanted.length && by.size === wanted.length && wanted.every((d) => by.has(d)), "lineage");', ""]]],
  ["digest evidence repeated", [[A, "rows.length === wanted.length && ", ""]]],
  ["digest evidence stale", [[A, 'need(at >= n - MAX_AGE_MS && at <= n + MAX_SKEW_MS, "evidence-stale");', ""]]],
  ["digest evidence from the future", [[A, " && at <= n + MAX_SKEW_MS", ""]]],
  ["parentless ancestor without an attestation", [[A, 'need(lineageReachesHistorical(gate, roots, walk.parentsOf, { rootAttested: walk.rootAttested }).clean, "lineage");', ""]]],
  ["composite not descended from its background", [[A, " && made.has(backgroundSha)", ""]]],
  ["composite not descended from its vehicle source", [[A, "made.has(sourceSha) && ", ""]]],
  ["background approval withdrawn", [[A, ' && g.background_status === "approved"', ""]]],
  ["object approval withdrawn", [[A, 'g.object_status === "approved" && ', ""]]],
  ["stored object not verified", [[A, " && g.storage_verified === true", ""]]],
  ["database approvals not current", [[A, 'need(await read("mp_rendition_approvals_current", { p_tenant: s.tenantId, p_rendition: i.artworkId, p_policy: e.revisions.policy }), "approval");', ""]]],
  ["registry record stale", [[A, "fresh(g);", ""]]],
  ["vehicle sold", [[A, 'need(a.custody_verified === true && a.in_stock === true && uuid(a.stay_id), "custody");', ""]]],
  ["only Customer Room and Inventory channels granted", [[A, " && prefs.channels.includes(t.channel)", ""]]],
  ["rooftop preference older than the platform control", [[A, " && prefs.fenceCurrent === true", ""]]],
  ["rooftop layout outside Super Admin's set", [[A, 'need(l.platform_layouts.includes(l.rooftop_layout === null ? t.composition.layout : l.rooftop_layout), "permission");', ""]]],
  ["no rooftop layout recorded and the requested one outside Super Admin's set", [[A, 'need(l.platform_layouts.includes(l.rooftop_layout === null ? t.composition.layout : l.rooftop_layout), "permission");', ""]]],
  ["new vehicle without a verified OEM decode", [[A, ' && (v.condition !== "new" || v.decode_verified === true)', ""]]],
  ["factory artwork not permitted by policy", [[A, 'need((v.condition === "new" ? ["factory"] : ["actual-enhanced", "intelligent"]).includes(mode), "permission");', ""]]],
  ["control revision moved after the reference", [[A, " && e.revisions.rooftop === prefs.rooftopRevision", ""]]],
  ["VIN photo belongs to another VIN", [[A, " && v.photo_vin === s.vin", ""]]],
  ["VIN photo revoked", [[A, "await digestEvidence(s.tenantId, [v.photo_sha]); ", ""]]],
  ["approved binding is another rendition", [[A, " && c.renditionId === i.artworkId", ""]]],
  ["fenced lookup disagrees with the primary record", [[A, 'need(same.ok, same.reason === "expiry" ? "expiry" : "reference");', ""]]],
  ["non-numeric head revision", [[A, 'need(validRevisions(e.revisions), "revisions");', ""]]],
  ["zero snapshot revision", [[C, ' && r.snapshot !== "0"', ""]]],
  ["impossible calendar date", [[C, "Number.isFinite(ms) && ", ""]]],
  ["calibration flag absent", [[A, "need(g.calibration === false", "need(g.calibration !== true"]]],
  ["calibration flag ambiguous", [[A, "need(g.calibration === false", "need(g.calibration !== true"]]],
  ["unregistered layout in the platform set", [[A, " && l.platform_layouts.every((x) => REGISTERED_LAYOUTS.includes(x))", ""]]],
  ["calibration canvas 2560x1440", [[C, " && r.width === NATIVE_DESKTOP.width && r.height === NATIVE_DESKTOP.height", ""]]],
  ["trim differs from the artwork", [[A, "MATCH_KEYS.every((k) => m[k] === v[k]) && ", ""]]],
  ["another brand", [[A, "v.make === brand && ", ""]]],
  ["used vehicle with factory artwork", [[A, 'need(v.condition === "new" ? i.sourceKind === "factory" : i.sourceKind === "actual-enhanced", ', "need(true, "]]],
  ["used photograph of another VIN", [[A, 'else need(g.photo_vin === s.vin, "vin-photo-mismatch");', ""]]],
];
let accepted = 0;
for (const [name, edits] of GUARDS) {
  const x = PLANTS.find((q) => q.name === name); if (!x) { ok(false, `guard names an unknown plant: ${name}`); continue; }
  const m = await mutant(edits), w = createWorld(x.world); x.mutate(w);
  const d = await m.authority.createNativeDeliveryAuthority(w.config, w.ports).derive(w.target());
  ok(d.ok || d.reason !== x.reason || d.fallback !== x.fallback, `removing the guard turns "${name}" red`);
  if (d.ok) accepted++;
  m.dispose();
}
ok(SIGNED_REFUSALS.every((r) => ["pins-stale", "media-grant"].includes(r) || PLANTS.some((x) => x.reason === r)), "every signed refusal has a plant");

console.log(`native-delivery-authority: ${pass} passed, ${fail} failed (${PLANTS.length} plants, ${GUARDS.length} guard removals, ${accepted} of them then delivered)`);
process.exit(fail ? 1 : 0);
