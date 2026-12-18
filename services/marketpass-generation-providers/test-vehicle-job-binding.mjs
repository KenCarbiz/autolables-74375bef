// Vehicle job-queue binding (E2b) with SYNTHETIC configurations and plates:
// the authoritative order guides do not exist yet. Loopback server only; real
// dispatch stays locked. The real SQL validator runs on a scratch database when
// psql is reachable.
import assert from "node:assert/strict";
import http from "node:http";
import {createHash} from "node:crypto";
import {execFileSync, spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {bindVehicleItem, createVehicleComposer, enqueueGate, pythonManifestPromptsVerifier, NATIVE_MANIFEST_REVISION, POSE_CODES, SPEC_KEYS, HARDENED_SPEC_KEYS} from "./vehicle-job-binding.mjs";
import {buildRequest} from "./openai-image-provider.mjs";
import {createOpenAIProviderPort} from "./openai-worker-port.mjs";
import {canonicalDigest, sharpToLosslessWebp} from "./pilot-plate-runner.mjs";
import {createOpenAISendForTest, registerOpenAIPortForTest} from "./test-support/openai-loopback.mjs";
import {syntheticConfigurationSha, syntheticConfigurations, syntheticPlates} from "./test-support/vehicle-binding-fixtures.mjs";

const sharpSpec = process.env.ALX_SHARP_MODULE;
if (!sharpSpec) { console.log("SKIPPED: ALX_SHARP_MODULE is not set; the vehicle binding test needs sharp to build and convert real PNGs."); process.exit(0); }
const sharp = (await import(sharpSpec)).default;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const MANIFEST_PATH = path.join(ROOT, "scripts/marketpass-media/out/pilot-generation-manifest-v1.json");
const PROMPTS_PATH = path.join(ROOT, "scripts/marketpass-media/out/pilot-prompts-v1.json");
const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
const prompts = JSON.parse(readFileSync(PROMPTS_PATH, "utf8"));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const MODEL = manifest.price_estimate.model;
let n = 0;
const t = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error("FAILED " + name); throw e; } };

// The manifest and prompts digests are Python canonical JSON: verify them with
// the Python that made them, the same way the plate runner does.
const PY = "import json,sys; sys.path.insert(0, sys.argv[1]); from generation_batch_plan import canonical_digest as c\n"
  + "m=json.load(open(sys.argv[2])); p=json.load(open(sys.argv[3]))\n"
  + "ok=c({k:v for k,v in m.items() if k!='manifest_sha256'})==m['manifest_sha256'] and c({k:v for k,v in p.items() if k!='prompts_sha256'})==p['prompts_sha256'] and p['manifest_sha256']==m['manifest_sha256']\n"
  + "print(json.dumps({'ok':ok,'reason':None if ok else 'digest mismatch'}))";
const pythonVerify = () => JSON.parse(execFileSync("python3", ["-I", "-c", PY, path.join(ROOT, "scripts/marketpass-media"), MANIFEST_PATH, PROMPTS_PATH], {encoding: "utf8"}));
const verifyOk = () => ({ok: true});
const MIGRATION = readFileSync(path.join(ROOT, "supabase/migrations/20261214110000_marketpass_generation_lifecycle.sql"), "utf8");
const matrixSha = (code, profile) => new RegExp("\\('" + code + "','retail-inventory','inventory','straight-on','" + profile + "','[a-z-]+','[a-z]+','([a-f0-9]{64})'\\)").exec(MIGRATION)?.[1];
const compositions = {"RI-01": matrixSha("RI-01", "inventory-oem-signature-3x2"), "RI-02": matrixSha("RI-02", "inventory-oem-signature-3x2")};

