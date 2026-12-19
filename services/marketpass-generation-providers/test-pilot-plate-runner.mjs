import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {sharpCropVerifier} from "./pilot-plate-runner.mjs";
import {appendLogEntry, canonicalDigest, compositionsFromMigration, createPlateRunner, loadVehicleRegistries, deriveDispatchKeys, main, planDigest, sharpToLosslessWebp} from "./pilot-plate-runner.mjs";
import {createOpenAISend} from "./openai-transport.mjs";
import {createOpenAISendForTest} from "./test-support/openai-loopback.mjs";
import {syntheticConfigurations, syntheticConfigurationSha, syntheticPlates} from "./test-support/vehicle-binding-fixtures.mjs";

const sharpSpec = process.env.ALX_SHARP_MODULE;
if (!sharpSpec) { console.log("SKIPPED: ALX_SHARP_MODULE is not set; the plate runner test needs sharp to build and convert a real PNG."); process.exit(0); }
const sharp = (await import(sharpSpec)).default;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MEDIA = path.resolve(HERE, "../../scripts/marketpass-media");
const MANIFEST = path.join(MEDIA, "out/pilot-generation-manifest-v1.json");
const PROMPTS = path.join(MEDIA, "out/pilot-prompts-v1.json");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const OEM = "infiniti";
const CANARY = "plate-infiniti-straight-on", ANGLED = "plate-infiniti-angled";
const MODEL = JSON.parse(readFileSync(MANIFEST, "utf8")).price_estimate.model;
let n = 0;
const t = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error("FAILED " + name); throw e; } };

const tmp = mkdtempSync(path.join(tmpdir(), "plate-runner-test-"));
const work = path.join(tmp, "work");
const plan = JSON.parse(execFileSync("python3", ["-c", "import json, staging_readiness as s; print(json.dumps(s.what_if_plan('infiniti')))"],
  {cwd: MEDIA, encoding: "utf8"}));
const planPath = path.join(tmp, "plan.json");
writeFileSync(planPath, JSON.stringify(plan));
const refBytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("authorized-architecture-reference-bytes-0123456789")]);
const refPath = path.join(tmp, "ref.bin");
writeFileSync(refPath, refBytes);
const registry = {[OEM]: {path: refPath, sha256: sha(refBytes)}};
const TEST_MANIFEST = path.join(tmp, "manifest-with-authorized-reference.json");
const baseManifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
writeFileSync(TEST_MANIFEST, JSON.stringify({...baseManifest, authorized_references: {[OEM]: [sha(refBytes)]},
  registered_configurations: Object.fromEntries(Object.entries(syntheticConfigurations(baseManifest)).map(([d, vin]) => [vin, d]))}));
const histRecords = ["hist-1", "hist-2", "hist-3"].map((x) => ({sha256: sha(x)}));
const histBytes = (records) => Buffer.from(JSON.stringify({schema: "x", record_count: records.length, records}));
const histPin = (bytes, n) => ({schema: "mp-artwork-repository-pin-v1", manifest_sha256: sha(bytes), expected_records: n});
const HIST_PATH = path.join(tmp, "historical.json");
writeFileSync(HIST_PATH, histBytes(histRecords));
const HIST_PIN = histPin(histBytes(histRecords), 3);

const raw = Buffer.alloc(1920 * 1440 * 3);
for (let i = 0; i < raw.length; i++) raw[i] = (((i / 3 | 0) % 1920) * 255 / 1920 + (i % 3) * 40) & 255;
const png = new Uint8Array(await sharp(raw, {raw: {width: 1920, height: 1440, channels: 3}}).png().toBuffer());
const usage = {input_tokens: 1200, output_tokens: 6000, input_tokens_details: {image_tokens: 1000, text_tokens: 200}};
const raw32 = Buffer.alloc(1920 * 1280 * 3);
for (let i = 0; i < raw32.length; i++) raw32[i] = (((i / 3 | 0) % 1920) * 255 / 1920 + (i % 3) * 20) & 255;
const png32 = new Uint8Array(await sharp(raw32, {raw: {width: 1920, height: 1280, channels: 3}}).png().toBuffer());
const raw25 = Buffer.alloc(2560 * 1440 * 3);
for (let i = 0; i < raw25.length; i++) raw25[i] = (((i / 3 | 0) % 2560) * 255 / 2560 + (i % 3) * 30) & 255;
const png25 = new Uint8Array(await sharp(raw25, {raw: {width: 2560, height: 1440, channels: 3}}).png().toBuffer());
let calibrationAnswerSize = "2560x1440";
const bodyFor = (size) => ({model: MODEL, data: [{b64_json: Buffer.from(size === "1920x1280" ? png32 : size === "2560x1440" && calibrationAnswerSize === "2560x1440" ? png25 : png).toString("base64")}], usage});
const okBody = {model: MODEL, data: [{b64_json: Buffer.from(png).toString("base64")}], usage};

let mode = "ok";
const hugeUsage = {input_tokens: 0, output_tokens: 500000, input_tokens_details: {image_tokens: 0, text_tokens: 0}};
const seen = [];
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const reqBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    seen.push({url: req.url, body: reqBody});
    if (mode === "hang") return;
    if (mode === "quota") {
      res.writeHead(429, {"content-type": "application/json", "x-request-id": "req_plate_" + seen.length});
      return res.end(JSON.stringify({error: {code: "insufficient_quota"}}));
    }
    res.writeHead(200, {"content-type": "application/json", "x-request-id": "req_plate_" + seen.length});
    res.end(JSON.stringify(mode === "overcharge" ? {...okBody, usage: hugeUsage} : mode === "nousage" ? {...okBody, usage: undefined} : bodyFor(reqBody.size)));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = "http://127.0.0.1:" + server.address().port;
const testSend = (timeoutMs = 10000) => createOpenAISendForTest({fetchImpl: fetch, baseUrl: base, apiKey: "sk-test-key", enabled: true, timeoutMs});

const AUTH = {valid_from: "2027-01-05T00:00:00Z", valid_until: "2027-01-12T00:00:00Z"};
let clock = Date.parse("2027-01-05T10:00:00Z");
const now = () => new Date(clock += 1000);
let caseNo = 0;
const fresh = (over = {}) => {
  const dir = path.join(work, "c" + ++caseNo);
  const o = {oem: OEM, logPath: path.join(dir, "log.jsonl"), planPath, manifestPath: TEST_MANIFEST, promptsPath: PROMPTS, referenceRegistry: registry,
    outDir: path.join(dir, "out"), send: testSend(), toLosslessWebp: sharpToLosslessWebp(sharp), now, readiness: () => ({ready: true, blockers: []}),
    historicalManifestPath: HIST_PATH, historicalPin: HIST_PIN, verifyInputs: () => ({ok: true}), ...over};
  return {runner: createPlateRunner(o), o, dir};
};
const lines = (o) => readFileSync(o.logPath, "utf8").trimEnd().split("\n");
const types = (runner) => runner.events().map((e) => e.event.type).filter((x) => x !== "genesis");
const isMarker = (f) => /^dispatch-[a-f0-9]{64}\.started$/.test(f);
const authorized = (over) => { const f = fresh(over); f.runner.record("authorize", "Ken", AUTH); return f; };

