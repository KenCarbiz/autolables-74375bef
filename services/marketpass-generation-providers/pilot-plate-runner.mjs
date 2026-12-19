// Operator plate runner (E2a): executes exactly the step the batch controller
// permits, one attempt at a time, and records everything in a hash-chained
// JSONL log. A calibration plan (one pinned private MP-G01 item) is verified by
// the controller against the committed freeze candidate instead of the pilot
// manifest, and is sent text-only at its pinned canvas. It writes nothing to any database. Real dispatch stays impossible:
// the CLI builds `send` with createOpenAISend, which throws while
// REAL_DISPATCH_ENABLED is false, before any HTTP request is made.
import {createHash} from "node:crypto";
import {closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync, writeSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";
import {buildRequest, pilotReadiness} from "./openai-image-provider.mjs";
import {createOpenAIProviderPort} from "./openai-worker-port.mjs";
import {prepareDispatch} from "../marketpass-media-storage/generation-provider-adapter.mjs";
import {loadHistoricalDigests} from "../marketpass-media-storage/historical-digest-gate.mjs";
import {bindVehicleItem, createVehicleComposer} from "./vehicle-job-binding.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONTROLLER = path.resolve(HERE, "../../scripts/marketpass-media/pilot_batch_controller.py");
const INPUT_VERIFIER = path.resolve(HERE, "../../scripts/marketpass-media/verify_pilot_inputs.py");
const HISTORICAL_PIN = path.resolve(HERE, "../../scripts/marketpass-media/artwork-repository-pin.json");
const PLAN_SCHEMA = "mp-generation-batch-plan-v1";
const STOP_REASON_QUOTA = "provider quota or billing limit";
const SHA = /^[a-f0-9]{64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ZERO = "0".repeat(64);
const DEVICE_PROFILE = "inventory-oem-signature-4x3";
const GATE_MESSAGE = "OpenAI real dispatch is disabled in this build";
const DECISIONS = new Set(["certified", "approved", "rejected"]);
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;
const MAX_AUTHORIZATION_MS = 7 * 24 * 3600 * 1000;
export const CALIBRATION_DESTINATION = "calibration-private";
export const CALIBRATION_EXCLUSIONS_FILE = "calibration-original-exclusions.json";
const RECORDABLE = new Set(["authorize", "certified", "approved", "rejected", "reconciled", "emergency-stop", "resume", "attempt-resolved"]);

const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const refusal = (message) => Object.assign(new Error(message), {name: "PlateRunnerRefusal"});

// Same bytes as Python's json.dumps(sort_keys=True, ensure_ascii=True,
// separators=(",", ":"), allow_nan=False). Integers, strings, booleans, null,
// arrays and objects match exactly; a float that Python prints with a trailing
// ".0" or in exponent form would differ, and none occurs in the digested data.
export function canonicalJson(v) {
  if (v === null || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new RangeError("non-finite number");
    return JSON.stringify(v);
  }
  if (typeof v === "string") return JSON.stringify(v).replace(/[\u0080-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  if (Array.isArray(v)) return "[" + v.map(canonicalJson).join(",") + "]";
  if (typeof v === "object") {
    return "{" + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => canonicalJson(k) + ":" + canonicalJson(v[k])).join(",") + "}";
  }
  throw new TypeError("not JSON data");
}
export const canonicalDigest = (v) => sha256(Buffer.from(canonicalJson(v), "ascii"));

const entryHash = ({seq, at, actor, event, prev_sha256}) => canonicalDigest({seq, at, actor, event, prev_sha256});

export function parseLog(text) {
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const entries = [];
  let prev = ZERO;
  for (let i = 0; i < lines.length; i++) {
    const seq = i + 1;
    const bad = (reason) => Object.assign(new Error(`event log broken at seq ${seq}: ${reason}`), {name: "PlateRunnerLogError", seq});
    let e;
    try { e = JSON.parse(lines[i]); } catch { throw bad("not valid JSON"); }
    if (!e || typeof e !== "object" || Array.isArray(e)) throw bad("not an object");
    if (Object.keys(e).sort().join() !== "actor,at,event,prev_sha256,seq,sha256") throw bad("unexpected fields");
    if (e.seq !== seq) throw bad("sequence number out of order");
    if (e.prev_sha256 !== prev) throw bad("previous hash does not match");
    if (typeof e.at !== "string" || typeof e.actor !== "string" || !e.event || typeof e.event !== "object" || typeof e.event.type !== "string") throw bad("malformed entry");
    if (e.sha256 !== entryHash(e)) throw bad("entry was edited");
    prev = e.sha256;
    entries.push(e);
  }
  return {entries, head: prev};
}

// Every accepted calibration original's digests join a persistent exclusion record next to the private outputs;
// calibration_runner.registration_refusal reads it, so none is ever registered as a destination asset.
export function recordCalibrationExclusion(outDir, entry) {
  const file = path.join(outDir, CALIBRATION_EXCLUSIONS_FILE);
  const doc = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {schema: "mp-calibration-original-exclusions-v1", entries: []};
  if (doc.schema !== "mp-calibration-original-exclusions-v1" || !Array.isArray(doc.entries)) throw refusal("calibration exclusion record is malformed");
  doc.entries.push(entry);
  const tmp = file + ".tmp";
  writeFileSync(tmp, JSON.stringify(doc, null, 1) + "\n");
  const fd = openSync(tmp, "r"); try { fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
  fsyncDirectory(outDir);
}

// Wherever calibration outputs exist the exclusion record must name every one of them: each calibration
// provenance's digests and the bytes of every image in the directory tree (calibration_runner.
// calibration_dir_problems is the same rule in Python). The runner checks its own --out only, so every
// calibration send uses the same private output directory.
export function calibrationExclusionProblems(outDir) {
  if (!existsSync(outDir)) return [];
  const files = readdirSync(outDir, {recursive: true}).map(String).sort();
  const links = files.filter((f) => lstatSync(path.join(outDir, f)).isSymbolicLink());
  if (links.length) return ["symlinks are not allowed in a calibration directory: " + links.join(", ")];
  const cal = [];
  for (const f of files.filter((x) => x.endsWith(".provenance.json"))) {
    let doc;
    try { doc = JSON.parse(readFileSync(path.join(outDir, f), "utf8")); } catch { return [f + ": unreadable provenance"]; }
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) return [f + ": provenance is not an object"];
    if (doc.kind === "calibration") cal.push(doc);
  }
  const images = files.filter((x) => /\.(png|webp)$/i.test(x) && lstatSync(path.join(outDir, x)).isFile()).map((f) => [f, sha256(readFileSync(path.join(outDir, f)))]);
  if (!cal.length && !images.length) return [];
  let listed;
  try {
    const rec = JSON.parse(readFileSync(path.join(outDir, CALIBRATION_EXCLUSIONS_FILE), "utf8"));
    if (rec.schema !== "mp-calibration-original-exclusions-v1" || !Array.isArray(rec.entries)) throw new Error("schema");
    listed = new Set();
    for (const e of rec.entries) {
      if (!e || typeof e !== "object" || !SHA.test(e.provider_png_sha256 ?? "")) throw new Error("entry");
      if (!(e.refused === true && e.webp_sha256 === null) && !SHA.test(e.webp_sha256 ?? "")) throw new Error("entry");
      listed.add(e.provider_png_sha256);
      if (e.webp_sha256) listed.add(e.webp_sha256);
    }
  } catch { return ["calibration outputs exist but their exclusion record is missing or unreadable"]; }
  return [
    ...cal.filter((c) => !listed.has(c.webp_sha256) || !listed.has(c.provider_png_sha256)).map((c) => `calibration output ${String(c.webp_sha256).slice(0, 12)} is not in the exclusion record`),
    ...images.filter(([, d]) => !listed.has(d)).map(([f, d]) => `image ${f} (${d.slice(0, 12)}) is not in the exclusion record`),
  ];
}

export function loadLog(logPath) {
  return existsSync(logPath) ? parseLog(readFileSync(logPath, "utf8")) : {entries: [], head: ZERO};
}

export function appendLogEntry(logPath, actor, event, at = new Date()) {
  const {entries, head} = loadLog(logPath);
  const body = {seq: entries.length + 1, at: at.toISOString(), actor, event, prev_sha256: head};
  const entry = {...body, sha256: entryHash(body)};
  const dir = path.dirname(path.resolve(logPath));
  mkdirSync(dir, {recursive: true});
  const created = !existsSync(logPath);
  const fd = openSync(logPath, "a");
  try { writeSync(fd, JSON.stringify(entry) + "\n"); fsyncSync(fd); } finally { closeSync(fd); }
  if (created) fsyncDirectory(dir);
  return entry;
}

function fsyncDirectory(dir) {
  const fd = openSync(dir, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

// Plan digest and dispatch keys exactly as generation_batch_plan.plan derives them.
export function planDigest(plan) {
  const {plan_sha256, ...body} = plan;
  return canonicalDigest(body);
}
export function deriveDispatchKeys(item) {
  const itemKey = canonicalDigest([PLAN_SCHEMA, item.authorization_id, item.kind, item.id, item.spec_sha256]);
  return Array.from({length: item.attempts_allowed}, (_, i) => canonicalDigest([itemKey, i + 1]));
}

function unresolvedAttempts(entries) {
  const open = new Map();
  for (const {event: ev, at} of entries) {
    if (ev.type === "attempt-started") open.set(ev.dispatch_key, {item: ev.item, attempt: ev.attempt, dispatch_key: ev.dispatch_key, day: at.slice(0, 10)});
    else if (ev.type === "attempt" || ev.type === "attempt-resolved") open.delete(ev.dispatch_key);
  }
  return [...open.values()];
}

function controllerEvents(entries) {
  const out = [];
  for (const {event: ev, actor} of entries) {
    if (ev.type === "attempt-started" || ev.type === "genesis") continue;
    if (ev.type === "attempt-resolved") out.push({type: "attempt", item: ev.item, outcome: "uncertain", billed_cents: null, day: ev.day, dispatch_key: ev.dispatch_key, actor});
    else out.push({...ev, actor});
  }
  return out;
}

export function pythonController({python = "python3", script = CONTROLLER} = {}) {
  return (plan, events, oem, {logPath} = {}) => {
    const dir = mkdtempSync(path.join(tmpdir(), "plate-runner-"));
    try {
      writeFileSync(path.join(dir, "plan.json"), JSON.stringify(plan));
      writeFileSync(path.join(dir, "events.json"), JSON.stringify(events));
      const out = execFileSync(python, ["-I", script, "--plan", path.join(dir, "plan.json"), "--events", path.join(dir, "events.json"), "--oem", oem,
        ...(logPath ? ["--log", path.resolve(logPath)] : [])],
        {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
      return JSON.parse(out);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  };
}

// The manifest, prompts and plan digests are Python canonical JSON (floats print
// as Python prints them), so they are verified by the Python that made them.
// The calibration plan and its single item are recomputed by the controller
// from the committed freeze candidate, prompt draft and runbook plan.
export function pythonCalibrationVerifier({python = "python3", script = CONTROLLER} = {}) {
  return ({planPath, oem}) => {
    let out;
    try {
      out = execFileSync(python, ["-I", script, "--verify-calibration", "--plan", planPath, "--oem", oem], {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
    } catch (e) {
      out = e.stdout ?? "";
    }
    try { return JSON.parse(out); } catch { return {ok: false, reason: "calibration verifier gave no answer"}; }
  };
}

export const isCalibrationPlan = (plan) => Array.isArray(plan?.items) && plan.items.some((i) => typeof i?.id === "string" && i.id.startsWith("calibration-"));

export function pythonInputsVerifier({python = "python3", script = INPUT_VERIFIER} = {}) {
  return ({manifestPath, promptsPath, planPath, oem}) => {
    let out;
    try {
      out = execFileSync(python, ["-I", script, "--manifest", manifestPath, "--prompts", promptsPath, "--plan", planPath, "--oem", oem],
        {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
    } catch (e) {
      out = e.stdout ?? "";
    }
    try { return JSON.parse(out); } catch { return {ok: false, reason: "input verifier gave no answer"}; }
  };
}

// A plate entry equals the master (same size) or is it with equal bands
// removed top and bottom (the 3:2 crop of the 4:3 master).
export function sharpCropVerifier(sharp) {
  return async (masterBytes, cropBytes) => {
    const m = await sharp(masterBytes).ensureAlpha().raw().toBuffer({resolveWithObject: true});
    const c = await sharp(cropBytes).ensureAlpha().raw().toBuffer({resolveWithObject: true});
    const {width, height} = m.info;
    if (c.info.width !== width || c.info.height > height || (height - c.info.height) % 2) return false;
    const top = (height - c.info.height) / 2, row = width * 4;
    return Buffer.compare(m.data.subarray(top * row, (top + c.info.height) * row), c.data) === 0;
  };
}

export function sharpToLosslessWebp(sharp) {
  const rgbaSha = async (b) => sha256(await sharp(b).ensureAlpha().raw().toBuffer());
  return async (png) => {
    const webp = new Uint8Array(await sharp(png).webp({lossless: true}).toBuffer());
    return {webp, pngRgbaSha256: await rgbaSha(png), webpRgbaSha256: await rgbaSha(webp)};
  };
}

const LIFECYCLE_MIGRATION = path.resolve(HERE, "../../supabase/migrations/20261214110000_marketpass_generation_lifecycle.sql");
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

// RI-01 and RI-02 composition_sha as seeded in mp_generation_composition_matrix;
// both inventory ratios must carry the same digest.
export function compositionsFromMigration(text = readFileSync(LIFECYCLE_MIGRATION, "utf8")) {
  const out = {};
  for (const code of ["RI-01", "RI-02"]) {
    const found = ["3x2", "4x3"].map((r) => new RegExp("\\('" + code + "','retail-inventory','inventory','straight-on','inventory-oem-signature-" + r + "','[a-z-]+','[a-z]+','([a-f0-9]{64})'\\)").exec(text)?.[1]);
    if (!found[0] || found[0] !== found[1]) throw refusal("composition digest for " + code + " not found in the lifecycle migration");
    out[code] = found[0];
  }
  return out;
}

// files: {plates, configurations, compositions} JSON paths. plates is
// {oem: {"3x2"|"4x3": {sha256, path}}} with paths relative to the file.
export function loadVehicleRegistries({plates, configurations, compositions}) {
  if (!plates || !configurations) throw refusal("--plates and --configurations are required for vehicle items");
  const dir = path.dirname(path.resolve(plates));
  const files = new Map();
  const reg = readJson(plates);
  for (const byRatio of Object.values(reg)) for (const e of Object.values(byRatio)) if (e && typeof e.path === "string" && SHA.test(e.sha256 ?? "")) files.set(e.sha256, path.resolve(dir, e.path));
  // master entries name the approved plate image; ratio entries name it as derived_from
  return {plates: reg, configurations: readJson(configurations), compositions: compositions ? readJson(compositions) : compositionsFromMigration(),
    readReference: async (digest) => { if (!files.has(digest)) throw refusal("plate is not in the plates registry"); return new Uint8Array(readFileSync(files.get(digest))); }};
}
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// References go to the provider labelled image/png, so they must be PNG bytes.
const isPng = (b) => b && b.length > 8 && PNG_MAGIC.every((x, i) => b[i] === x);
const headerOf = (headers, name) => {
  const k = Object.keys(headers ?? {}).find((h) => h.toLowerCase() === name);
  return k === undefined ? null : headers[k];
};

export function createPlateRunner({oem, logPath, planPath, manifestPath, promptsPath, referenceRegistry, outDir, send, toLosslessWebp, now = () => new Date(),
  controller = pythonController(), readiness = pilotReadiness, historicalManifestPath, historicalPin, verifyInputs = pythonInputsVerifier(), vehicles, cropVerifier,
  calibrationVerifier = pythonCalibrationVerifier()}) {
  if (typeof oem !== "string" || !/^[a-z0-9-]+$/.test(oem)) throw new TypeError("oem");
  if (typeof logPath !== "string" || !logPath) throw new TypeError("logPath");
  if (typeof controller !== "function") throw new TypeError("controller");
  const stopPath = logPath + ".STOP";

  const readPlan = () => {
    if (planPath) return readJson(planPath);
    const plan = readJson(manifestPath).batches?.[oem]?.plan;
    if (!plan) throw refusal("no plan for " + oem);
    return plan;
  };

  // The plan file is untrusted: its digest, authorizations, dispatch keys and
  // prices are recomputed from the manifest and the planner's own rules.
  function verifiedCalibrationPlan(plan) {
    if (!planPath) throw refusal("a calibration plan is read from --plan only");
    const v = calibrationVerifier({planPath, oem});
    if (v?.ok !== true) throw refusal("calibration plan refused: " + (v?.reason ?? "no verdict"));
    try {
      if (plan.schema !== PLAN_SCHEMA || plan.dispatch_authorized !== false || !Array.isArray(plan.authorizations)) throw refusal("not a batch plan");
      if (!SHA.test(plan.plan_sha256 ?? "") || planDigest(plan) !== plan.plan_sha256) throw refusal("plan digest does not match its content");
      if (plan.items.length !== 1) throw refusal("a calibration plan holds exactly one item");
      const it = plan.items[0];
      if (it.id !== v.item?.id || it.spec_sha256 !== v.item?.spec_sha256) throw refusal("the plan item is not the verified calibration item");
      const a = plan.authorizations.find((x) => x.id === it.authorization_id && x.kind === it.kind);
      if (!a || it.attempts_allowed !== v.item.max_attempts || it.attempts_allowed > a.max_attempts_per_item) throw refusal("calibration attempts are out of bounds");
      if (canonicalJson(deriveDispatchKeys(it)) !== canonicalJson(it.dispatch_keys)) throw refusal("calibration dispatch keys do not derive from the plan");
      if (!Number.isSafeInteger(it.cents_per_attempt) || it.cents_per_attempt > a.max_per_attempt_cents) throw refusal("calibration price is above its per-attempt cap");
    } catch (e) {
      if (e.name === "PlateRunnerRefusal") throw e;
      throw refusal("batch plan is malformed: " + e.message);
    }
    return {plan, manifest: null, calibration: v.item};
  }

  function verifiedPlan() {
    if (planPath) {
      let candidate;
      try { candidate = readJson(planPath); } catch { throw refusal("plan file is unreadable"); }
      if (isCalibrationPlan(candidate)) return verifiedCalibrationPlan(candidate);
    }
    const checked = verifyInputs({manifestPath, promptsPath, planPath, oem});
    if (checked?.ok !== true) throw refusal("pilot inputs refused: " + (checked?.reason ?? "no verdict"));
    const plan = readPlan();
    const manifest = readJson(manifestPath);
    try {
      if (!plan || plan.schema !== PLAN_SCHEMA || plan.dispatch_authorized !== false || !Array.isArray(plan.items) || !Array.isArray(plan.authorizations)) throw refusal("not a batch plan");
      if (!SHA.test(plan.plan_sha256 ?? "") || planDigest(plan) !== plan.plan_sha256) throw refusal("plan digest does not match its content");
      const auths = manifest.batches?.[oem]?.authorizations;
      if (!Array.isArray(auths) || canonicalJson(plan.authorizations) !== canonicalJson(auths)) throw refusal("plan authorizations differ from the manifest's for " + oem);
      const prices = manifest.price_estimate?.cents_per_attempt;
      for (const it of plan.items) {
        const a = plan.authorizations.find((x) => x.id === it.authorization_id && x.kind === it.kind);
        if (!a) throw refusal(`item ${it.id} names no authorization of the plan`);
        if (!Number.isSafeInteger(it.attempts_allowed) || it.attempts_allowed < 1 || it.attempts_allowed > a.max_attempts_per_item) throw refusal(`item ${it.id} attempts_allowed is out of bounds`);
        if (canonicalJson(deriveDispatchKeys(it)) !== canonicalJson(it.dispatch_keys)) throw refusal(`item ${it.id} dispatch keys do not derive from the plan`);
        const cents = prices?.[it.kind];
        if (!Number.isSafeInteger(cents) || it.cents_per_attempt !== cents) throw refusal(`item ${it.id} price differs from the manifest estimate`);
        if (cents > a.max_per_attempt_cents) throw refusal(`item ${it.id} price is above its authorization's per-attempt cap`);
      }
    } catch (e) {
      if (e.name === "PlateRunnerRefusal") throw e;
      throw refusal("batch plan is malformed: " + e.message);
    }
    return {plan, manifest};
  }

  function checkContext(entries, plan) {
    if (entries.length) {
      const g = entries[0].event;
      if (g.type !== "genesis") throw refusal("log has no genesis entry");
      if (g.oem !== oem || g.plan_sha256 !== plan.plan_sha256) throw refusal("log genesis names another oem or plan");
    }
    const auth = entries.filter((e) => e.event.type === "authorize").at(-1);
    if (auth && auth.event.plan_sha256 !== plan.plan_sha256) throw refusal("the latest authorization covers another plan");
  }

  function append(actor, event, plan) {
    const {entries} = loadLog(logPath);
    if (!entries.length) appendLogEntry(logPath, "plate-runner", {type: "genesis", oem, plan_sha256: (plan ?? verifiedPlan().plan).plan_sha256}, now());
    else if (entries[0].event.type !== "genesis" || entries[0].event.oem !== oem || (plan && entries[0].event.plan_sha256 !== plan.plan_sha256)) throw refusal("log genesis names another oem or plan");
    return appendLogEntry(logPath, actor, event, now());
  }

  // Emergency stop while another send holds the lock: the stop is first written
  // to a STOP file next to the log (no lock), which send and next both check;
  // the chained event is appended by whoever next holds the lock, then the file
  // is removed. A failed append leaves the file, which keeps blocking sends.
  function flushStop() {
    if (!existsSync(stopPath)) return null;
    try {
      const stop = JSON.parse(readFileSync(stopPath, "utf8"));
      const entry = append(stop.actor, stop.event);
      unlinkSync(stopPath);
      return entry;
    } catch { return null; }
  }
  function writeStop(actor, event) {
    mkdirSync(path.dirname(path.resolve(logPath)), {recursive: true});
    let fd;
    try { fd = openSync(stopPath, "wx"); } catch (e) { if (e.code === "EEXIST") return; throw e; }
    try { writeSync(fd, JSON.stringify({actor, event, at: now().toISOString()})); fsyncSync(fd); } finally { closeSync(fd); }
    fsyncDirectory(path.dirname(path.resolve(logPath)));
  }

  function locked(fn) {
    mkdirSync(path.dirname(path.resolve(logPath)), {recursive: true});
    const lock = logPath + ".lock";
    let fd;
    try { fd = openSync(lock, "wx"); } catch (e) {
      if (e.code === "EEXIST") throw Object.assign(refusal("another runner holds the log lock (" + lock + "); if none is running, remove it after checking the log"), {lockHeld: true});
      throw e;
    }
    writeSync(fd, String(process.pid));
    const release = () => { closeSync(fd); unlinkSync(lock); };
    const finish = () => { try { flushStop(); } finally { release(); } };
    let result;
    try { flushStop(); result = fn(); } catch (e) { finish(); throw e; }
    if (result && typeof result.then === "function") return result.finally(finish);
    finish();
    return result;
  }

  async function next() {
    const {plan} = verifiedPlan();
    const {entries} = loadLog(logPath);
    checkContext(entries, plan);
    if (existsSync(stopPath)) return {action: "stop", reason: "emergency stop pending: " + stopPath};
    const step = await controller(plan, controllerEvents(entries), oem, {logPath});
    const unresolved = unresolvedAttempts(entries);
    if (!unresolved.length) return step;
    return {action: "wait", reason: "unresolved attempt: reconcile first", unresolved_attempts: unresolved, controller_step: step};
  }

  function record(type, actor, fields = {}) {
    if (typeof actor !== "string" || !actor.trim() || actor.length > 120) throw refusal("actor is required");
    if (!RECORDABLE.has(type)) throw refusal("only these decisions can be recorded: " + [...RECORDABLE].join(", "));
    const allowed = {authorize: ["valid_from", "valid_until"], certified: ["item", "image"], approved: ["item", "image"], rejected: ["item", "image"], reconciled: ["day", "findings", "settled_uncertain_cents"],
      "emergency-stop": ["reason"], resume: [], "attempt-resolved": ["dispatch_key", "outcome"]}[type];
    for (const k of Object.keys(fields)) if (!allowed.includes(k) && k !== "note") throw refusal(`${type} does not take ${k}`);
    if (fields.note !== undefined && typeof fields.note !== "string") throw refusal("note must be a string");
    const event = {type, ...fields};
    if (type === "emergency-stop" && fields.reason !== undefined && typeof fields.reason !== "string") throw refusal("reason must be a string");
    if (type === "emergency-stop") {
      writeStop(actor.trim(), event);
      try { return locked(() => existsSync(stopPath) ? null : loadLog(logPath).entries.at(-1)) ?? {pending: true, stop_file: stopPath}; }
      catch (e) { if (e.lockHeld) return {pending: true, stop_file: stopPath}; throw e; }
    }
    if (type === "authorize") {
      // Mirrors the hosted mp_generation_authorize record, which stays authoritative at staging.
      const {valid_from: from, valid_until: until} = fields;
      if (!ISO_WITH_OFFSET.test(from ?? "") || !ISO_WITH_OFFSET.test(until ?? "")) throw refusal("authorize needs valid_from and valid_until as ISO-8601 times with an offset");
      const a = Date.parse(from), b = Date.parse(until);
      if (!(b > a) || b - a > MAX_AUTHORIZATION_MS) throw refusal("an authorization runs at most seven days and ends after it starts");
      if (b <= now().getTime()) throw refusal("the authorization has already ended");
      event.owner_account_id = actor.trim();
    }
    const {plan} = verifiedPlan();
    if (type === "authorize") event.plan_sha256 = plan.plan_sha256;
    if (DECISIONS.has(type)) {
      if (typeof fields.item !== "string" || !plan.items.some((i) => i.id === fields.item)) throw refusal(type + " needs an item of this batch plan");
      if (!SHA.test(fields.image ?? "")) throw refusal(type + " needs the image digest of the item's latest accepted attempt");
    }
    if (type === "reconciled") {
      if (!DAY.test(fields.day ?? "")) throw refusal("reconciled needs day as YYYY-MM-DD");
      if (!Array.isArray(fields.findings)) throw refusal("reconciled needs a findings array");
      if (fields.settled_uncertain_cents !== undefined && !(Number.isSafeInteger(fields.settled_uncertain_cents) && fields.settled_uncertain_cents >= 0)) throw refusal("settled_uncertain_cents must be a non-negative integer");
    }
    return locked(() => {
      const {entries} = loadLog(logPath);
      checkContext(entries, plan);
      if (DECISIONS.has(type)) {
        const accepted = entries.filter((e) => e.event.type === "attempt" && e.event.item === fields.item && e.event.outcome === "accepted").at(-1);
        if (!accepted) throw refusal(type + " needs an accepted attempt of the item");
        if (accepted.event.image !== fields.image) throw refusal(type + " names an image that is not the latest accepted attempt's");
      }
      if (type === "attempt-resolved") {
        if (fields.outcome !== "uncertain") throw refusal("an unresolved attempt can only be closed as uncertain");
        const started = unresolvedAttempts(entries).find((u) => u.dispatch_key === fields.dispatch_key);
        if (!started) throw refusal("no unresolved attempt with that dispatch key");
        return append(actor.trim(), {...event, item: started.item, day: started.day}, plan);
      }
      return append(actor.trim(), event, plan);
    });
  }

  function verifyLog() {
    try {
      const {entries, head} = loadLog(logPath);
      return {ok: true, events: entries.length, head_sha256: head};
    } catch (e) {
      if (e.name === "PlateRunnerLogError") return {ok: false, bad_seq: e.seq, message: e.message};
      throw e;
    }
  }

  function loadHistorical() {
    if (!historicalManifestPath) return {ok: false, reason: "no historical manifest path"};
    try {
      return loadHistoricalDigests(new Uint8Array(readFileSync(historicalManifestPath)), historicalPin ?? readJson(HISTORICAL_PIN));
    } catch { return {ok: false, reason: "historical manifest unreadable"}; }
  }

  function ensureWritable(dir) {
    const probe = path.join(dir, ".writable-" + process.pid + "-" + Date.now());
    try { mkdirSync(dir, {recursive: true}); writeFileSync(probe, "x"); unlinkSync(probe); }
    catch { throw refusal("output directory is not writable: " + dir); }
  }

  function claimDispatch(dir, dispatchKey, info) {
    const marker = path.join(dir, `dispatch-${dispatchKey}.started`);
    let fd;
    try { fd = openSync(marker, "wx"); } catch (e) {
      if (e.code === "EEXIST") throw refusal("dispatch key already started in this output directory");
      throw e;
    }
    try { writeSync(fd, JSON.stringify(info)); fsyncSync(fd); } finally { closeSync(fd); }
    fsyncDirectory(dir);
  }

  // The plate sent with a vehicle must be the straight-on plate this log
  // approved. The registry names that approved image as its master, and the
  // entry for the vehicle's ratio names the master as its source and equals it
  // pixel for pixel (4:3) or its centred crop (3:2).
  async function checkApprovedPlate(entries, ratio) {
    const item = `plate-${oem}-straight-on`;
    const last = entries.filter((e) => ["approved", "rejected"].includes(e.event.type) && e.event.item === item).at(-1);
    if (!last || last.event.type !== "approved") throw refusal("the straight-on plate is not approved in this log");
    const approved = last.event.image;
    const master = vehicles.plates?.[oem]?.master;
    if (master?.sha256 !== approved) throw refusal("the registry's master plate is not the approved straight-on plate");
    const entry = vehicles.plates?.[oem]?.[ratio];
    if (!entry || entry.derived_from !== approved) throw refusal(`the registry's ${ratio} plate does not derive from the approved straight-on plate`);
    let same = false;
    try {
      const [m, c] = await Promise.all([vehicles.readReference(approved), vehicles.readReference(entry.sha256)]);
      if (sha256(m) !== approved || sha256(c) !== entry.sha256) throw new Error("digest");
      if (!isPng(c)) throw new Error("reference is not a PNG");
      same = typeof cropVerifier === "function" && await cropVerifier(m, c) === true;
    } catch { same = false; }
    if (!same) throw refusal(`the registry's ${ratio} plate does not match the approved straight-on plate's pixels`);
  }

  async function sendOne({signal} = {}) {
    if (typeof send !== "function" || typeof toLosslessWebp !== "function") throw new TypeError("send and toLosslessWebp are required");
    if (typeof outDir !== "string" || !outDir) throw refusal("an output directory is required");
    return locked(async () => {
      const {entries} = loadLog(logPath);
      const unresolved = unresolvedAttempts(entries);
      if (unresolved.length) throw refusal("unresolved attempt: reconcile first (" + unresolved.map((u) => u.dispatch_key).join(", ") + ")");
      const {plan, manifest, calibration} = verifiedPlan();
      checkContext(entries, plan);
      if (existsSync(stopPath)) throw refusal("emergency stop pending: " + stopPath);
      const step = await controller(plan, controllerEvents(entries), oem, {logPath});
      if (step?.action !== "send") throw refusal(`controller says ${step?.action}: ${step?.reason ?? "no reason given"}`);
      const planItem = plan.items.find((i) => i.id === step.item);
      if (!planItem) throw refusal("item is not in the batch plan");
      if (planItem.kind !== "plate" && planItem.kind !== "vehicle") throw refusal("unknown item kind " + planItem.kind);
      if (planItem.kind === "vehicle" && !vehicles) throw refusal("vehicle items need the vehicle registries (--plates, --configurations)");

      let prompts, pItem, model;
      if (calibration) {
        if (planItem.id !== calibration.id || planItem.spec_sha256 !== calibration.spec_sha256) throw refusal("the plan item is not the verified calibration item");
        if (typeof calibration.prompt !== "string" || canonicalDigest(calibration.prompt) !== calibration.prompt_sha256) throw refusal("frozen calibration prompt digest mismatch");
        if (calibration.output_class !== "calibration-only" || calibration.private !== true || !Array.isArray(calibration.references) || calibration.references.length)
          throw refusal("a calibration item is private, calibration-only and has no reference image");
        pItem = {prompt: calibration.prompt, prompt_sha256: calibration.prompt_sha256, quality: calibration.quality};
        model = calibration.model;
        if (typeof model !== "string" || plan.price?.model !== model) throw refusal("plan and calibration item name different models");
      } else {
        prompts = readJson(promptsPath);
        const {prompts_sha256: declared, ...body} = prompts;
        if (canonicalDigest(body) !== declared) throw refusal("prompts file digest does not match its content");
        if (prompts.manifest_sha256 !== manifest.manifest_sha256) throw refusal("prompts file was built from another manifest");
        pItem = prompts.items.find((i) => i.id === step.item);
        if (!pItem || pItem.oem !== oem || pItem.kind !== planItem.kind) throw refusal("no frozen " + planItem.kind + " prompt for this item");
        if (typeof pItem.prompt !== "string" || canonicalDigest(pItem.prompt) !== pItem.prompt_sha256) throw refusal("frozen prompt digest mismatch");
        if (pItem.spec_sha256 !== planItem.spec_sha256) throw refusal("prompt and plan describe different specifications");
        model = manifest.price_estimate?.model;
        if (typeof model !== "string" || plan.price?.model !== model) throw refusal("plan and manifest name different models");
      }
      const ready = readiness(model);
      if (ready?.ready !== true) throw refusal("model not ready for the pilot: " + (ready?.blockers ?? ["unknown"]).join(", "));
      const dispatchKey = planItem.dispatch_keys?.[step.attempt - 1];
      if (!Number.isSafeInteger(step.attempt) || step.attempt < 1 || typeof dispatchKey !== "string") throw refusal("no dispatch key for this attempt");
      if (entries.some((e) => e.event.dispatch_key === dispatchKey)) throw refusal("dispatch key already used");

      let spec, prepared, references, request, referenceBytes, plate, masterSpecId, ref, lineage, composer;
      if (calibration) {
        const missing = calibrationExclusionProblems(outDir);
        if (missing.length) throw refusal("calibration exclusion record incomplete: " + missing.join("; "));
        const hist = loadHistorical();
        if (hist.ok !== true) throw refusal("historical artwork digests unavailable (" + hist.reason + "): calibration refused");
        const [width, height] = calibration.canvas ?? [];
        spec = {oem, configurationSha: planItem.spec_sha256, compositionSha: calibration.prompt_sha256, backgroundSha: calibration.shared_specification_sha256,
          cameraFingerprint: calibration.camera_sha256, deviceProfile: "calibration-only-" + calibration.profile, width, height, destination: CALIBRATION_DESTINATION};
        prepared = prepareDispatch({dispatchKey, spec, model}, {provider: "openai", modelRevision: model, maxChargeCents: planItem.cents_per_attempt});
        references = [];
        request = buildRequest(prepared, {model, quality: pItem.quality, prompt: pItem.prompt, references});
        referenceBytes = {};
        ref = {sha256: null};
      } else if (planItem.kind === "plate") {
        plate = manifest.plates?.find((p) => p.id === step.item);
        if (!plate || plate.oem !== oem || plate.spec_sha256 !== planItem.spec_sha256) throw refusal("manifest plate does not match the plan item");
        masterSpecId = `${oem}-inventory-${plate.background_version}-${DEVICE_PROFILE}`;
        if (plate.generate !== masterSpecId) throw refusal("plate is not the 4:3 inventory master");
        const [width, height] = plate.canvas ?? [];
        ref = referenceRegistry?.[oem];
        if (!ref || typeof ref.path !== "string" || !SHA.test(ref.sha256 ?? "")) throw refusal("no authorized architecture reference registered for " + oem);
        let refBytes;
        try { refBytes = new Uint8Array(readFileSync(ref.path)); } catch { throw refusal("registered reference is unreadable"); }
        if (sha256(refBytes) !== ref.sha256) throw refusal("reference bytes do not match their registered digest");
        if (!isPng(refBytes)) throw refusal("the architecture reference must be a PNG");
        const authorizedRefs = manifest.authorized_references?.[oem];
        if (!Array.isArray(authorizedRefs) || !authorizedRefs.includes(ref.sha256)) throw refusal("reference is not listed in manifest.authorized_references for " + oem);
        const hist = loadHistorical();
        if (hist.ok !== true) throw refusal("historical artwork digests unavailable (" + hist.reason + "): references refused");
        if (hist.isHistorical(ref.sha256)) throw refusal("reference is historical artwork");

        spec = {oem, configurationSha: plate.spec_sha256, compositionSha: pItem.prompt_sha256, backgroundSha: ref.sha256,
          cameraFingerprint: canonicalDigest(plate.camera), deviceProfile: DEVICE_PROFILE, width, height, destination: "inventory"};
        prepared = prepareDispatch({dispatchKey, spec, model}, {provider: "openai", modelRevision: model, maxChargeCents: planItem.cents_per_attempt});
        references = [{role: "approved-oem-reference", sha256: ref.sha256}];
        request = buildRequest(prepared, {model, quality: pItem.quality, prompt: pItem.prompt, references});
        referenceBytes = {[ref.sha256]: refBytes};
      } else {
        const item = manifest.vehicle_images?.find((x) => x.id === step.item);
        if (!item || item.oem !== oem || item.spec_sha256 !== planItem.spec_sha256) throw refusal("manifest vehicle image does not match the plan item");
        // The configuration digest comes from the digest-verified manifest's
        // evidence state, never from an operator file; a supplied registry
        // must agree with it.
        const configurationSha = manifest.registered_configurations?.[item.spec?.vin];
        if (!SHA.test(configurationSha ?? "")) throw refusal("configuration for this vehicle is not registered in the manifest");
        const owners = Object.entries(vehicles.configurations ?? {}).filter(([, vin]) => vin === item.spec.vin).map(([digest]) => digest);
        if (owners.length !== 1 || owners[0] !== configurationSha) throw refusal("the configurations registry disagrees with the manifest's registered configuration");
        spec = bindVehicleItem({manifest, prompts, item: step.item, configurationSha});
        const ratio = /-(3x2|4x3)$/.exec(spec.deviceProfile)[1];
        await checkApprovedPlate(entries, ratio);
        const compositionSha = vehicles.compositions?.[spec.compositionCode];
        lineage = {backgroundSha: vehicles.plates?.[oem]?.[ratio]?.sha256 ?? ZERO, compositionSha, configurationSha, vehicleSourceSha: item.spec.evidence_document_sha256};
        composer = createVehicleComposer({manifest, prompts, approvedPromptsSha256: prompts.prompts_sha256, configurations: vehicles.configurations,
          compositions: vehicles.compositions, plates: vehicles.plates, readReference: vehicles.readReference, verifyInputs: () => ({ok: true})});
        const composed = await composer(spec, {dispatchKey, model, lineage});
        prepared = composed.prepared;
        references = composed.references;
        referenceBytes = composed.referenceBytes;
        ref = {sha256: references[0].sha256};
        request = buildRequest(prepared, {model, quality: pItem.quality, prompt: pItem.prompt, references});
      }

      ensureWritable(outDir);
      if (existsSync(stopPath)) throw refusal("emergency stop pending: " + stopPath);
      claimDispatch(outDir, dispatchKey, {item: step.item, attempt: step.attempt, dispatch_key: dispatchKey, at: now().toISOString()});

      let answer = null, thrown = null;
      const port = createOpenAIProviderPort({
        toLosslessWebp,
        compose: composer ? (s, o) => composer(s, o) : async () => ({prepared, quality: pItem.quality, prompt: pItem.prompt, references}),
        send: async (req, opts) => {
          try { answer = await send(req, {...opts, references: referenceBytes}); return answer; }
          catch (e) { thrown = e; throw e; }
        },
      });

      append("plate-runner", {type: "attempt-started", item: step.item, attempt: step.attempt, dispatch_key: dispatchKey, request_sha256: request.providerRequestSha}, plan);
      const abort = signal ?? new AbortController().signal;
      const day = () => now().toISOString().slice(0, 10);
      let result;
      try {
        result = await port.generate({dispatchKey, spec, model, lineage}, {signal: abort});
      } catch (e) {
        const preHttp = thrown && (thrown.transportError === false || thrown.message === GATE_MESSAGE);
        const stop = e.decision === "stop";
        let outcome = preHttp ? "refused" : "uncertain", billed = preHttp ? 0 : null, pngSha = null, detail = String(e.reason ?? e.message ?? e).slice(0, 200);
        // A 200 answer with image bytes was billed even if it is refused: keep the PNG.
        if (e.png instanceof Uint8Array && e.png.length > 0) {
          pngSha = sha256(e.png);
          const cents = Number.isSafeInteger(e.chargeCents) && e.chargeCents >= 0 ? e.chargeCents : null;
          outcome = cents === null ? "uncertain" : "refused";
          billed = cents;
          try {
            if (calibration) recordCalibrationExclusion(outDir, {item: step.item, attempt: step.attempt, webp_sha256: null, provider_png_sha256: pngSha, refused: true,
              recorded_at: now().toISOString()});
            writeFileSync(path.join(outDir, pngSha + ".png"), e.png);
            writeFileSync(path.join(outDir, pngSha + ".refused.json"), JSON.stringify({item: step.item, attempt: step.attempt, dispatch_key: dispatchKey,
              request_id: e.requestId ?? null, usage: e.usage ?? null, billed_cents: cents, refusal: String(e.reason ?? e.message ?? e), provider_png_sha256: pngSha, refused_at: now().toISOString()}, null, 1) + "\n");
          } catch { detail = (detail + "; png not persisted").slice(0, 200); }
        }
        if (stop) { outcome = "uncertain"; billed = null; }
        const ev = {type: "attempt", item: step.item, outcome, billed_cents: billed, day: day(), dispatch_key: dispatchKey,
          request_id: headerOf(answer?.headers, "x-request-id") ?? e.requestId ?? null, provider_png_sha256: pngSha, webp_sha256: null, detail};
        append("plate-runner", ev, plan);
        if (stop) append("system", {type: "emergency-stop", reason: STOP_REASON_QUOTA}, plan);
        return {step, outcome, billed_cents: ev.billed_cents, detail: ev.detail, provider_png_sha256: pngSha};
      }

      const png = Buffer.from(answer.body.data[0].b64_json, "base64");
      const pngSha = sha256(png);
      const requestId = headerOf(answer.headers, "x-request-id");
      const base = path.join(outDir, result.sha256);
      // The exclusion entry is written before any calibration image byte, so a crash can never leave an unlisted calibration image.
      if (calibration) recordCalibrationExclusion(outDir, {item: step.item, attempt: step.attempt, webp_sha256: result.sha256, provider_png_sha256: pngSha, recorded_at: now().toISOString()});
      writeFileSync(base + ".webp", result.bytes);
      writeFileSync(path.join(outDir, pngSha + ".png"), png);
      const common = {
        p_provider_receipt: result.receipt, p_charged_cents: result.actualCents,
        item: step.item, attempt: step.attempt, dispatch_key: dispatchKey, request_sha256: request.providerRequestSha, request_id: requestId,
        model, prompt_sha256: pItem.prompt_sha256, reference_sha256: ref.sha256, provider_png_sha256: pngSha, webp_sha256: result.sha256,
        billed_cents: result.actualCents, generated_at: now().toISOString(),
      };
      const provenance = calibration ? {kind: "calibration", layout: calibration.layout, destination: spec.destination, device_profile: spec.deviceProfile, output_class: "calibration-only", private: true, deliverable: false,
        counts_toward_coverage: false, freeze_candidate_sha256: calibration.freeze_candidate_sha256, ...common} : planItem.kind === "plate" ? {
        p_background_sha: result.sha256, p_source: "produced", p_authorization: null, p_oem: oem, p_device_profile: DEVICE_PROFILE,
        p_background_version: plate.background_version, p_master_spec_id: masterSpecId, p_master_spec_sha256: plate.spec_sha256,
        p_licence_evidence_sha256: null, ...common,
      } : {kind: "vehicle", lineage, spec, ...common};
      writeFileSync(base + ".provenance.json", JSON.stringify(provenance, null, 1) + "\n");
      append("plate-runner", {type: "attempt", item: step.item, outcome: "accepted", billed_cents: result.actualCents, day: day(), dispatch_key: dispatchKey,
        request_id: requestId, provider_png_sha256: pngSha, webp_sha256: result.sha256, image: result.sha256}, plan);
      return {step, outcome: "accepted", billed_cents: result.actualCents, webp_sha256: result.sha256, provider_png_sha256: pngSha, request_id: requestId};
    });
  }

  return Object.freeze({next, record, send: sendOne, verifyLog, events: () => loadLog(logPath).entries});
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith("--") || i + 1 >= rest.length) throw refusal("expected --name value, got " + rest[i]);
    opts[rest[i].slice(2)] = rest[++i];
  }
  return {command, opts};
}

export async function main(argv, env = process.env) {
  const {command, opts} = parseArgs(argv);
  const need = (k) => { if (!opts[k]) throw refusal("--" + k + " is required"); return opts[k]; };
  const media = path.resolve(HERE, "../../scripts/marketpass-media/out");
  const oem = need("oem");
  const logPath = path.resolve(need("log"));
  const manifestPath = opts.manifest ?? path.join(media, "pilot-generation-manifest-v1.json");
  const promptsPath = opts.prompts ?? path.join(media, "pilot-prompts-v1.json");
  const historicalManifestPath = opts["historical-manifest"] ?? env.MARKETPASS_ORIGINALS_MANIFEST;
  const base = {oem, logPath, planPath: command === "verify-log" ? opts.plan : path.resolve(need("plan")), manifestPath, promptsPath, outDir: opts.out ? path.resolve(opts.out) : undefined, historicalManifestPath};
  const print = (v) => console.log(JSON.stringify(v));

  if (command === "verify-log") {
    const r = createPlateRunner(base).verifyLog();
    if (r.ok && opts.head && opts.head !== r.head_sha256) { console.log("BAD head does not match the expected head"); return 1; }
    console.log(r.ok ? `OK ${r.events} events head=${r.head_sha256}` : `BAD seq ${r.bad_seq}: ${r.message}`);
    return r.ok ? 0 : 1;
  }
  if (command === "next") { print(await createPlateRunner(base).next()); return 0; }
  if (command === "record") {
    const fields = {};
    if (opts.item) fields.item = opts.item;
    if (opts.image) fields.image = opts.image;
    if (opts.day) fields.day = opts.day;
    if (opts.findings) fields.findings = JSON.parse(opts.findings);
    if (opts.reason) fields.reason = opts.reason;
    if (opts["dispatch-key"]) fields.dispatch_key = opts["dispatch-key"];
    if (opts.outcome) fields.outcome = opts.outcome;
    if (opts["settled-cents"]) fields.settled_uncertain_cents = Number(opts["settled-cents"]);
    if (opts.note) fields.note = opts.note;
    if (opts["valid-from"]) fields.valid_from = opts["valid-from"];
    if (opts["valid-until"]) fields.valid_until = opts["valid-until"];
    print(createPlateRunner(base).record(need("type"), need("actor"), fields));
    return 0;
  }
  if (command === "send") {
    // A calibration item is sent text-only, so it takes no reference registry.
    const calibrationPlan = isCalibrationPlan(readJson(base.planPath));
    const registryPath = calibrationPlan ? opts.references : need("references");
    const dir = registryPath ? path.dirname(path.resolve(registryPath)) : null;
    const registry = registryPath ? Object.fromEntries(Object.entries(readJson(registryPath)).map(([k, v]) => [k, {...v, path: path.resolve(dir, v.path)}])) : {};
    if (!env.ALX_SHARP_MODULE) throw refusal("ALX_SHARP_MODULE is required for lossless WebP verification");
    if (!env.OPENAI_API_KEY) throw refusal("OPENAI_API_KEY is required");
    const {createOpenAISend} = await import("./openai-transport.mjs");
    const sendFn = createOpenAISend({fetchImpl: fetch, apiKey: env.OPENAI_API_KEY, projectId: env.OPENAI_PROJECT_ID || undefined, enabled: true,
      ...(opts["timeout-ms"] !== undefined ? {timeoutMs: Number(opts["timeout-ms"])} : {})});
    const sharp = (await import(env.ALX_SHARP_MODULE)).default;
    const vehicles = opts.plates || opts.configurations ? loadVehicleRegistries({plates: opts.plates, configurations: opts.configurations, compositions: opts.compositions}) : undefined;
    print(await createPlateRunner({...base, referenceRegistry: registry, vehicles, send: sendFn, toLosslessWebp: sharpToLosslessWebp(sharp),
      cropVerifier: sharpCropVerifier(sharp)}).send());
    return 0;
  }
  throw refusal("usage: pilot-plate-runner.mjs <next|record|send|verify-log> --oem <oem> --log <file> [--plan f] [--manifest f] [--prompts f] [--out dir] [--historical-manifest f] [--timeout-ms n] [--plates f --configurations f [--compositions f]] [--valid-from t --valid-until t (authorize)]");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => {
    console.error((e.name === "PlateRunnerRefusal" || e.name === "PlateRunnerLogError" ? "REFUSED: " : "ERROR: ") + e.message);
    process.exit(2);
  });
}