const fx = await syntheticPlates(sharp, manifest);
const configurations = syntheticConfigurations(manifest);
const cfgOf = (vin) => syntheticConfigurationSha(vin);
const compose = (over = {}) => createVehicleComposer({manifest, prompts, approvedPromptsSha256: prompts.prompts_sha256, compositions, configurations, plates: fx.plates, readReference: fx.readReference, verifyInputs: verifyOk, ...over});
const vehicles = manifest.vehicle_images;
const bindAll = () => vehicles.map((v) => bindVehicleItem({manifest, prompts, item: v.id, configurationSha: cfgOf(v.spec.vin)}));
const KEY = "mpg:71000000-0000-4000-8000-0000000000a1";
const lin = (spec) => {
  const v = vehicles.find((x) => x.oem === spec.oem && x.spec.vin === configurations[spec.configurationSha] && x.spec.device_profile === spec.deviceProfile && POSE_CODES[x.spec.pose] === spec.compositionCode);
  return {backgroundSha: fx.plates[v.oem][v.spec.device_profile.endsWith("3x2") ? "3x2" : "4x3"].sha256, compositionSha: compositions[spec.compositionCode],
    configurationSha: spec.configurationSha, vehicleSourceSha: v.spec.evidence_document_sha256};
};
const ctx = (spec, over = {}) => { let lineage; try { lineage = lin(spec); } catch { lineage = undefined; } return {dispatchKey: KEY, model: MODEL, lineage, ...over}; };

// Independent re-implementation of mp_generation_spec_valid's rules.
function sqlRulesAccept(p) {
  if (p === null || typeof p !== "object" || Array.isArray(p)) return false;
  if (JSON.stringify(Object.keys(p).sort()) !== JSON.stringify(["backgroundVersion", "compositionCode", "configurationSha", "destination", "deviceProfile", "height", "manifestRevision", "oem", "width"])) return false;
  if (!["infiniti", "nissan", "hyundai", "volkswagen"].includes(p.oem)) return false;
  if (!["inventory", "marketpass"].includes(p.destination)) return false;
  if (!/^[a-z0-9-]{1,64}$/.test(p.backgroundVersion) || !/^[A-Za-z0-9._-]{1,64}$/.test(p.compositionCode)) return false;
  if (!/^(inventory-oem-(classic|signature)-(3x2|4x3|square)|mp-ref02-(desktop|desktop-hidpi|tablet|mobile|ultrawide))$/.test(p.deviceProfile)) return false;
  if ((p.destination === "inventory") !== p.deviceProfile.startsWith("inventory-")) return false;
  if (!/^[a-f0-9]{64}$/.test(p.configurationSha) || !/^[A-Za-z0-9._-]{1,64}$/.test(p.manifestRevision)) return false;
  return Number.isInteger(p.width) && Number.isInteger(p.height) && /^[1-9][0-9]{0,4}$/.test(String(p.width)) && /^[1-9][0-9]{0,4}$/.test(String(p.height));
}

