import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {appendLogEntry, canonicalDigest, createPlateRunner, sharpToLosslessWebp} from "./pilot-plate-runner.mjs";
import {createOpenAISend, createOpenAISendForTest} from "./openai-transport.mjs";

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
const refBytes = Buffer.from("authorized-architecture-reference-bytes-0123456789");
const refPath = path.join(tmp, "ref.bin");
writeFileSync(refPath, refBytes);
const registry = {[OEM]: {path: refPath, sha256: sha(refBytes)}};

const raw = Buffer.alloc(1920 * 1440 * 3);
for (let i = 0; i < raw.length; i++) raw[i] = (((i / 3 | 0) % 1920) * 255 / 1920 + (i % 3) * 40) & 255;
const png = new Uint8Array(await sharp(raw, {raw: {width: 1920, height: 1440, channels: 3}}).png().toBuffer());
const usage = {input_tokens: 1200, output_tokens: 6000, input_tokens_details: {image_tokens: 1000, text_tokens: 200}};
const okBody = {model: MODEL, data: [{b64_json: Buffer.from(png).toString("base64")}], usage};

let mode = "ok";
const seen = [];
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    seen.push({url: req.url, body: JSON.parse(Buffer.concat(chunks).toString("utf8"))});
    if (mode === "hang") return;
    res.writeHead(200, {"content-type": "application/json", "x-request-id": "req_plate_" + seen.length});
    res.end(JSON.stringify(okBody));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = "http://127.0.0.1:" + server.address().port;
const testSend = (timeoutMs = 10000) => createOpenAISendForTest({fetchImpl: fetch, baseUrl: base, apiKey: "sk-test-key", enabled: true, timeoutMs});

let clock = Date.parse("2027-01-05T10:00:00Z");
const now = () => new Date(clock += 1000);
let caseNo = 0;
const fresh = (over = {}) => {
  const dir = path.join(work, "c" + ++caseNo);
  const o = {oem: OEM, logPath: path.join(dir, "log.jsonl"), planPath, manifestPath: MANIFEST, promptsPath: PROMPTS, referenceRegistry: registry,
    outDir: path.join(dir, "out"), send: testSend(), toLosslessWebp: sharpToLosslessWebp(sharp), now, readiness: () => ({ready: true, blockers: []}), ...over};
  return {runner: createPlateRunner(o), o, dir};
};
const lines = (o) => readFileSync(o.logPath, "utf8").trimEnd().split("\n");
const types = (runner) => runner.events().map((e) => e.event.type);
const authorized = (over) => { const f = fresh(over); f.runner.record("authorize", "Ken"); return f; };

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
    runner.record("authorize", "Ken");
    runner.record("emergency-stop", "Ken", {reason: "drill"});
    runner.record("resume", "Ken");
    runner.record("reconciled", "Ken", {day: "2027-01-05", findings: []});
    assert.deepEqual(runner.verifyLog(), {ok: true, events: 4, head_sha256: runner.verifyLog().head_sha256});
    const good = lines(o);
    const check = (mutated, seq) => {
      writeFileSync(o.logPath, mutated.join("\n") + "\n");
      const r = runner.verifyLog();
      assert.equal(r.ok, false); assert.equal(r.bad_seq, seq);
      assert.throws(() => runner.events(), /event log broken/);
    };
    check(good.map((l, i) => i === 1 ? l.replace("Ken", "Eve") : l), 2);
    check(good.map((l, i) => i === 1 ? JSON.stringify({...JSON.parse(l), actor: "Eve"}) : l), 2);
    check([good[0], good[2], good[3]], 2);
    check([good[0], good[2], good[1], good[3]], 2);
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
    runner.record("certified", "Reviewer", {item: CANARY});
    runner.record("reconciled", "Ken", {day: "2027-01-05", findings: ["daily-mismatch"]});
    assert.deepEqual(types(runner), ["certified", "reconciled"]);
  });

  await t("send is refused when the controller says wait, and for vehicles; no HTTP either way", async () => {
    const before = seen.length;
    const {runner} = fresh();
    await assert.rejects(runner.send(), /controller says wait: .*not authorized/);
    const {runner: veh} = authorized({controller: () => ({action: "send", item: "vehicle-qx60-signature-4x3", attempt: 1, canary: false})});
    await assert.rejects(veh.send(), /vehicle items are out of scope/);
    assert.equal(seen.length, before);
    assert.deepEqual(types(veh), ["authorize"]);
  });

  await t("next is read-only and reports the controller step", async () => {
    const {runner, o} = fresh();
    assert.equal((await runner.next()).action, "wait");
    runner.record("authorize", "Ken");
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

    const files = readdirSync(o.outDir).sort();
    assert.equal(files.length, 3);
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
    const [, started, attempt] = runner.events().map((e) => e.event);
    assert.deepEqual([started.item, started.attempt, started.dispatch_key], [CANARY, 1, key]);
    assert.match(started.request_sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual([attempt.type, attempt.item, attempt.outcome, attempt.billed_cents, attempt.day, attempt.request_id, attempt.provider_png_sha256, attempt.webp_sha256],
      ["attempt", CANARY, "accepted", r.billed_cents, "2027-01-05", r.request_id, r.provider_png_sha256, r.webp_sha256]);
    assert.equal(runner.verifyLog().ok, true);

    const step = await runner.next();
    assert.equal(step.action, "wait"); assert.match(step.reason, /reviewer certification/);
    const afterNext = seen.length;
    await assert.rejects(runner.send(), /controller says wait: .*certification/);
    runner.record("certified", "Reviewer", {item: CANARY});
    await assert.rejects(runner.send(), /controller says wait: .*Ken's approval/);
    runner.record("approved", "Ken", {item: CANARY});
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
    const resumed = await runner.next();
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
    assert.equal(existsSync(o.outDir) ? readdirSync(o.outDir).length : 0, 0);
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
} finally {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(tmp, {recursive: true, force: true});
}
console.log(n + " pilot plate runner cases passed (loopback only, no real dispatch)");
