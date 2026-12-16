// Operator plate runner (E2a): executes exactly the step the batch controller
// permits, one attempt at a time, and records everything in a hash-chained
// JSONL log. It writes nothing to any database. Real dispatch stays impossible:
// the CLI builds `send` with createOpenAISend, which throws while
// REAL_DISPATCH_ENABLED is false, before any HTTP request is made.
import {createHash} from "node:crypto";
import {closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, unlinkSync, writeFileSync, writeSync, appendFileSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";
import {buildRequest, pilotReadiness} from "./openai-image-provider.mjs";
import {createOpenAIProviderPort} from "./openai-worker-port.mjs";
import {prepareDispatch} from "../marketpass-media-storage/generation-provider-adapter.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONTROLLER = path.resolve(HERE, "../../scripts/marketpass-media/pilot_batch_controller.py");
const SHA = /^[a-f0-9]{64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ZERO = "0".repeat(64);
const DEVICE_PROFILE = "inventory-oem-signature-4x3";
const GATE_MESSAGE = "OpenAI real dispatch is disabled in this build";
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

export function loadLog(logPath) {
  return existsSync(logPath) ? parseLog(readFileSync(logPath, "utf8")) : {entries: [], head: ZERO};
}

export function appendLogEntry(logPath, actor, event, at = new Date()) {
  const {entries, head} = loadLog(logPath);
  const body = {seq: entries.length + 1, at: at.toISOString(), actor, event, prev_sha256: head};
  const entry = {...body, sha256: entryHash(body)};
  mkdirSync(path.dirname(path.resolve(logPath)), {recursive: true});
  appendFileSync(logPath, JSON.stringify(entry) + "\n");
  return entry;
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
  for (const {event: ev} of entries) {
    if (ev.type === "attempt-started") continue;
    if (ev.type === "attempt-resolved") out.push({type: "attempt", item: ev.item, outcome: "uncertain", billed_cents: null, day: ev.day, dispatch_key: ev.dispatch_key});
    else out.push(ev);
  }
  return out;
}

export function pythonController({python = "python3", script = CONTROLLER} = {}) {
  return (plan, events, oem) => {
    const dir = mkdtempSync(path.join(tmpdir(), "plate-runner-"));
    try {
      writeFileSync(path.join(dir, "plan.json"), JSON.stringify(plan));
      writeFileSync(path.join(dir, "events.json"), JSON.stringify(events));
      const out = execFileSync(python, ["-I", script, "--plan", path.join(dir, "plan.json"), "--events", path.join(dir, "events.json"), "--oem", oem],
        {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
      return JSON.parse(out);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  };
}

export function sharpToLosslessWebp(sharp) {
  const rgbaSha = async (b) => sha256(await sharp(b).ensureAlpha().raw().toBuffer());
  return async (png) => {
    const webp = new Uint8Array(await sharp(png).webp({lossless: true}).toBuffer());
    return {webp, pngRgbaSha256: await rgbaSha(png), webpRgbaSha256: await rgbaSha(webp)};
  };
}

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const headerOf = (headers, name) => {
  const k = Object.keys(headers ?? {}).find((h) => h.toLowerCase() === name);
  return k === undefined ? null : headers[k];
};

export function createPlateRunner({oem, logPath, planPath, manifestPath, promptsPath, referenceRegistry, outDir, send, toLosslessWebp, now = () => new Date(), controller = pythonController(), readiness = pilotReadiness}) {
  if (typeof oem !== "string" || !/^[a-z0-9-]+$/.test(oem)) throw new TypeError("oem");
  if (typeof logPath !== "string" || !logPath) throw new TypeError("logPath");
  if (typeof controller !== "function") throw new TypeError("controller");

  const loadPlan = () => {
    if (planPath) return readJson(planPath);
    const m = readJson(manifestPath);
    const plan = m.batches?.[oem]?.plan;
    if (!plan) throw refusal("no plan for " + oem);
    return plan;
  };

  const append = (actor, event) => appendLogEntry(logPath, actor, event, now());

  function locked(fn) {
    mkdirSync(path.dirname(path.resolve(logPath)), {recursive: true});
    const lock = logPath + ".lock";
    let fd;
    try { fd = openSync(lock, "wx"); } catch (e) {
      if (e.code === "EEXIST") throw refusal("another runner holds the log lock (" + lock + "); if none is running, remove it after checking the log");
      throw e;
    }
    writeSync(fd, String(process.pid));
    const release = () => { closeSync(fd); unlinkSync(lock); };
    let result;
    try { result = fn(); } catch (e) { release(); throw e; }
    if (result && typeof result.then === "function") return result.finally(release);
    release();
    return result;
  }

  async function next() {
    const {entries} = loadLog(logPath);
    const step = await controller(loadPlan(), controllerEvents(entries), oem);
    const unresolved = unresolvedAttempts(entries);
    if (!unresolved.length) return step;
    return {action: "wait", reason: "unresolved attempt: reconcile first", unresolved_attempts: unresolved, controller_step: step};
  }

  function record(type, actor, fields = {}) {
    if (typeof actor !== "string" || !actor.trim() || actor.length > 120) throw refusal("actor is required");
    if (!RECORDABLE.has(type)) throw refusal("only these decisions can be recorded: " + [...RECORDABLE].join(", "));
    const allowed = {authorize: [], certified: ["item"], approved: ["item"], rejected: ["item"], reconciled: ["day", "findings", "settled_uncertain_cents"],
      "emergency-stop": ["reason"], resume: [], "attempt-resolved": ["dispatch_key", "outcome"]}[type];
    for (const k of Object.keys(fields)) if (!allowed.includes(k) && k !== "note") throw refusal(`${type} does not take ${k}`);
    if (fields.note !== undefined && typeof fields.note !== "string") throw refusal("note must be a string");
    const event = {type, ...fields};
    if (type === "certified" || type === "approved" || type === "rejected") {
      if (typeof fields.item !== "string" || !loadPlan().items.some((i) => i.id === fields.item)) throw refusal(type + " needs an item of this batch plan");
    }
    if (type === "reconciled") {
      if (!DAY.test(fields.day ?? "")) throw refusal("reconciled needs day as YYYY-MM-DD");
      if (!Array.isArray(fields.findings)) throw refusal("reconciled needs a findings array");
      if (fields.settled_uncertain_cents !== undefined && !(Number.isSafeInteger(fields.settled_uncertain_cents) && fields.settled_uncertain_cents >= 0)) throw refusal("settled_uncertain_cents must be a non-negative integer");
    }
    if (type === "emergency-stop" && fields.reason !== undefined && typeof fields.reason !== "string") throw refusal("reason must be a string");
    return locked(() => {
      if (type === "attempt-resolved") {
        if (fields.outcome !== "uncertain") throw refusal("an unresolved attempt can only be closed as uncertain");
        const started = unresolvedAttempts(loadLog(logPath).entries).find((u) => u.dispatch_key === fields.dispatch_key);
        if (!started) throw refusal("no unresolved attempt with that dispatch key");
        return append(actor.trim(), {...event, item: started.item, day: started.day});
      }
      return append(actor.trim(), event);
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

  async function sendOne({signal} = {}) {
    if (typeof send !== "function" || typeof toLosslessWebp !== "function") throw new TypeError("send and toLosslessWebp are required");
    return locked(async () => {
      const {entries} = loadLog(logPath);
      const unresolved = unresolvedAttempts(entries);
      if (unresolved.length) throw refusal("unresolved attempt: reconcile first (" + unresolved.map((u) => u.dispatch_key).join(", ") + ")");
      const plan = loadPlan();
      const step = await controller(plan, controllerEvents(entries), oem);
      if (step?.action !== "send") throw refusal(`controller says ${step?.action}: ${step?.reason ?? "no reason given"}`);
      const planItem = plan.items.find((i) => i.id === step.item);
      if (!planItem) throw refusal("item is not in the batch plan");
      if (planItem.kind !== "plate") throw refusal("vehicle items are out of scope for the plate runner");

      const manifest = readJson(manifestPath);
      const prompts = readJson(promptsPath);
      const {prompts_sha256: declared, ...body} = prompts;
      if (canonicalDigest(body) !== declared) throw refusal("prompts file digest does not match its content");
      if (prompts.manifest_sha256 !== manifest.manifest_sha256) throw refusal("prompts file was built from another manifest");
      const pItem = prompts.items.find((i) => i.id === step.item);
      if (!pItem || pItem.oem !== oem || pItem.kind !== "plate") throw refusal("no frozen plate prompt for this item");
      if (typeof pItem.prompt !== "string" || canonicalDigest(pItem.prompt) !== pItem.prompt_sha256) throw refusal("frozen prompt digest mismatch");
      if (pItem.spec_sha256 !== planItem.spec_sha256) throw refusal("prompt and plan describe different specifications");
      const plate = manifest.plates?.find((p) => p.id === step.item);
      if (!plate || plate.oem !== oem || plate.spec_sha256 !== planItem.spec_sha256) throw refusal("manifest plate does not match the plan item");
      const masterSpecId = `${oem}-inventory-${plate.background_version}-${DEVICE_PROFILE}`;
      if (plate.generate !== masterSpecId) throw refusal("plate is not the 4:3 inventory master");
      const [width, height] = plate.canvas ?? [];
      const model = manifest.price_estimate?.model;
      if (typeof model !== "string" || plan.price?.model !== model) throw refusal("plan and manifest name different models");
      const ready = readiness(model);
      if (ready?.ready !== true) throw refusal("model not ready for the pilot: " + (ready?.blockers ?? ["unknown"]).join(", "));

      const ref = referenceRegistry?.[oem];
      if (!ref || typeof ref.path !== "string" || !SHA.test(ref.sha256 ?? "")) throw refusal("no authorized architecture reference registered for " + oem);
      let refBytes;
      try { refBytes = new Uint8Array(readFileSync(ref.path)); } catch { throw refusal("registered reference is unreadable"); }
      if (sha256(refBytes) !== ref.sha256) throw refusal("reference bytes do not match their registered digest");

      const dispatchKey = planItem.dispatch_keys?.[step.attempt - 1];
      if (!Number.isSafeInteger(step.attempt) || step.attempt < 1 || typeof dispatchKey !== "string") throw refusal("no dispatch key for this attempt");
      if (entries.some((e) => e.event.dispatch_key === dispatchKey)) throw refusal("dispatch key already used");

      const spec = {oem, configurationSha: plate.spec_sha256, compositionSha: pItem.prompt_sha256, backgroundSha: ref.sha256,
        cameraFingerprint: canonicalDigest(plate.camera), deviceProfile: DEVICE_PROFILE, width, height, destination: "inventory"};
      const prepared = prepareDispatch({dispatchKey, spec, model}, {provider: "openai", modelRevision: model, maxChargeCents: planItem.cents_per_attempt});
      const references = [{role: "approved-oem-reference", sha256: ref.sha256}];
      const request = buildRequest(prepared, {model, quality: pItem.quality, prompt: pItem.prompt, references});

      let answer = null, thrown = null;
      const port = createOpenAIProviderPort({
        toLosslessWebp,
        compose: async () => ({prepared, quality: pItem.quality, prompt: pItem.prompt, references}),
        send: async (req, opts) => {
          try { answer = await send(req, {...opts, references: {[ref.sha256]: refBytes}}); return answer; }
          catch (e) { thrown = e; throw e; }
        },
      });

      append("plate-runner", {type: "attempt-started", item: step.item, attempt: step.attempt, dispatch_key: dispatchKey, request_sha256: request.providerRequestSha});
      const abort = signal ?? new AbortController().signal;
      const day = () => now().toISOString().slice(0, 10);
      let result;
      try {
        result = await port.generate({dispatchKey, spec, model}, {signal: abort});
      } catch (e) {
        const preHttp = thrown && (thrown.transportError === false || thrown.message === GATE_MESSAGE);
        const outcome = preHttp ? "refused" : "uncertain";
        const ev = {type: "attempt", item: step.item, outcome, billed_cents: preHttp ? 0 : null, day: day(), dispatch_key: dispatchKey,
          request_id: headerOf(answer?.headers, "x-request-id") ?? e.requestId ?? null, provider_png_sha256: null, webp_sha256: null,
          detail: String(e.reason ?? e.message ?? e).slice(0, 200)};
        append("plate-runner", ev);
        return {step, outcome, billed_cents: ev.billed_cents, detail: ev.detail};
      }

      const png = Buffer.from(answer.body.data[0].b64_json, "base64");
      const pngSha = sha256(png);
      const requestId = headerOf(answer.headers, "x-request-id");
      mkdirSync(outDir, {recursive: true});
      const base = path.join(outDir, result.sha256);
      writeFileSync(base + ".webp", result.bytes);
      writeFileSync(path.join(outDir, pngSha + ".png"), png);
      const provenance = {
        p_background_sha: result.sha256, p_source: "produced", p_authorization: null, p_oem: oem, p_device_profile: DEVICE_PROFILE,
        p_background_version: plate.background_version, p_master_spec_id: masterSpecId, p_master_spec_sha256: plate.spec_sha256,
        p_provider_receipt: result.receipt, p_charged_cents: result.actualCents, p_licence_evidence_sha256: null,
        item: step.item, attempt: step.attempt, dispatch_key: dispatchKey, request_sha256: request.providerRequestSha, request_id: requestId,
        model, prompt_sha256: pItem.prompt_sha256, reference_sha256: ref.sha256, provider_png_sha256: pngSha, webp_sha256: result.sha256,
        billed_cents: result.actualCents, generated_at: now().toISOString(),
      };
      writeFileSync(base + ".provenance.json", JSON.stringify(provenance, null, 1) + "\n");
      append("plate-runner", {type: "attempt", item: step.item, outcome: "accepted", billed_cents: result.actualCents, day: day(), dispatch_key: dispatchKey,
        request_id: requestId, provider_png_sha256: pngSha, webp_sha256: result.sha256});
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
  const logPath = opts.log ?? path.resolve("plate-runner-" + oem + ".jsonl");
  const manifestPath = opts.manifest ?? path.join(media, "pilot-generation-manifest-v1.json");
  const promptsPath = opts.prompts ?? path.join(media, "pilot-prompts-v1.json");
  const base = {oem, logPath, planPath: opts.plan, manifestPath, promptsPath, outDir: opts.out ?? path.resolve("plate-runner-out")};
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
    if (opts.day) fields.day = opts.day;
    if (opts.findings) fields.findings = JSON.parse(opts.findings);
    if (opts.reason) fields.reason = opts.reason;
    if (opts["dispatch-key"]) fields.dispatch_key = opts["dispatch-key"];
    if (opts.outcome) fields.outcome = opts.outcome;
    if (opts["settled-cents"]) fields.settled_uncertain_cents = Number(opts["settled-cents"]);
    if (opts.note) fields.note = opts.note;
    print(createPlateRunner(base).record(need("type"), need("actor"), fields));
    return 0;
  }
  if (command === "send") {
    const registryPath = need("references");
    const dir = path.dirname(path.resolve(registryPath));
    const registry = Object.fromEntries(Object.entries(readJson(registryPath)).map(([k, v]) => [k, {...v, path: path.resolve(dir, v.path)}]));
    if (!env.ALX_SHARP_MODULE) throw refusal("ALX_SHARP_MODULE is required for lossless WebP verification");
    if (!env.OPENAI_API_KEY) throw refusal("OPENAI_API_KEY is required");
    const {createOpenAISend} = await import("./openai-transport.mjs");
    const sendFn = createOpenAISend({fetchImpl: fetch, apiKey: env.OPENAI_API_KEY, projectId: env.OPENAI_PROJECT_ID || undefined, enabled: true});
    const sharp = (await import(env.ALX_SHARP_MODULE)).default;
    print(await createPlateRunner({...base, referenceRegistry: registry, send: sendFn, toLosslessWebp: sharpToLosslessWebp(sharp)}).send());
    return 0;
  }
  throw refusal("usage: pilot-plate-runner.mjs <next|record|send|verify-log> --oem <oem> [--log f] [--plan f] [--manifest f] [--prompts f] [--out dir]");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => {
    console.error((e.name === "PlateRunnerRefusal" || e.name === "PlateRunnerLogError" ? "REFUSED: " : "ERROR: ") + e.message);
    process.exit(2);
  });
}