await t("the manifest and prompts verify with the Python that made them", () => {
  assert.deepEqual(pythonVerify(), {ok: true, reason: null});
  const {prompts_sha256: declared, ...body} = prompts;
  assert.equal(canonicalDigest(body), declared, "the JS canonical digest of the prompts equals the Python one");
  assert.equal(manifest.vehicle_images.length, 8);
});
await t("the registered revision and composition digests equal the lifecycle migration's values", () => {
  assert.match(MIGRATION, new RegExp("\\('inventory-oem-signature-3x2','inventory','inventory-oem-signature',1920,1280,'" + NATIVE_MANIFEST_REVISION + "'"));
  assert.match(MIGRATION, new RegExp("\\('inventory-oem-signature-4x3','inventory','inventory-oem-signature',1920,1440,'" + NATIVE_MANIFEST_REVISION + "'"));
  assert.deepEqual(POSE_CODES, {signature: "RI-01", sport: "RI-02"});
  assert.match(compositions["RI-01"], /^[a-f0-9]{64}$/); assert.match(compositions["RI-02"], /^[a-f0-9]{64}$/);
  for (const code of ["RI-01", "RI-02"]) assert.equal(matrixSha(code, "inventory-oem-signature-4x3"), compositions[code]);
  assert.match(MIGRATION, new RegExp("'RI-01','retail-inventory','inventory','straight-on','inventory-oem-signature-3x2','ri-signature-straight','straight'"));
  assert.match(MIGRATION, new RegExp("'RI-02','retail-inventory','inventory','straight-on','inventory-oem-signature-3x2','ri-sport-turned','turned'"));
});
await t("every vehicle item binds to a job spec that satisfies the queue's validator rules", () => {
  const specs = bindAll();
  assert.equal(specs.length, 8);
  const seen = new Set();
  for (const [i, s] of specs.entries()) {
    const v = vehicles[i];
    assert.deepEqual(Object.keys(s).sort(), [...SPEC_KEYS]);
    assert.equal(sqlRulesAccept(s), true, v.id);
    assert.equal(s.oem, v.oem); assert.equal(s.destination, "inventory"); assert.equal(s.deviceProfile, v.spec.device_profile);
    assert.deepEqual([s.width, s.height], v.spec.canvas); assert.equal(s.backgroundVersion, "straight-on");
    assert.equal(s.compositionCode, v.spec.pose === "signature" ? "RI-01" : "RI-02"); assert.equal(s.configurationSha, cfgOf(v.spec.vin));
    assert.equal(s.manifestRevision, NATIVE_MANIFEST_REVISION);
    seen.add(JSON.stringify(s));
  }
  assert.equal(seen.size, 8, "no two items share a job identity");
  assert.equal(sqlRulesAccept({...specs[0], extra: 1}), false);
  assert.equal(sqlRulesAccept({...specs[0], destination: "marketpass"}), false);
});
await t("the real SQL validator accepts every bound spec and refuses altered ones", () => {
  const env = {...process.env, PGHOST: process.env.PGHOST ?? "/tmp/pg16", PGPORT: process.env.PGPORT ?? "5416", PGUSER: process.env.PGUSER ?? "postgres"};
  const ps = (db, args) => spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", db, ...args], {encoding: "utf8", env});
  const probe = ps("postgres", ["-c", "select 1"]);
  if (probe.error || probe.status !== 0) { console.log("NOTICE: psql unavailable; the real SQL validator part is skipped"); return; }
  const db = "alx_bind_" + process.pid;
  try {
    assert.equal(ps("postgres", ["-c", `CREATE DATABASE "${db}"`]).status, 0);
    for (const f of ["supabase/tests/marketpass_snapshot/00_stub.sql", "supabase/migrations/20261214100000_marketpass_generation_jobs_disabled.sql"]) {
      const r = ps(db, ["-f", path.join(ROOT, f)]);
      assert.equal(r.status, 0, f + ": " + r.stderr);
    }
    const valid = (spec) => ps(db, ["-c", "SELECT public.mp_generation_spec_valid('" + JSON.stringify(spec).replace(/'/g, "''") + "'::jsonb)"]).stdout.trim();
    const specs = bindAll();
    for (const s of specs) assert.equal(valid(s), "t", s.compositionCode + " " + s.deviceProfile);
    for (const bad of [{...specs[0], destination: "marketpass"}, {...specs[0], configurationSha: "abc"}, {...specs[0], extra: 1}, {...specs[0], manifestRevision: "x".repeat(65)}, {...specs[0], deviceProfile: "mp-ref02-desktop"}])
      assert.equal(valid(bad), "f");
    console.log("NOTICE: the real mp_generation_spec_valid accepted all 8 bound specs");
  } finally {
    ps("postgres", ["-c", `DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`]);
  }
});
await t("bindVehicleItem refuses what is not an inventory vehicle image with a registered digest", () => {
  const ok = {manifest, prompts, item: vehicles[0].id, configurationSha: cfgOf(vehicles[0].spec.vin)};
  bindVehicleItem(ok);
  bindVehicleItem({...ok, item: vehicles[0]});
  for (const bad of ["abc", "A".repeat(64), "a".repeat(63), undefined, null, "a".repeat(65)]) assert.throws(() => bindVehicleItem({...ok, configurationSha: bad}), /64-hex/);
  for (const dest of ["marketpass", "customer-room", "Inventory", ""]) assert.throws(() => bindVehicleItem({...ok, destination: dest}), /inventory destination/);
  assert.throws(() => bindVehicleItem({...ok, item: "plate-infiniti-straight-on"}), /plate item/);
  assert.throws(() => bindVehicleItem({...ok, item: "plate-hyundai-angled"}), /plate item/);
  assert.throws(() => bindVehicleItem({...ok, item: "vehicle-nope"}), /not a vehicle image/);
  assert.throws(() => bindVehicleItem({...ok, item: undefined}), /item required/);
  assert.throws(() => bindVehicleItem({...ok, item: {...vehicles[0], oem: "nissan"}}), /differs from the manifest/);
  assert.throws(() => bindVehicleItem({...ok, prompts: {...prompts, manifest_sha256: "0".repeat(64)}}), /another manifest/);
  const hold = (patch) => ({...manifest, vehicle_images: [{...vehicles[0], ...patch}, ...vehicles.slice(1)]});
  assert.throws(() => bindVehicleItem({...ok, manifest: hold({destination: "customer-room"})}), /inventory destination/);
  assert.throws(() => bindVehicleItem({...ok, manifest: hold({destination: "marketpass"})}), /inventory destination/);
  assert.throws(() => bindVehicleItem({...ok, manifest: hold({customer_room: true})}), /Customer Room/);
  assert.throws(() => bindVehicleItem({...ok, manifest: hold({spec: {...vehicles[0].spec, device_profile: "mp-ref02-desktop"}})}), /not an inventory profile/);
  assert.throws(() => bindVehicleItem({...ok, manifest: hold({spec: {...vehicles[0].spec, pose: "cinematic"}})}), /pose/);
});
await t("compose resolves the frozen prompt, the approved plate and the prepared dispatch for every item", async () => {
  const c = compose();
  const price = manifest.price_estimate;
  for (const v of vehicles) {
    const spec = bindVehicleItem({manifest, prompts, item: v.id, configurationSha: cfgOf(v.spec.vin)});
    const out = await c({...spec}, ctx(spec));
    const p = prompts.items.find((i) => i.id === v.id);
    assert.equal(out.prompt, p.prompt); assert.equal(out.quality, p.quality);
    const ratio = v.spec.device_profile.endsWith("3x2") ? "3x2" : "4x3";
    const plate = fx.plates[v.oem][ratio].sha256;
    assert.deepEqual(out.references, [{role: "approved-plate", sha256: plate}]);
    assert.deepEqual(Object.keys(out.referenceBytes), [plate]); assert.equal(sha(out.referenceBytes[plate]), plate);
    const b = out.prepared.body;
    assert.equal(out.prepared.idempotencyKey, KEY); assert.equal(b.compositionSha, compositions[spec.compositionCode]);
    assert.equal(buildRequest(out.prepared, {model: MODEL, quality: out.quality, prompt: out.prompt, references: out.references}).fields.prompt, p.prompt); assert.equal(b.backgroundSha, plate);
    assert.equal(b.configurationSha, spec.configurationSha); assert.equal(b.cameraFingerprint, canonicalDigest(v.spec.camera));
    assert.equal(b.model, MODEL); assert.equal(b.maxChargeCents, price.cents_per_attempt.vehicle);
    assert.deepEqual([b.width, b.height, b.deviceProfile, b.oem], [...v.spec.canvas, v.spec.device_profile, v.oem]);
  }
  const a = await c(bindAll()[0], ctx(bindAll()[0])), b = await c(bindAll()[1], ctx(bindAll()[1]));
  assert.notEqual(a.references[0].sha256, b.references[0].sha256, "3:2 and 4:3 use different plates");
});
await t("compose refuses unknown or unregistered inputs", async () => {
  const c = compose();
  const spec = bindAll()[0];
  const refused = async (s, opts, re) => assert.rejects(c(s, opts ?? ctx(s)), re);
  await refused({...spec, configurationSha: "9".repeat(64)}, undefined, /configuration digest is not registered/);
  await refused({...spec, configurationSha: "__proto__"}, undefined, /not a digest/);
  await refused({...spec, manifestRevision: "pilot-prompts-v1." + "0".repeat(32)}, undefined, /native profile revision/);
  await refused({...spec, compositionCode: "pilot-signature"}, undefined, /RI-01 or RI-02/);
  await refused({...spec, compositionCode: "RI-03"}, undefined, /RI-01 or RI-02/);
  await refused({...spec, destination: "marketpass"}, undefined, /inventory destination/);
  await refused({...spec, destination: "customer-room"}, undefined, /inventory destination/);
  await refused({...spec, backgroundVersion: "angled"}, undefined, /straight-on/);
  await refused({...spec, deviceProfile: "mp-ref02-desktop"}, undefined, /inventory profile/);
  await refused({...spec, width: 1920, height: 1440}, undefined, /canvas/);
  await refused({...spec, oem: "nissan"}, undefined, /no single vehicle image/);
  await refused({...spec, extra: 1}, undefined, /wrong shape/);
  await refused(spec, ctx(spec, {model: "gpt-image-2"}), /model differs/);
  await refused(spec, ctx(spec, {dispatchKey: "short"}), /dispatch key invalid/);
  await refused(spec, ctx(spec, {dispatchKey: undefined, model: undefined}), /dispatch key invalid/);
  await assert.rejects(createVehicleComposer({manifest, prompts, approvedPromptsSha256: prompts.prompts_sha256, compositions, configurations: {...configurations, [cfgOf("5N1AL1F83VC332112")]: "SHORT"}, plates: fx.plates, readReference: fx.readReference, verifyInputs: verifyOk})(spec, {dispatchKey: KEY}), /no VIN/);
});
await t("compose refuses a missing approved plate and a plate whose bytes do not match", async () => {
  const spec = bindAll()[0];
  const only43 = {infiniti: {"4x3": fx.plates.infiniti["4x3"]}, hyundai: fx.plates.hyundai};
  await assert.rejects(compose({plates: only43})(spec, ctx(spec)), /no approved plate for infiniti 3x2/);
  await assert.rejects(compose({plates: {hyundai: fx.plates.hyundai}})(spec, ctx(spec)), /no approved plate/);
  await assert.rejects(compose({plates: {}})(spec, ctx(spec)), /no approved plate/);
  await assert.rejects(compose({plates: {infiniti: {"3x2": {sha256: "nope"}}}})(spec, ctx(spec)), /no approved plate/);
  await assert.rejects(compose({readReference: async () => new Uint8Array([1, 2, 3])})(spec, ctx(spec)), /do not match the approved digest/);
  await assert.rejects(compose({readReference: async () => undefined})(spec, ctx(spec)), /do not match/);
  await assert.rejects(compose({readReference: async () => { throw new Error("disk"); }})(spec, ctx(spec)), /unreadable/);
});
await t("compose requires the job lineage and refuses each field that differs from what it resolved", async () => {
  const c = compose();
  const spec = bindAll()[0];
  const good = lin(spec);
  assert.ok((await c(spec, ctx(spec))).prepared);
  const other = "7".repeat(64);
  const cases = {backgroundSha: /lineage background differs/, compositionSha: /lineage composition differs/, configurationSha: /lineage configuration differs/, vehicleSourceSha: /lineage vehicle source differs/};
  for (const [k, re] of Object.entries(cases)) await assert.rejects(c(spec, ctx(spec, {lineage: {...good, [k]: other}})), (e) => e.retryable === false && re.test(e.message), k);
  await assert.rejects(c(spec, ctx(spec, {lineage: {...good, vehicleSourceSha: undefined}})), /lineage vehicle source differs/);
  for (const bad of [undefined, null, "x", 7]) await assert.rejects(c(spec, ctx(spec, {lineage: bad})), /job lineage is required/);
  const swapped = bindAll()[1];
  await assert.rejects(c(spec, ctx(spec, {lineage: lin(swapped)})), /lineage (background|composition|configuration|vehicle source) differs/);
});
await t("enqueueGate is true only for the controller's send of this exact vehicle item in the verified plan", () => {
  const plan = {items: [{id: "plate-infiniti-straight-on", kind: "plate"}, {id: vehicles[0].id, kind: "vehicle"}, {id: vehicles[1].id, kind: "vehicle"}]};
  const step = {action: "send", item: vehicles[0].id, attempt: 1, canary: false};
  assert.equal(enqueueGate({plan, controllerStep: step, item: vehicles[0].id}), true);
  assert.equal(enqueueGate({plan, controllerStep: step, item: vehicles[0]}), true);
  assert.equal(enqueueGate({plan, controllerStep: step, item: vehicles[1].id}), false);
  assert.equal(enqueueGate({plan, controllerStep: {...step, item: vehicles[2].id}, item: vehicles[2].id}), false, "not in the plan");
  assert.equal(enqueueGate({plan, controllerStep: {action: "wait", reason: "x"}, item: vehicles[0].id}), false);
  assert.equal(enqueueGate({plan, controllerStep: {action: "stop", item: vehicles[0].id}, item: vehicles[0].id}), false);
  assert.equal(enqueueGate({plan, controllerStep: {action: "send", item: "plate-infiniti-straight-on"}, item: "plate-infiniti-straight-on"}), false, "plates are not queue jobs");
  assert.equal(enqueueGate({plan, controllerStep: undefined, item: vehicles[0].id}), false);
  assert.equal(enqueueGate({plan: undefined, controllerStep: step, item: vehicles[0].id}), false);
  assert.equal(enqueueGate({plan: {items: [...plan.items, {id: vehicles[0].id, kind: "vehicle"}]}, controllerStep: step, item: vehicles[0].id}), false, "duplicate plan item");
  assert.equal(enqueueGate({plan, controllerStep: step, item: undefined}), false);
  assert.equal(enqueueGate({plan, controllerStep: step, item: ""}), false);
});
await t("a prompts file whose digest, manifest link or frozen prompt was altered is refused", async () => {
  const spec = bindAll()[0];
  assert.throws(() => compose({verifyInputs: () => ({ok: false, reason: "manifest digest does not match its content"})}), /did not verify: manifest digest/);
  assert.throws(() => compose({verifyInputs: () => undefined}), /did not verify/);
  assert.throws(() => createVehicleComposer({manifest, prompts, configurations, plates: fx.plates, readReference: fx.readReference}), TypeError);
  const tampered = JSON.parse(JSON.stringify(prompts));
  tampered.items.find((i) => i.id === vehicles[0].id).prompt += " extra";
  assert.throws(() => compose({prompts: tampered}), /prompts file digest does not match/);
  assert.throws(() => compose({approvedPromptsSha256: "0".repeat(64)}), /not the approved prompts digest/);
  const reseal = JSON.parse(JSON.stringify(prompts)); reseal.items[0].quality = "low";
  const {prompts_sha256: _x, ...rb} = reseal; reseal.prompts_sha256 = canonicalDigest(rb);
  assert.throws(() => compose({prompts: reseal}), /not the approved prompts digest/);
  assert.throws(() => compose({approvedPromptsSha256: undefined}), /approvedPromptsSha256/);
  assert.throws(() => compose({compositions: {"RI-01": compositions["RI-01"]}}), /compositions/);
  assert.throws(() => compose({compositions: {"RI-01": "x", "RI-02": "y"}}), /compositions/);
  assert.throws(() => compose({prompts: {...prompts, manifest_sha256: "0".repeat(64)}}), /prompts file digest|another manifest/);
  // A coherent re-digested file with a prompt that no longer matches its own digest is refused per item.
  const redone = JSON.parse(JSON.stringify(tampered));
  const {prompts_sha256: _drop, ...body} = redone;
  redone.prompts_sha256 = canonicalDigest(body);
  await assert.rejects(compose({prompts: redone, approvedPromptsSha256: redone.prompts_sha256})(spec, ctx(spec)), /frozen prompt digest mismatch/);
  const wrongSpec = JSON.parse(JSON.stringify(prompts));
  wrongSpec.items.find((i) => i.id === vehicles[0].id).spec_sha256 = "0".repeat(64);
  const {prompts_sha256: _d2, ...b2} = wrongSpec;
  wrongSpec.prompts_sha256 = canonicalDigest(b2);
  await assert.rejects(compose({prompts: wrongSpec, approvedPromptsSha256: wrongSpec.prompts_sha256})(spec, ctx(spec)), /different specifications/);
});
await t("the production verifier runs the Python verifier on the files, without a plan, and is the default", async () => {
  const real = pythonManifestPromptsVerifier({manifestPath: MANIFEST_PATH, promptsPath: PROMPTS_PATH});
  assert.deepEqual(real({manifest, prompts}), {ok: true, reason: null});
  assert.equal(real({manifest: {...manifest, standing: "x"}, prompts}).ok, false);
  assert.equal(pythonManifestPromptsVerifier({manifestPath: MANIFEST_PATH, promptsPath: PROMPTS_PATH, python: "python3", script: "/nonexistent.py"})({manifest, prompts}).ok, false);
  const c = createVehicleComposer({manifest, prompts, approvedPromptsSha256: prompts.prompts_sha256, compositions, configurations, plates: fx.plates, readReference: fx.readReference, manifestPath: MANIFEST_PATH, promptsPath: PROMPTS_PATH});
  assert.ok((await c(bindAll()[0], ctx(bindAll()[0]))).prepared);
  assert.throws(() => createVehicleComposer({manifest, prompts, approvedPromptsSha256: prompts.prompts_sha256, compositions, configurations, plates: fx.plates, readReference: fx.readReference}), TypeError);
  assert.throws(() => createVehicleComposer({manifest: {...manifest, standing: "x"}, prompts, approvedPromptsSha256: prompts.prompts_sha256, compositions, configurations, plates: fx.plates, readReference: fx.readReference, manifestPath: MANIFEST_PATH, promptsPath: PROMPTS_PATH}), /did not verify/);
});

// End to end through the OpenAI port against a loopback server that answers
// with a real PNG of the canvas the request asked for.
const pngs = {};
for (const [w, h] of [[1920, 1280], [1920, 1440]]) {
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (((i / 3 | 0) % w) * 255 / w + (i % 3) * 40) & 255;
  pngs[w + "x" + h] = new Uint8Array(await sharp(raw, {raw: {width: w, height: h, channels: 3}}).png().toBuffer());
}
const seen = [];
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    seen.push({url: req.url, body});
    res.writeHead(200, {"content-type": "application/json", "x-request-id": "req_vehicle_" + seen.length});
    res.end(JSON.stringify({model: MODEL, data: [{b64_json: Buffer.from(pngs[body.size]).toString("base64")}],
      usage: {input_tokens: 1200, output_tokens: 1000, input_tokens_details: {image_tokens: 1000, text_tokens: 200}}}));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
try {
  const send = createOpenAISendForTest({fetchImpl: fetch, baseUrl: "http://127.0.0.1:" + server.address().port + "/v1", apiKey: "sk-test-synthetic", enabled: true});
  const port = createOpenAIProviderPort({send, toLosslessWebp: sharpToLosslessWebp(sharp), compose: compose()});
  const rgba = async (b) => sha(await sharp(b).ensureAlpha().raw().toBuffer());
  await t("end to end: a bound job runs through the port and transport to accepted lossless WebP", async () => {
    for (const v of vehicles) {
      seen.length = 0;
      const spec = bindVehicleItem({manifest, prompts, item: v.id, configurationSha: cfgOf(v.spec.vin)});
      const out = await port.generate({dispatchKey: KEY, spec, model: MODEL, lineage: lin(spec)}, {signal: new AbortController().signal});
      assert.equal(seen.length, 1, v.id);
      const {url, body} = seen[0];
      const p = prompts.items.find((i) => i.id === v.id);
      const plate = fx.plates[v.oem][v.spec.device_profile.endsWith("3x2") ? "3x2" : "4x3"].sha256;
      assert.equal(url, "/v1/images/edits"); assert.equal(body.prompt, p.prompt); assert.equal(body.model, MODEL);
      assert.equal(body.size, v.spec.canvas.join("x")); assert.equal(body.quality, p.quality);
      assert.equal(body.images.length, 1);
      assert.equal(body.images[0].image_url, "data:image/png;base64," + Buffer.from(fx.bytes.get(plate)).toString("base64"), "the approved plate bytes are sent");
      assert.equal(Buffer.from(out.bytes.subarray(8, 12)).toString("latin1"), "WEBP");
      assert.equal(out.sha256, sha(out.bytes)); assert.equal(await rgba(out.bytes), await rgba(pngs[body.size]));
      assert.ok(out.actualCents > 0 && out.actualCents <= manifest.price_estimate.cents_per_attempt.vehicle);
      const meta = await sharp(Buffer.from(out.bytes)).metadata();
      assert.deepEqual([meta.width, meta.height], v.spec.canvas);
    }
  });
  await t("end to end: a missing approved plate refuses before any request is sent", async () => {
    seen.length = 0;
    const p = createOpenAIProviderPort({send, toLosslessWebp: sharpToLosslessWebp(sharp), compose: compose({plates: {infiniti: {}, hyundai: {}}})});
    const spec = bindAll()[0];
    await assert.rejects(p.generate({dispatchKey: KEY, spec, model: MODEL, lineage: lin(spec)}, {signal: new AbortController().signal}), (e) => e.retryable === false && /no approved plate/.test(e.message));
    assert.equal(seen.length, 0);
  });
  await t("end to end: each lineage mismatch refuses before any request reaches the transport", async () => {
    const spec = bindAll()[0];
    const good = lin(spec);
    for (const k of ["backgroundSha", "compositionSha", "configurationSha", "vehicleSourceSha"]) {
      seen.length = 0;
      await assert.rejects(port.generate({dispatchKey: KEY, spec, model: MODEL, lineage: {...good, [k]: "7".repeat(64)}}, {signal: new AbortController().signal}), (e) => e.retryable === false && /lineage/.test(e.message), k);
      assert.equal(seen.length, 0, k);
    }
    await assert.rejects(port.generate({dispatchKey: KEY, spec, model: MODEL}, {signal: new AbortController().signal}), /job lineage is required/);
    assert.equal(seen.length, 0);
  });
  await t("end to end: the receipt records the provider request id, PNG digest and the request digest that binds the frozen prompt", async () => {
    seen.length = 0;
    const spec = bindAll()[0];
    const out = await port.generate({dispatchKey: KEY, spec, model: MODEL, lineage: lin(spec)}, {signal: new AbortController().signal});
    const c = await compose()(spec, ctx(spec));
    const expectReq = buildRequest(c.prepared, {model: MODEL, quality: c.quality, prompt: c.prompt, references: c.references}).providerRequestSha;
    const rc = JSON.parse(out.receipt);
    assert.equal(rc.v, 2); assert.equal(rc.rid, "req_vehicle_1"); assert.equal(rc.req, expectReq); assert.match(rc.png, /^[a-f0-9]{64}$/);
    assert.notEqual(buildRequest(c.prepared, {model: MODEL, quality: c.quality, prompt: c.prompt + " x", references: c.references}).providerRequestSha, expectReq, "the request digest binds the prompt");
  });
  await t("the port is wrapped for the worker only through the test registration", () => {
    assert.equal(registerOpenAIPortForTest(port).lookupSupported, false);
  });
} finally {
  await new Promise((r) => server.close(r));
}
await t("under the hardened policy the dealer-inventory condition is carried to the spec, unknown is refused and only new is composed", async () => {
  const c = compose();
  for (const v of vehicles) {
    const base = {manifest, prompts, item: v.id, configurationSha: cfgOf(v.spec.vin), policy: "hardened"};
    for (const unknown of [undefined, null, "", "demo", "certified"]) {
      assert.throws(() => bindVehicleItem({...base, inventoryCondition: unknown}), /vehicle condition unknown/);
    }
    for (const used of ["used", "cpo"]) {
      const spec = bindVehicleItem({...base, inventoryCondition: used});
      assert.equal(spec.vehicleCondition, used);
      await assert.rejects(c({...spec}, ctx(spec)), /wrong shape/);
    }
    const spec = bindVehicleItem({...base, inventoryCondition: "new"});
    assert.deepEqual(Object.keys(spec).sort(), [...HARDENED_SPEC_KEYS]);
    const out = await c({...spec}, ctx(spec));
    assert.equal(out.prepared.body.configurationSha, spec.configurationSha);
  }
  assert.throws(() => bindVehicleItem({manifest, prompts, item: vehicles[0].id, configurationSha: cfgOf(vehicles[0].spec.vin), policy: "caller-says-new"}), /unknown spec policy/);
  assert.equal(bindVehicleItem({manifest, prompts, item: vehicles[0].id, configurationSha: cfgOf(vehicles[0].spec.vin)}).vehicleCondition, undefined);
});
console.log(n + " vehicle job binding cases passed (synthetic fixtures, loopback only, no dispatch)");