try {
  await t("JS canonical digest equals Python's canonical_digest", () => {
    const sample = {b: [1, "two", null, true, false, {z: 1, a: [2, 3]}], a: "café ☃ 🚀 \"q\" \\ \n\t\u0001", n: -12, big: 9007199254740991, empty: {}, list: [], "é": 0};
    const py = execFileSync("python3", ["-c", "import json,sys; from generation_batch_plan import canonical_digest as c; print(c(json.loads(sys.stdin.read())))"],
      {cwd: MEDIA, input: JSON.stringify(sample), encoding: "utf8"}).trim();
    assert.equal(canonicalDigest(sample), py);
    const prompts = JSON.parse(readFileSync(PROMPTS, "utf8"));
    const {prompts_sha256, ...body} = prompts;
    assert.equal(canonicalDigest(body), prompts_sha256);
    for (const it of prompts.items) assert.equal(canonicalDigest(it.prompt), it.prompt_sha256);
  });

  await t("tamper detection: edit, delete and reorder are all caught", () => {
    const {runner, o} = fresh();
    runner.record("authorize", "Ken", AUTH);
    runner.record("emergency-stop", "Ken", {reason: "drill"});
    runner.record("resume", "Ken");
    runner.record("reconciled", "Ken", {day: "2027-01-05", findings: []});
    assert.deepEqual(runner.verifyLog(), {ok: true, events: 5, head_sha256: runner.verifyLog().head_sha256});
    const good = lines(o);
    const check = (mutated, seq) => {
      writeFileSync(o.logPath, mutated.join("\n") + "\n");
      const r = runner.verifyLog();
      assert.equal(r.ok, false); assert.equal(r.bad_seq, seq);
      assert.throws(() => runner.events(), /event log broken/);
    };
    check(good.map((l, i) => i === 2 ? l.replace("Ken", "Eve") : l), 3);
    check(good.map((l, i) => i === 2 ? JSON.stringify({...JSON.parse(l), actor: "Eve"}) : l), 3);
    check([good[0], good[1], good[3], good[4]], 3);
    check([good[0], good[1], good[3], good[2], good[4]], 3);
    check(good.slice(1), 1);
    check(["not json", ...good.slice(1)], 1);
    writeFileSync(o.logPath, good.join("\n") + "\n");
    assert.equal(runner.verifyLog().ok, true);
  });

  await t("record validates shape and never records attempts", () => {
    const {runner} = fresh();
    assert.throws(() => runner.record("authorize", ""), /actor is required/);
    assert.throws(() => runner.record("authorize", undefined), /actor is required/);
    for (const type of ["attempt", "attempt-started", "bogus"]) assert.throws(() => runner.record(type, "Ken", {item: CANARY}), /only these decisions/);
    assert.throws(() => runner.record("reconciled", "Ken", {findings: []}), /needs day/);
    assert.throws(() => runner.record("reconciled", "Ken", {day: "2027-01-05"}), /findings array/);
    assert.throws(() => runner.record("reconciled", "Ken", {day: "Jan 5", findings: []}), /needs day/);
    assert.throws(() => runner.record("approved", "Ken", {}), /item of this batch plan/);
    assert.throws(() => runner.record("approved", "Ken", {item: "plate-hyundai-angled"}), /item of this batch plan/);
    assert.throws(() => runner.record("authorize", "Ken", {item: CANARY}), /does not take item/);
    assert.throws(() => runner.record("attempt-resolved", "Ken", {dispatch_key: "nope", outcome: "uncertain"}), /no unresolved attempt/);
    assert.equal(runner.events().length, 0);
    assert.throws(() => runner.record("certified", "Reviewer", {item: CANARY}), /image digest/);
    runner.record("reconciled", "Ken", {day: "2027-01-05", findings: ["daily-mismatch"]});
    assert.deepEqual(types(runner), ["reconciled"]);
  });

  await t("send is refused when the controller says wait, and for vehicles; no HTTP either way", async () => {
    const before = seen.length;
    const {runner} = fresh();
    await assert.rejects(runner.send(), /controller says wait: .*not authorized/);
    const {runner: veh} = authorized({controller: () => ({action: "send", item: "vehicle-qx60-signature-4x3", attempt: 1, canary: false})});
    await assert.rejects(veh.send(), /vehicle items need the vehicle registries/);
    assert.equal(seen.length, before);
    assert.deepEqual(types(veh), ["authorize"]);
  });

  await t("next is read-only and reports the controller step", async () => {
    const {runner, o} = fresh();
    assert.equal((await runner.next()).action, "wait");
    runner.record("authorize", "Ken", AUTH);
    const before = readFileSync(o.logPath, "utf8");
    const step = await runner.next();
    assert.deepEqual([step.action, step.item, step.attempt, step.canary], ["send", CANARY, 1, true]);
    assert.equal(readFileSync(o.logPath, "utf8"), before);
  });

  await t("canary happy path stores webp, png and provenance, and logs a started and an accepted attempt", async () => {
    mode = "ok";
    const before = seen.length;
    const {runner, o} = authorized();
    const r = await runner.send();
    assert.equal(r.outcome, "accepted");
    assert.equal(seen.length, before + 1);
    const req = seen[seen.length - 1];
    const frozen = JSON.parse(readFileSync(PROMPTS, "utf8")).items.find((i) => i.id === CANARY);
    assert.equal(req.url, "/v1/images/edits");
    assert.equal(req.body.prompt, frozen.prompt);
    assert.equal(req.body.size, "1920x1440"); assert.equal(req.body.model, MODEL); assert.equal(req.body.quality, "high");
    assert.equal(req.body.images.length, 1);
    assert.equal(req.body.images[0].image_url, "data:image/png;base64," + refBytes.toString("base64"));

    const files = readdirSync(o.outDir).filter((f) => !isMarker(f)).sort();
    assert.equal(files.length, 3);
    assert.equal(readdirSync(o.outDir).filter(isMarker).length, 1);
    const webp = readFileSync(path.join(o.outDir, r.webp_sha256 + ".webp"));
    const pngOut = readFileSync(path.join(o.outDir, r.provider_png_sha256 + ".png"));
    assert.equal(sha(webp), r.webp_sha256); assert.equal(sha(pngOut), r.provider_png_sha256); assert.equal(sha(pngOut), sha(png));
    assert.equal(webp.toString("latin1", 8, 12), "WEBP");
    const prov = JSON.parse(readFileSync(path.join(o.outDir, r.webp_sha256 + ".provenance.json"), "utf8"));
    const m = JSON.parse(readFileSync(MANIFEST, "utf8")).plates.find((p) => p.id === CANARY);
    const key = plan.items.find((i) => i.id === CANARY).dispatch_keys[0];
    assert.deepEqual([prov.p_background_sha, prov.p_source, prov.p_oem, prov.p_device_profile, prov.p_background_version],
      [r.webp_sha256, "produced", OEM, "inventory-oem-signature-4x3", m.background_version]);
    assert.deepEqual([prov.p_master_spec_id, prov.p_master_spec_sha256, prov.p_charged_cents, prov.p_authorization, prov.p_licence_evidence_sha256],
      [m.generate, m.spec_sha256, r.billed_cents, null, null]);
    assert.ok(prov.p_provider_receipt.length >= 4 && prov.p_provider_receipt.length <= 256);
    assert.deepEqual([prov.request_id, prov.model, prov.prompt_sha256, prov.reference_sha256, prov.billed_cents, prov.dispatch_key],
      [r.request_id, MODEL, frozen.prompt_sha256, registry[OEM].sha256, r.billed_cents, key]);
    assert.ok(r.billed_cents > 0 && r.billed_cents * 2 <= 75);

    assert.deepEqual(types(runner), ["authorize", "attempt-started", "attempt"]);
    const [, , started, attempt] = runner.events().map((e) => e.event);
    assert.deepEqual([started.item, started.attempt, started.dispatch_key], [CANARY, 1, key]);
    assert.match(started.request_sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual([attempt.type, attempt.item, attempt.outcome, attempt.billed_cents, attempt.day, attempt.request_id, attempt.provider_png_sha256, attempt.webp_sha256],
      ["attempt", CANARY, "accepted", r.billed_cents, "2027-01-05", r.request_id, r.provider_png_sha256, r.webp_sha256]);
    assert.equal(runner.verifyLog().ok, true);

    const pre = await runner.next();
    assert.equal(pre.action, "wait"); assert.match(pre.reason, /canary day 2027-01-05 needs a clean reconciliation/);
    runner.record("reconciled", "Ken", {day: "2027-01-05", findings: []});
    const step = await runner.next();
    assert.equal(step.action, "wait"); assert.match(step.reason, /\(certification\)/);
    const afterNext = seen.length;
    await assert.rejects(runner.send(), /controller says wait: .*certification/);
    assert.equal(attempt.image, r.webp_sha256);
    runner.record("certified", "Reviewer", {item: CANARY, image: r.webp_sha256});
    await assert.rejects(runner.send(), /controller says wait: .*Ken's approval/);
    runner.record("approved", "Ken", {item: CANARY, image: r.webp_sha256});
    assert.equal(seen.length, afterNext);
    const next = await runner.next();
    assert.deepEqual([next.action, next.item, next.attempt], ["send", ANGLED, 1]);
    const second = await runner.send();
    assert.equal(second.outcome, "accepted");
    assert.notEqual(second.step.item, CANARY);
  });

  await t("a timed-out answer is uncertain, with unknown cost, and the controller then waits", async () => {
    mode = "hang";
    const {runner} = authorized({send: testSend(250)});
    const r = await runner.send();
    mode = "ok";
    assert.equal(r.outcome, "uncertain"); assert.equal(r.billed_cents, null);
    const attempt = runner.events().at(-1).event;
    assert.deepEqual([attempt.type, attempt.outcome, attempt.billed_cents, attempt.day, attempt.webp_sha256], ["attempt", "uncertain", null, "2027-01-05", null]);
    const step = await runner.next();
    assert.equal(step.action, "wait"); assert.match(step.reason, /uncertain attempt outcome on 2027-01-05/);
    await assert.rejects(runner.send(), /controller says wait/);
  });

  await t("a crash between attempt-started and attempt blocks send until the operator closes it as uncertain", async () => {
    const before = seen.length;
    const {runner, o} = authorized();
    const key = plan.items.find((i) => i.id === CANARY).dispatch_keys[0];
    appendLogEntry(o.logPath, "plate-runner", {type: "attempt-started", item: CANARY, attempt: 1, dispatch_key: key, request_sha256: "a".repeat(64)}, now());
    await assert.rejects(runner.send(), /unresolved attempt: reconcile first/);
    const step = await runner.next();
    assert.equal(step.action, "wait"); assert.match(step.reason, /unresolved attempt/);
    assert.equal(step.unresolved_attempts[0].dispatch_key, key);
    assert.throws(() => runner.record("attempt-resolved", "Ken", {dispatch_key: key, outcome: "accepted"}), /only be closed as uncertain/);
    assert.throws(() => runner.record("attempt-resolved", "", {dispatch_key: key, outcome: "uncertain"}), /actor is required/);
    assert.throws(() => runner.record("attempt-resolved", "Ken", {dispatch_key: "b".repeat(64), outcome: "uncertain"}), /no unresolved attempt/);
    runner.record("attempt-resolved", "Ken", {dispatch_key: key, outcome: "uncertain"});
    const after = await runner.next();
    assert.equal(after.action, "wait"); assert.match(after.reason, /uncertain attempt outcome on 2027-01-05/);
    assert.equal(after.unresolved_attempts, undefined);
    await assert.rejects(runner.send(), /controller says wait/);
    runner.record("reconciled", "Ken", {day: "2027-01-05", findings: []});
    const unsettled = await runner.next();
    assert.equal(unsettled.action, "stop"); assert.match(unsettled.reason, /must state the settled cents/);
    const fresh2 = authorized();
    appendLogEntry(fresh2.o.logPath, "plate-runner", {type: "attempt-started", item: CANARY, attempt: 1, dispatch_key: key, request_sha256: "a".repeat(64)}, now());
    fresh2.runner.record("attempt-resolved", "Ken", {dispatch_key: key, outcome: "uncertain"});
    fresh2.runner.record("reconciled", "Ken", {day: "2027-01-05", findings: [], settled_uncertain_cents: 0});
    const resumed = await fresh2.runner.next();
    assert.deepEqual([resumed.action, resumed.item, resumed.attempt], ["send", CANARY, 2]);
    assert.equal(seen.length, before);
  });

  await t("production transport makes zero HTTP requests and the attempt is refused with no charge", async () => {
    const before = seen.length;
    let fetches = 0;
    const send = createOpenAISend({fetchImpl: async () => { fetches++; throw new Error("must not be called"); }, apiKey: "sk-test-key", enabled: true});
    const {runner, o} = authorized({send});
    const r = await runner.send();
    assert.equal(fetches, 0); assert.equal(seen.length, before);
    assert.equal(r.outcome, "refused"); assert.equal(r.billed_cents, 0);
    assert.equal(existsSync(o.outDir) ? readdirSync(o.outDir).filter((f) => !isMarker(f)).length : 0, 0);
    assert.deepEqual(types(runner), ["authorize", "attempt-started", "attempt"]);
    assert.equal(runner.events().at(-1).event.outcome, "refused");
    const step = await runner.next();
    assert.equal(step.action, "stop"); assert.match(step.reason, /canary answer refused/);
  });

  await t("a prompt or reference digest mismatch refuses before any request or log entry", async () => {
    const before = seen.length;
    const prompts = JSON.parse(readFileSync(PROMPTS, "utf8"));
    const variants = {};
    const edited = structuredClone(prompts);
    edited.items.find((i) => i.id === CANARY).prompt += " Add a fountain.";
    variants.prompt = [edited, /prompts file digest|frozen prompt digest/];
    const itemOnly = structuredClone(prompts);
    itemOnly.items.find((i) => i.id === CANARY).prompt += " Add a fountain.";
    itemOnly.prompts_sha256 = canonicalDigest((({prompts_sha256, ...b}) => b)(itemOnly));
    variants.itemDigest = [itemOnly, /frozen prompt digest mismatch/];
    const wrongTop = {...structuredClone(prompts), prompts_sha256: "0".repeat(64)};
    variants.top = [wrongTop, /prompts file digest/];
    for (const [name, [content, re]] of Object.entries(variants)) {
      const p = path.join(tmp, "prompts-" + name + ".json");
      writeFileSync(p, JSON.stringify(content));
      const {runner} = authorized({promptsPath: p});
      await assert.rejects(runner.send(), re, name);
      assert.deepEqual(types(runner), ["authorize"], name);
    }
    const badRef = authorized({referenceRegistry: {[OEM]: {path: refPath, sha256: "1".repeat(64)}}});
    await assert.rejects(badRef.runner.send(), /reference bytes do not match/);
    const noRef = authorized({referenceRegistry: {}});
    await assert.rejects(noRef.runner.send(), /no authorized architecture reference/);
    assert.deepEqual(types(badRef.runner), ["authorize"]);
    assert.equal(seen.length, before);
  });

  await t("a held log lock stops a second runner", async () => {
    const {runner, o} = authorized();
    writeFileSync(o.logPath + ".lock", "other");
    await assert.rejects(runner.send(), /another runner holds the log lock/);
    assert.throws(() => runner.record("resume", "Ken"), /another runner holds the log lock/);
  });

  await t("the real model readiness refuses before any log entry or HTTP request", async () => {
    const before = seen.length;
    const {runner} = authorized({readiness: undefined});
    const n0 = runner.events().length;
    await assert.rejects(runner.send(), /model not ready for the pilot: .*tokens-per-image-unconfirmed/);
    assert.equal(runner.events().length, n0);
    assert.equal(seen.length, before);
  });

  await t("the plan digest and dispatch keys recompute exactly as the Python planner derives them, and authorize carries the plan digest", async () => {
    assert.equal(planDigest(plan), plan.plan_sha256);
    for (const it of plan.items) assert.deepEqual(deriveDispatchKeys(it), it.dispatch_keys);
    const {runner} = fresh();
    const e = runner.record("authorize", "Ken", AUTH);
    assert.equal(e.event.plan_sha256, plan.plan_sha256);
    assert.deepEqual(runner.events()[0].event, {type: "genesis", oem: OEM, plan_sha256: plan.plan_sha256});
    assert.equal(runner.events()[0].actor, "plate-runner");
  });

  await t("an untrusted plan is refused before any record or send, however consistent its own digest", async () => {
    const before = seen.length;
    const redigest = (p) => { const {plan_sha256, ...b} = p; return {...p, plan_sha256: canonicalDigest(b)}; };
    const edit = (fn) => { const p = structuredClone(plan); fn(p); return p; };
    const variants = {
      digest: [edit((p) => { p.worst_case_cents += 1; }), /plan digest/],
      authorizations: [redigest(edit((p) => { p.authorizations[0].max_total_cents += 1; })), /authorizations differ/],
      keys: [redigest(edit((p) => { p.items[0].dispatch_keys[0] = "e".repeat(64); })), /dispatch keys do not derive/],
      attempts: [redigest(edit((p) => { p.items[0].attempts_allowed = 99; })), /attempts_allowed/],
      price: [redigest(edit((p) => { p.items[0].cents_per_attempt = 10; })), /price differs/],
      cap: [redigest(edit((p) => { p.items[0].cents_per_attempt = 600; })), /price differs|per-attempt cap/],
    };
    for (const [name, [bad, re]] of Object.entries(variants)) {
      const p = path.join(tmp, "plan-" + name + ".json");
      writeFileSync(p, JSON.stringify(bad));
      const {runner} = fresh({planPath: p});
      assert.throws(() => runner.record("authorize", "Ken", AUTH), re, name);
      assert.throws(() => runner.record("approved", "Ken", {item: CANARY, image: "a".repeat(64)}), re, name);
      await assert.rejects(runner.send(), re, name);
      assert.equal(runner.events().length, 0, name);
    }
    assert.equal(seen.length, before);
  });

  await t("send refuses when the latest authorization names another plan, or the log belongs to another plan or oem", async () => {
    const before = seen.length;
    const {runner, o} = authorized();
    appendLogEntry(o.logPath, "Ken", {type: "authorize", plan_sha256: "f".repeat(64)}, now());
    await assert.rejects(runner.send(), /latest authorization covers another plan/);
    await assert.rejects(runner.next(), /latest authorization covers another plan/);
    const g = fresh();
    appendLogEntry(g.o.logPath, "plate-runner", {type: "genesis", oem: OEM, plan_sha256: "1".repeat(64)}, now());
    await assert.rejects(g.runner.send(), /genesis names another/);
    assert.throws(() => g.runner.record("resume", "Ken"), /genesis names another/);
    const h = fresh();
    appendLogEntry(h.o.logPath, "plate-runner", {type: "genesis", oem: "nissan", plan_sha256: plan.plan_sha256}, now());
    assert.throws(() => h.runner.record("resume", "Ken"), /genesis names another/);
    const noGenesis = fresh();
    appendLogEntry(noGenesis.o.logPath, "Ken", {type: "authorize", plan_sha256: plan.plan_sha256}, now());
    await assert.rejects(noGenesis.runner.send(), /no genesis/);
    assert.equal(seen.length, before);
  });

  await t("decisions need the image of the latest accepted attempt, and the controller sees actors and images", async () => {
    mode = "ok";
    let captured;
    const {runner} = authorized({controller: async (p, events, oem) => { captured = events; return (await import("./pilot-plate-runner.mjs")).pythonController()(p, events, oem); }});
    assert.throws(() => runner.record("certified", "Reviewer", {item: CANARY, image: "a".repeat(64)}), /needs an accepted attempt/);
    const r = await runner.send();
    for (const type of ["certified", "approved", "rejected"]) {
      assert.throws(() => runner.record(type, "Reviewer", {item: CANARY}), /image digest/);
      assert.throws(() => runner.record(type, "Reviewer", {item: CANARY, image: "a".repeat(64)}), /not the latest accepted attempt/);
    }
    runner.record("certified", "Reviewer", {item: CANARY, image: r.webp_sha256});
    await runner.next();
    assert.deepEqual(captured.map((e) => [e.type, e.actor]), [["authorize", "Ken"], ["attempt", "plate-runner"], ["certified", "Reviewer"]]);
    assert.equal(captured[1].image, r.webp_sha256);
    assert.equal(captured[2].image, r.webp_sha256);
  });

  await t("a billed answer the provider layer refuses keeps its PNG and records the charge; no usage is uncertain", async () => {
    mode = "overcharge";
    const a = authorized();
    const r = await a.runner.send();
    mode = "ok";
    assert.equal(r.outcome, "refused"); assert.ok(r.billed_cents > 500); assert.equal(r.provider_png_sha256, sha(png));
    const files = readdirSync(a.o.outDir).filter((f) => !isMarker(f)).sort();
    assert.deepEqual(files, [sha(png) + ".png", sha(png) + ".refused.json"].sort());
    const ref = JSON.parse(readFileSync(path.join(a.o.outDir, sha(png) + ".refused.json"), "utf8"));
    assert.equal(ref.billed_cents, r.billed_cents); assert.match(ref.request_id, /^req_plate_/); assert.deepEqual(ref.usage, hugeUsage); assert.match(ref.refusal, /charge-above-ceiling/);
    assert.deepEqual([a.runner.events().at(-1).event.outcome, a.runner.events().at(-1).event.billed_cents], ["refused", r.billed_cents]);

    mode = "nousage";
    const b = authorized();
    const u = await b.runner.send();
    mode = "ok";
    assert.equal(u.outcome, "uncertain"); assert.equal(u.billed_cents, null);
    assert.ok(existsSync(path.join(b.o.outDir, sha(png) + ".png")));

    const c = authorized({toLosslessWebp: async () => { throw new Error("sharp exploded"); }});
    const w = await c.runner.send();
    assert.equal(w.outcome, "refused"); assert.ok(w.billed_cents > 0);
    assert.ok(existsSync(path.join(c.o.outDir, sha(png) + ".png")));
    assert.match(w.detail, /webp-conversion-failed/);
  });

  await t("an unwritable output directory is refused before any log entry, marker or request", async () => {
    const before = seen.length;
    const blocker = path.join(tmp, "blocker-file");
    writeFileSync(blocker, "x");
    const {runner} = authorized({outDir: path.join(blocker, "out")});
    await assert.rejects(runner.send(), /output directory is not writable/);
    assert.deepEqual(types(runner), ["authorize"]);
    assert.equal(seen.length, before);
  });

  await t("a dispatch marker survives a lost log: the same key cannot be sent twice from one output directory", async () => {
    mode = "nousage";
    const first = authorized();
    await first.runner.send();
    mode = "ok";
    const before = seen.length;
    const again = authorized({outDir: first.o.outDir});
    await assert.rejects(again.runner.send(), /dispatch key already started in this output directory/);
    assert.equal(seen.length, before);
    assert.deepEqual(types(again.runner), ["authorize"]);
  });

  await t("references need manifest authorization and must not be historical artwork", async () => {
    const before = seen.length;
    const real = authorized({manifestPath: MANIFEST});
    await assert.rejects(real.runner.send(), /not listed in manifest.authorized_references/);
    const listed = (shas) => { const p = path.join(tmp, "m-" + shas.length + ".json"); writeFileSync(p, JSON.stringify({...JSON.parse(readFileSync(MANIFEST, "utf8")), authorized_references: {[OEM]: shas}})); return p; };
    const other = authorized({manifestPath: listed(["2".repeat(64)])});
    await assert.rejects(other.runner.send(), /not listed in manifest.authorized_references/);
    const noHist = authorized({historicalManifestPath: undefined});
    await assert.rejects(noHist.runner.send(), /historical artwork digests unavailable/);
    const badPin = authorized({historicalPin: {...HIST_PIN, manifest_sha256: "3".repeat(64)}});
    await assert.rejects(badPin.runner.send(), /historical artwork digests unavailable \(manifest-digest\)/);
    const missing = authorized({historicalManifestPath: path.join(tmp, "nope.json")});
    await assert.rejects(missing.runner.send(), /historical artwork digests unavailable/);
    const withRef = histBytes([...histRecords, {sha256: sha(refBytes)}]);
    const hp = path.join(tmp, "historical-with-ref.json");
    writeFileSync(hp, withRef);
    const hit = authorized({historicalManifestPath: hp, historicalPin: histPin(withRef, 4)});
    await assert.rejects(hit.runner.send(), /reference is historical artwork/);
    for (const f of [real, other, noHist, badPin, missing, hit]) assert.deepEqual(types(f.runner), ["authorize"]);
    assert.equal(seen.length, before);
  });

  const vfx = await syntheticPlates(sharp, JSON.parse(readFileSync(MANIFEST, "utf8")));
  const vconf = syntheticConfigurations(JSON.parse(readFileSync(MANIFEST, "utf8")));
  const vehicleRegs = (over = {}) => ({plates: JSON.parse(JSON.stringify(vfx.plates)), configurations: vconf, compositions: compositionsFromMigration(), readReference: vfx.readReference, ...over});
  const approveItem = async (runner) => {
    const r = await runner.send();
    assert.equal(r.outcome, "accepted");
    runner.record("reconciled", "Ken", {day: "2027-01-05", findings: []});
    runner.record("certified", "Reviewer", {item: r.step.item, image: r.webp_sha256});
    runner.record("approved", "Ken", {item: r.step.item, image: r.webp_sha256});
    return r;
  };
  // After the plates are approved, register the approved straight-on image as
  // the master and its exact PNG (4:3) and centred crop (3:2) as the references.
  const registerApproved = async (f, regs, {skip3x2 = false} = {}) => {
    const approved = f.runner.events().filter((e) => e.event.type === "approved" && e.event.item === CANARY).at(-1).event.image;
    const master = new Uint8Array(readFileSync(path.join(f.o.outDir, approved + ".webp")));
    const full = new Uint8Array(await sharp(master).png().toBuffer());
    const meta = await sharp(master).metadata();
    const crop = new Uint8Array(await sharp(master).extract({left: 0, top: 80, width: meta.width, height: meta.height - 160}).png().toBuffer());
    const bytes = new Map([[approved, master], [sha(full), full], [sha(crop), crop]]);
    regs.plates.infiniti = {master: {sha256: approved}, "4x3": {sha256: sha(full), derived_from: approved},
      ...(skip3x2 ? {} : {"3x2": {sha256: sha(crop), derived_from: approved}})};
    const prior = regs.readReference;
    regs.readReference = async (d) => bytes.get(d) ?? prior(d);
    return regs;
  };
  const withApprovedPlates = async (over = {}, opts = {}) => {
    const regs = "vehicles" in over ? over.vehicles : vehicleRegs();
    const f = authorized({vehicles: regs, cropVerifier: sharpCropVerifier(sharp), ...over, ...(regs ? {vehicles: regs} : {})});
    await approveItem(f.runner); await approveItem(f.runner);
    if (regs && !opts.noRegister) await registerApproved(f, regs, opts);
    f.regs = regs;
    return f;
  };
  const VEH = "vehicle-qx60-signature-3x2";

  await t("a vehicle send after both plates are approved goes through the controller, the same transport and the same log, and ends accepted with provenance", async () => {
    mode = "ok";
    const {runner, o, regs} = await withApprovedPlates();
    const step = await runner.next();
    assert.deepEqual([step.action, step.item, step.attempt, step.canary], ["send", VEH, 1, false]);
    const before = seen.length;
    const r = await runner.send();
    assert.equal(r.outcome, "accepted");
    assert.equal(seen.length, before + 1);
    const req = seen[seen.length - 1];
    const frozen = JSON.parse(readFileSync(PROMPTS, "utf8")).items.find((i) => i.id === VEH);
    const m = JSON.parse(readFileSync(MANIFEST, "utf8")).vehicle_images.find((v) => v.id === VEH);
    const plateSha = regs.plates.infiniti["3x2"].sha256;
    assert.equal(req.url, "/v1/images/edits"); assert.equal(req.body.prompt, frozen.prompt); assert.equal(req.body.size, "1920x1280");
    assert.equal(req.body.images.length, 1);
    assert.equal(req.body.images[0].image_url, "data:image/png;base64," + Buffer.from(await regs.readReference(plateSha)).toString("base64"));
    const events = runner.events().map((e) => e.event);
    const started = events.filter((e) => e.type === "attempt-started").at(-1), attempt = events.at(-1);
    assert.deepEqual([started.item, started.attempt, attempt.type, attempt.item, attempt.outcome, attempt.webp_sha256, attempt.image], [VEH, 1, "attempt", VEH, "accepted", r.webp_sha256, r.webp_sha256]);
    const prov = JSON.parse(readFileSync(path.join(o.outDir, r.webp_sha256 + ".provenance.json"), "utf8"));
    const cfg = syntheticConfigurationSha(m.spec.vin);
    assert.deepEqual([prov.kind, prov.item, prov.attempt, prov.reference_sha256, prov.prompt_sha256, prov.webp_sha256, prov.request_sha256],
      ["vehicle", VEH, 1, plateSha, frozen.prompt_sha256, r.webp_sha256, started.request_sha256]);
    assert.deepEqual(prov.lineage, {backgroundSha: plateSha, compositionSha: compositionsFromMigration()["RI-01"], configurationSha: cfg, vehicleSourceSha: m.spec.evidence_document_sha256});
    const rc = JSON.parse(prov.p_provider_receipt);
    assert.deepEqual([rc.v, rc.rid, rc.png, rc.req], [2, r.request_id, r.provider_png_sha256, started.request_sha256]);
    assert.ok(existsSync(path.join(o.outDir, r.provider_png_sha256 + ".png")));
    assert.equal(runner.verifyLog().ok, true);
    const after = await runner.next();
    assert.equal(after.action, "wait"); assert.match(after.reason, /certification|reconciliation/);
  });

  await t("a vehicle send is refused when the plates registry lacks the approved plate, before any log entry or request", async () => {
    const before = seen.length;
    const {runner} = await withApprovedPlates({vehicles: vehicleRegs()}, {skip3x2: true});
    const n0 = runner.events().length, hold = seen.length;
    await assert.rejects(runner.send(), /3x2 plate does not derive from the approved straight-on plate/);
    assert.equal(runner.events().length, n0); assert.equal(seen.length, hold);
    const stale = await withApprovedPlates({vehicles: vehicleRegs()});
    stale.regs.plates.infiniti.master = {sha256: "0".repeat(64)};
    await assert.rejects(stale.runner.send(), /master plate is not the approved straight-on plate/);
    const unregistered = await withApprovedPlates({vehicles: vehicleRegs()}, {noRegister: true});
    await assert.rejects(unregistered.runner.send(), /master plate is not the approved straight-on plate/);
    const wrongBytes = await withApprovedPlates({vehicles: vehicleRegs()});
    wrongBytes.regs.readReference = async () => new Uint8Array([1, 2, 3]);
    await assert.rejects(wrongBytes.runner.send(), /does not match the approved straight-on plate's pixels/);
    const shifted = await withApprovedPlates({vehicles: vehicleRegs()});
    const master = await shifted.regs.readReference(shifted.regs.plates.infiniti.master.sha256);
    const meta = await sharp(master).metadata();
    const off = new Uint8Array(await sharp(master).extract({left: 0, top: 80, width: meta.width, height: meta.height - 160}).linear(1, 1).png().toBuffer());
    const prior = shifted.regs.readReference;
    shifted.regs.plates.infiniti["3x2"] = {sha256: sha(off), derived_from: shifted.regs.plates.infiniti.master.sha256};
    shifted.regs.readReference = async (d) => d === sha(off) ? off : prior(d);
    const beforeShifted = seen.length;
    await assert.rejects(shifted.runner.send(), /does not match the approved straight-on plate's pixels/);
    assert.equal(seen.length, beforeShifted);
    assert.ok(before < hold);
  });

  await t("a vehicle send is refused for an unknown configuration, a missing registry, and a plan that does not hold the vehicle", async () => {
    const m = JSON.parse(readFileSync(MANIFEST, "utf8")).vehicle_images.find((v) => v.id === VEH);
    const {[syntheticConfigurationSha(m.spec.vin)]: _drop, ...without} = vconf;
    const unknown = await withApprovedPlates({vehicles: vehicleRegs({configurations: without})});
    const none = await withApprovedPlates({vehicles: undefined});
    const n0 = unknown.runner.events().length, hold = seen.length;
    await assert.rejects(unknown.runner.send(), /configurations registry disagrees with the manifest/);
    assert.equal(unknown.runner.events().length, n0); assert.equal(seen.length, hold);
    const unregisteredManifest = path.join(tmp, "manifest-without-configurations.json");
    writeFileSync(unregisteredManifest, JSON.stringify({...JSON.parse(readFileSync(TEST_MANIFEST, "utf8")), registered_configurations: {}}));
    const noReg = await withApprovedPlates({manifestPath: unregisteredManifest});
    const holdNoReg = seen.length;
    await assert.rejects(noReg.runner.send(), /not registered in the manifest/);
    assert.equal(seen.length, holdNoReg);
    await assert.rejects(none.runner.send(), /vehicle items need the vehicle registries/);
    const notInPlan = authorized({vehicles: vehicleRegs(), controller: () => ({action: "send", item: "vehicle-qx60-signature-9x9", attempt: 1, canary: false})});
    await assert.rejects(notInPlan.runner.send(), /item is not in the batch plan/);
    assert.equal(seen.length, holdNoReg);
  });

  await t("the vehicle registries load from files: plates by relative path, configurations, and the migration's compositions by default", async () => {
    const dir = path.join(tmp, "registries");
    const reg = {};
    for (const [oem, byRatio] of Object.entries(vfx.plates)) {
      reg[oem] = {};
      for (const [ratio, {sha256: d}] of Object.entries(byRatio)) { mkdirSync(dir, {recursive: true}); writeFileSync(path.join(dir, d + ".png"), vfx.bytes.get(d)); reg[oem][ratio] = {sha256: d, path: d + ".png"}; }
    }
    writeFileSync(path.join(dir, "plates.json"), JSON.stringify(reg)); writeFileSync(path.join(dir, "configurations.json"), JSON.stringify(vconf));
    const r = loadVehicleRegistries({plates: path.join(dir, "plates.json"), configurations: path.join(dir, "configurations.json")});
    assert.deepEqual(r.compositions, compositionsFromMigration()); assert.deepEqual(r.configurations, vconf);
    const d = vfx.plates.infiniti["3x2"].sha256;
    assert.equal(sha(await r.readReference(d)), d);
    await assert.rejects(r.readReference("0".repeat(64)), /not in the plates registry/);
    assert.throws(() => loadVehicleRegistries({plates: path.join(dir, "plates.json")}), /--plates and --configurations/);
  });

  await t("the CLI requires an explicit --log", async () => {
    for (const cmd of ["next", "record", "send", "verify-log"]) await assert.rejects(main([cmd, "--oem", OEM]), /--log is required/);
    for (const cmd of ["next", "record", "send"]) await assert.rejects(main([cmd, "--oem", OEM, "--log", path.join(work, "cli.jsonl")]), /--plan is required/);
  });

  await t("a quota answer records the attempt as uncertain and an emergency stop by the system", async () => {
    mode = "quota";
    const {runner} = authorized();
    const r = await runner.send();
    mode = "ok";
    assert.equal(r.outcome, "uncertain"); assert.equal(r.billed_cents, null);
    const evs = runner.events();
    assert.deepEqual(evs.slice(-2).map((e) => [e.actor, e.event.type]), [["plate-runner", "attempt"], ["system", "emergency-stop"]]);
    assert.equal(evs.at(-1).event.reason, "provider quota or billing limit");
    const step = await runner.next();
    assert.equal(step.action, "stop"); assert.match(step.reason, /emergency stop/);
  });

  await t("an emergency stop recorded while another send holds the lock is not lost and blocks sends", async () => {
    const before = seen.length;
    const {runner, o} = authorized();
    writeFileSync(o.logPath + ".lock", "other");
    const pending = runner.record("emergency-stop", "Ken", {reason: "drill"});
    assert.equal(pending.pending, true);
    assert.ok(existsSync(o.logPath + ".STOP"));
    assert.equal((await runner.next()).action, "stop");
    unlinkSync(o.logPath + ".lock");
    await assert.rejects(runner.send(), /controller says stop: emergency stop: drill/);
    assert.ok(!existsSync(o.logPath + ".STOP"));
    const last = runner.events().at(-1);
    assert.deepEqual([last.actor, last.event.type, last.event.reason], ["Ken", "emergency-stop", "drill"]);
    assert.equal(runner.verifyLog().ok, true);
    assert.equal(seen.length, before);
    const direct = authorized();
    const e = direct.runner.record("emergency-stop", "Ken", {reason: "now"});
    assert.equal(e.event.reason, "now"); assert.ok(!existsSync(direct.o.logPath + ".STOP"));
  });
  await t("the real input verifier refuses a plan whose items still hold, and a resealed plan with inflated totals", async () => {
    const {pythonInputsVerifier} = await import("./pilot-plate-runner.mjs");
    const verify = pythonInputsVerifier();
    const committed = verify({manifestPath: MANIFEST, promptsPath: PROMPTS, planPath, oem: OEM});
    assert.equal(committed.ok, false); assert.match(committed.reason, /still has open holds/);
    const inflated = JSON.parse(readFileSync(planPath, "utf8"));
    inflated.totals.plate.max_total_cents = 100000;
    const {plan_sha256, ...body} = inflated;
    inflated.plan_sha256 = planDigest({...body, plan_sha256});
    const bad = path.join(work, "inflated-plan.json");
    writeFileSync(bad, JSON.stringify(inflated));
    const v = verify({manifestPath: MANIFEST, promptsPath: PROMPTS, planPath: bad, oem: OEM});
    assert.equal(v.ok, false);
    const before = seen.length;
    const {runner} = fresh({planPath: bad, verifyInputs: verify});
    await assert.rejects(runner.send(), /pilot inputs refused: .*/);
    assert.throws(() => runner.record("authorize", "Ken", AUTH), /pilot inputs refused/);
    assert.equal(seen.length, before);
    const edited = fresh({verifyInputs: verify});
    assert.throws(() => edited.runner.record("authorize", "Ken", AUTH), /pilot inputs refused: manifest digest/);
  });

  const calPlan = JSON.parse(execFileSync("python3", ["-c", "import json, pilot_batch_controller as P; print(json.dumps(P.calibration_plan('infiniti', *P.committed_calibration_inputs())))"],
    {cwd: MEDIA, encoding: "utf8"}));
  const calPath = path.join(tmp, "calibration-plan.json");
  writeFileSync(calPath, JSON.stringify(calPlan));
  const CAL = "calibration-infiniti-mp-g01";
  const calSend = (dir) => async () => ({action: "send", item: CAL, attempt: 1, billed_cents: 0, canary: true});
  const writePlan = (name, mutate) => {
    const p = JSON.parse(JSON.stringify(calPlan));
    mutate(p);
    const {plan_sha256, ...body} = p;
    p.plan_sha256 = planDigest({...body, plan_sha256});
    const f = path.join(tmp, name);
    writeFileSync(f, JSON.stringify(p));
    return f;
  };

  await t("calibration: the controller verifies the plan and the runner sends the pinned prompt text-only at 2560x1440", async () => {
    const {runner, o} = fresh({planPath: calPath, controller: calSend(), verifyInputs: () => { throw new Error("pilot verifier must not run for a calibration plan"); }});
    runner.record("authorize", "Ken", AUTH);
    const before = seen.length;
    const r = await runner.send();
    assert.equal(r.outcome, "accepted");
    const req = seen.slice(before);
    assert.equal(req.length, 1);
    assert.equal(req[0].url, "/v1/images/generations");
    assert.equal(req[0].body.size, "2560x1440");
    const freeze = JSON.parse(readFileSync(path.join(MEDIA, "out/infiniti-artwork/mp-g01-g02-freeze-candidate-v1.json"), "utf8"));
    assert.equal(req[0].body.prompt, freeze.prompts["MP-G01"].prompt);
    assert.equal(canonicalDigest(req[0].body.prompt), "f2ec6f4154509c7449ea88b5b2237b32343897a48a5c2876c1a1b8db5a57f8a7");
    const prov = JSON.parse(readFileSync(path.join(o.outDir, r.webp_sha256 + ".provenance.json"), "utf8"));
    assert.equal(prov.kind, "calibration");
    assert.equal(prov.destination, "calibration-private"); assert.equal(prov.device_profile, "calibration-only-mp-ref02-desktop-hidpi"); assert.equal(prov.output_class, "calibration-only"); assert.equal(prov.private, true);
    assert.equal(prov.deliverable, false); assert.equal(prov.counts_toward_coverage, false); assert.equal(prov.reference_sha256, null);
    assert.equal(prov.freeze_candidate_sha256, freeze.freeze_candidate_sha256);
    const ex = JSON.parse(readFileSync(path.join(o.outDir, "calibration-original-exclusions.json"), "utf8"));
    assert.equal(ex.schema, "mp-calibration-original-exclusions-v1");
    assert.deepEqual(ex.entries.map((x) => [x.item, x.webp_sha256, x.provider_png_sha256]), [[CAL, r.webp_sha256, r.provider_png_sha256]]);
    const pyRefusal = execFileSync("python3", ["-c", "import sys; sys.path.insert(0, 'infiniti_artwork'); import calibration_runner as R; "
      + "print(R.registration_refusal(sys.argv[1], [], historical=set(), historical_pixels=set(), exclusion_record=sys.argv[2]))", r.webp_sha256,
      path.join(o.outDir, "calibration-original-exclusions.json")], {cwd: MEDIA, encoding: "utf8", env: {...process.env, PYTHONDONTWRITEBYTECODE: "1"}}).trim();
    assert.match(pyRefusal, /^calibration-original/);
  });

  await t("authorize records the owner, the plan and a window of at most seven days that has not ended", async () => {
    const {runner} = fresh();
    for (const [f, re] of [[{}, /valid_from and valid_until/], [{valid_from: AUTH.valid_from}, /valid_from and valid_until/],
      [{valid_from: "2027-01-05T00:00:00", valid_until: "2027-01-06T00:00:00"}, /with an offset/],
      [{valid_from: "2027-01-05T00:00:00Z", valid_until: "2027-01-12T00:00:01Z"}, /at most seven days/],
      [{valid_from: "2027-01-06T00:00:00Z", valid_until: "2027-01-05T00:00:00Z"}, /at most seven days/],
      [{valid_from: "2027-01-01T00:00:00Z", valid_until: "2027-01-02T00:00:00Z"}, /already ended/]]) {
      assert.throws(() => runner.record("authorize", "Ken", f), re);
    }
    assert.equal(runner.events().length, 0);
    const e = runner.record("authorize", "owner-1", AUTH);
    assert.deepEqual(e.event, {type: "authorize", valid_from: AUTH.valid_from, valid_until: AUTH.valid_until, owner_account_id: "owner-1", plan_sha256: plan.plan_sha256});
    assert.equal(e.actor, "owner-1");
  });

  await t("the controller is given the batch log so it can read the owner authorization", async () => {
    const seenOpts = [];
    const {runner, o} = fresh({controller: async (p, ev, oem, opts) => { seenOpts.push(opts); return {action: "wait", reason: "x"}; }});
    runner.record("authorize", "Ken", AUTH);
    await runner.next();
    assert.deepEqual(seenOpts, [{logPath: o.logPath}]);
  });

  await t("the Python controller is invoked with --log so it can read the batch log", async () => {
    const {pythonController} = await import("./pilot-plate-runner.mjs");
    const echo = path.join(tmp, "echo-argv.py");
    writeFileSync(echo, "import json, sys\nprint(json.dumps(sys.argv[1:]))\n");
    const argv = pythonController({script: echo})(plan, [], OEM, {logPath: path.join(work, "x.jsonl")});
    assert.deepEqual(argv.slice(-2), ["--log", path.resolve(work, "x.jsonl")]);
    assert.ok(!pythonController({script: echo})(plan, [], OEM).includes("--log"));
  });

  await t("calibration: the real controller refuses the real-provider path until all six conditions hold", async () => {
    const {runner} = fresh({planPath: calPath});
    runner.record("authorize", "Ken", AUTH);
    const step = await runner.next();
    assert.equal(step.action, "stop");
    for (const c of ["prompt-final-approval", "v7-owner-authorization", "accounts", "owner-authorization-seven-days", "provider-price-confirmed", "live-switch"])
      assert.match(step.reason, new RegExp(c));
    const before = seen.length;
    await assert.rejects(runner.send(), /controller says stop: real provider refused/);
    assert.equal(seen.length, before);
  });

  await t("calibration: a changed plan is refused by the controller's verifier before anything is sent", async () => {
    const before = seen.length;
    for (const [name, mutate] of [
      ["attempts", (p) => { p.items[0].attempts_allowed = 4; }],
      ["spec", (p) => { p.items[0].spec_sha256 = "0".repeat(64); }],
      ["price", (p) => { p.items[0].cents_per_attempt = 1; }],
      ["extra", (p) => { p.items.push({...p.items[0], id: "calibration-infiniti-mp-g02"}); }],
      ["model", (p) => { p.price.model = "gpt-image-2.6-sunburst"; }],
    ]) {
      const {runner} = fresh({planPath: writePlan("cal-" + name + ".json", mutate), controller: calSend()});
      assert.throws(() => runner.record("authorize", "Ken", AUTH), /calibration plan refused/, name);
      await assert.rejects(runner.send(), /calibration plan refused/, name);
    }
    assert.equal(seen.length, before);
  });

  await t("calibration: the runner refuses a verdict that does not match the plan, a reference, a bad prompt digest or missing historical digests", async () => {
    const {pythonCalibrationVerifier} = await import("./pilot-plate-runner.mjs");
    const good = pythonCalibrationVerifier()({planPath: calPath, oem: OEM});
    assert.equal(good.ok, true);
    const before = seen.length;
    const cases = [
      [{...good, item: {...good.item, spec_sha256: "1".repeat(64)}}, /not the verified calibration item/],
      [{...good, item: {...good.item, references: [{role: "approved-oem-reference", sha256: "2".repeat(64)}]}}, /no reference image/],
      [{...good, item: {...good.item, prompt: good.item.prompt + " "}}, /prompt digest mismatch/],
      [{...good, item: {...good.item, output_class: "production"}}, /calibration-only/],
      [{ok: false, reason: "no"}, /calibration plan refused: no/],
    ];
    for (const [v, re] of cases) {
      let verdict = good;
      const {runner} = fresh({planPath: calPath, controller: calSend(), calibrationVerifier: () => verdict});
      runner.record("authorize", "Ken", AUTH);
      verdict = v;
      await assert.rejects(runner.send(), re);
    }
    const twoItems = writePlan("cal-two-items.json", (p) => { p.items.push({...p.items[0], id: "calibration-infiniti-mp-g01-copy"}); });
    const two = fresh({planPath: twoItems, controller: calSend(), calibrationVerifier: () => good});
    assert.throws(() => two.runner.record("authorize", "Ken", AUTH), /exactly one item/);
    const mismatch = fresh({planPath: calPath, controller: calSend(), calibrationVerifier: () => ({...good, item: {...good.item, spec_sha256: "1".repeat(64)}})});
    assert.throws(() => mismatch.runner.record("authorize", "Ken", AUTH), /not the verified calibration item/);
    await assert.rejects(mismatch.runner.next(), /not the verified calibration item/);
    const hist = fresh({planPath: calPath, controller: calSend(), historicalManifestPath: undefined});
    hist.runner.record("authorize", "Ken", AUTH);
    await assert.rejects(hist.runner.send(), /historical artwork digests unavailable.*calibration refused/);
    assert.equal(seen.length, before);
  });

  await t("calibration: the CLI sends a calibration plan without a reference registry; a plate plan still needs one", async () => {
    const log = path.join(work, "cal-cli.jsonl");
    await assert.rejects(main(["send", "--oem", OEM, "--log", log, "--plan", calPath], {ALX_SHARP_MODULE: sharpSpec}), /OPENAI_API_KEY is required/);
    await assert.rejects(main(["send", "--oem", OEM, "--log", log, "--plan", planPath], {ALX_SHARP_MODULE: sharpSpec}), /--references is required/);
  });

  await t("calibration: a send is refused while any existing calibration output is missing from the exclusion record", async () => {
    const {calibrationExclusionProblems} = await import("./pilot-plate-runner.mjs");
    const {runner, o} = fresh({planPath: calPath, controller: calSend()});
    runner.record("authorize", "Ken", AUTH);
    mkdirSync(o.outDir, {recursive: true});
    writeFileSync(path.join(o.outDir, "x.provenance.json"), JSON.stringify({kind: "calibration", webp_sha256: "a".repeat(64), provider_png_sha256: "b".repeat(64)}));
    assert.match(calibrationExclusionProblems(o.outDir)[0], /missing or unreadable/);
    const before = seen.length;
    await assert.rejects(runner.send(), /calibration exclusion record incomplete/);
    writeFileSync(path.join(o.outDir, "calibration-original-exclusions.json"), JSON.stringify({schema: "mp-calibration-original-exclusions-v1",
      entries: [{webp_sha256: "a".repeat(64), provider_png_sha256: "c".repeat(64)}]}));
    assert.match(calibrationExclusionProblems(o.outDir)[0], /not in the exclusion record/);
    await assert.rejects(runner.send(), /calibration exclusion record incomplete/);
    assert.equal(seen.length, before);
    writeFileSync(path.join(o.outDir, "calibration-original-exclusions.json"), JSON.stringify({schema: "mp-calibration-original-exclusions-v1",
      entries: [{webp_sha256: "a".repeat(64), provider_png_sha256: "b".repeat(64)}]}));
    assert.deepEqual(calibrationExclusionProblems(o.outDir), []);
    assert.equal((await runner.send()).outcome, "accepted");
    assert.deepEqual(calibrationExclusionProblems(o.outDir), []);
    const ex = JSON.parse(readFileSync(path.join(o.outDir, "calibration-original-exclusions.json"), "utf8"));
    assert.equal(ex.entries.length, 2);
    writeFileSync(path.join(o.outDir, "orphan.png"), Buffer.from("not listed"));
    assert.match(calibrationExclusionProblems(o.outDir)[0], /image orphan.png/);
    unlinkSync(path.join(o.outDir, "orphan.png"));
    mkdirSync(path.join(o.outDir, "sub", "deeper"), {recursive: true});
    writeFileSync(path.join(o.outDir, "sub", "deeper", "nested.webp"), Buffer.from("nested, not listed"));
    assert.match(calibrationExclusionProblems(o.outDir)[0], /nested\.webp/);
    unlinkSync(path.join(o.outDir, "sub", "deeper", "nested.webp"));
    const {symlinkSync} = await import("node:fs");
    symlinkSync(path.join(tmp, "ref.bin"), path.join(o.outDir, "link.png"));
    assert.match(calibrationExclusionProblems(o.outDir)[0], /symlinks are not allowed in a calibration directory: link\.png/);
    unlinkSync(path.join(o.outDir, "link.png"));
    writeFileSync(path.join(o.outDir, "orphan.png"), Buffer.from("not listed"));
    unlinkSync(path.join(o.outDir, "orphan.png"));
    writeFileSync(path.join(o.outDir, "z.provenance.json"), "[1]");
    assert.match(calibrationExclusionProblems(o.outDir)[0], /provenance is not an object/);
    unlinkSync(path.join(o.outDir, "z.provenance.json"));
    const keep = readFileSync(path.join(o.outDir, "calibration-original-exclusions.json"), "utf8");
    writeFileSync(path.join(o.outDir, "calibration-original-exclusions.json"), JSON.stringify({...ex, entries: [...ex.entries, {webp_sha256: "a".repeat(64)}]}));
    assert.match(calibrationExclusionProblems(o.outDir)[0], /missing or unreadable/, "an entry without its PNG digest");
    writeFileSync(path.join(o.outDir, "calibration-original-exclusions.json"), keep);
    assert.deepEqual(calibrationExclusionProblems(o.outDir), []);
  });

  await t("calibration: a refused attempt's billed PNG is listed in the exclusion record before it is written", async () => {
    const {calibrationExclusionProblems} = await import("./pilot-plate-runner.mjs");
    mode = "overcharge";
    try {
      const {runner, o} = fresh({planPath: calPath, controller: calSend()});
      runner.record("authorize", "Ken", AUTH);
      const r = await runner.send();
      assert.notEqual(r.outcome, "accepted");
      assert.ok(r.provider_png_sha256);
      const ex = JSON.parse(readFileSync(path.join(o.outDir, "calibration-original-exclusions.json"), "utf8"));
      assert.deepEqual(ex.entries.map((e) => [e.webp_sha256, e.provider_png_sha256, e.refused]), [[null, r.provider_png_sha256, true]]);
      assert.ok(existsSync(path.join(o.outDir, r.provider_png_sha256 + ".png")));
      assert.deepEqual(calibrationExclusionProblems(o.outDir), []);
    } finally { mode = "ok"; }
  });

  await t("calibration: the exclusion entry is on disk before any image byte is written", async () => {
    const webp = await sharpToLosslessWebp(sharp)(png25);
    const webpSha = sha(webp.webp);
    const {runner, o} = fresh({planPath: calPath, controller: calSend()});
    runner.record("authorize", "Ken", AUTH);
    mkdirSync(path.join(o.outDir, webpSha + ".webp"), {recursive: true});
    await assert.rejects(runner.send());
    const ex = JSON.parse(readFileSync(path.join(o.outDir, "calibration-original-exclusions.json"), "utf8"));
    assert.deepEqual(ex.entries.map((e) => e.webp_sha256), [webpSha]);
    assert.ok(!existsSync(path.join(o.outDir, sha(png25) + ".png")), "no image byte was written after the failed write");
  });

  await t("calibration: an answer of another size is never accepted", async () => {
    calibrationAnswerSize = "other";
    try {
      const {runner} = fresh({planPath: calPath, controller: calSend()});
      runner.record("authorize", "Ken", AUTH);
      const r = await runner.send();
      assert.notEqual(r.outcome, "accepted");
    } finally { calibrationAnswerSize = "2560x1440"; }
  });

} finally {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(tmp, {recursive: true, force: true});
}
console.log(n + " pilot plate runner cases passed (loopback only, no real dispatch)");
