// Synthetic end-to-end commissioning rehearsal on a scratch PostgreSQL database (ALX_DB, named alx_*) with mock
// providers only. Every fixture is synthetic and labelled; nothing is generated, sent, charged or published.
// Chain: owner authorization (seven days at most) -> enqueue -> service-role lease -> mock dispatch -> private
// completion with lineage edges (worker built by createServerGenerationWorker, ancestry read from the server) ->
// independent engineering certification -> owner acceptance -> reviewer approval -> cost reconciliation against
// mock cost buckets -> delivery refusal for a calibration-only output -> readiness report and dry run blocked for
// real generation. It also proves real dispatch stays impossible. Prints one JSON transcript; exit 0 only when
// every step behaved as required.
import assert from "node:assert/strict";
import {spawn, spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";
import * as providerProfile from "../../services/marketpass-generation-providers/openai-image-provider.mjs";
import * as adapter from "../../services/marketpass-media-storage/generation-provider-adapter.mjs";
import {createGenerationWorker, createServerGenerationWorker, registerMockProvider} from "../../services/marketpass-media-storage/generation-worker.mjs";
import {createDestinationResolver} from "../../services/marketpass-media-storage/destination-delivery.mjs";
import {loadHistoricalDigests} from "../../services/marketpass-media-storage/historical-digest-gate.mjs";
import {loadSharpDecoder} from "../../services/marketpass-media-storage/image-decoder.mjs";
import {realWebp} from "../../services/marketpass-media-storage/image-test-fixtures.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = process.env.ALX_DB;
if (!DB || !/^alx_[A-Za-z0-9_]+$/.test(DB) || spawnSync("psql", ["-X", "-At", "-d", DB, "-c", "select 1"], {encoding: "utf8"}).status !== 0) {
  console.error("SKIPPED: no scratch PostgreSQL (set ALX_DB to a database named alx_*)"); process.exit(3);
}
if (!process.env.ALX_SHARP_MODULE) { console.error("ERROR: ALX_SHARP_MODULE is required"); process.exit(1); }
const sharp = (await import(process.env.ALX_SHARP_MODULE)).default;
const decoder = await loadSharpDecoder(process.env.ALX_SHARP_MODULE);
const sh = (b) => createHash("sha256").update(b).digest("hex");
const OWNER = "74000000-0000-4000-8000-000000000001", REVIEWER = "74000000-0000-4000-8000-000000000002";
// A synthetic VIN-shaped token (17 characters, no I, O or Q); it names no vehicle.
const SYN_VIN = "SYNTHETC000000001";
const CFG = "a1".repeat(32), SRC = "d7".repeat(32), PLATE = "b3".repeat(32);
const SPEC = {oem: "infiniti", destination: "inventory", backgroundVersion: "angled", compositionCode: "RI-03", deviceProfile: "inventory-oem-classic-3x2",
  width: 1920, height: 1280, configurationSha: CFG, manifestRevision: "2026-12-11-r2", vehicleCondition: "new"};
const transcript = [];
const step = async (name, fn) => {
  try { const detail = await fn(); transcript.push({step: name, ok: true, ...(detail ? {detail} : {})}); }
  catch (e) { transcript.push({step: name, ok: false, error: String(e?.message ?? e)}); }
};

class Psql {
  constructor(role) {
    this.n = 0; this.queue = Promise.resolve(); this.out = ""; this.err = ""; this.waiters = [];
    this.child = spawn("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=0", "-d", DB], {stdio: ["pipe", "pipe", "pipe"]});
    this.child.stdout.on("data", (d) => { this.out += d; this.waiters.forEach((w) => w()); });
    this.child.stderr.on("data", (d) => { this.err += d; this.waiters.forEach((w) => w()); });
    this.ready = role ? this.raw("SET ROLE " + role + ";") : Promise.resolve();
  }
  raw(text) {
    const job = this.queue.then(() => new Promise((resolve, reject) => {
      const id = "@@" + (++this.n) + "@@"; this.out = ""; this.err = "";
      const done = () => {
        if (!(this.out.includes(id + "\n") && this.err.includes(id + "\n"))) return;
        this.waiters = this.waiters.filter((w) => w !== done);
        const out = this.out.slice(0, this.out.indexOf(id)).trim(), err = this.err.slice(0, this.err.indexOf(id)).trim();
        err.includes("ERROR") ? reject(Error(err.split("\n").find((l) => l.includes("ERROR")))) : resolve(out);
      };
      this.waiters.push(done);
      this.child.stdin.write(text + "\n\\echo " + id + "\n\\warn " + id + "\n");
    }));
    this.queue = job.catch(() => {});
    return job;
  }
  query(sql, params) {
    if (/^(BEGIN|COMMIT|ROLLBACK)\b/.test(sql)) return this.raw(sql + ";").then(() => []);
    const bind = params.map((p) => "'" + String(p).replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'").join(" ");
    return this.raw("SELECT coalesce(json_agg(t),'[]'::json)::text FROM (\n" + sql + "\n) t \\bind " + bind + " \\g").then((o) => JSON.parse(o));
  }
  close() { this.child.stdin.end(); return new Promise((r) => this.child.on("close", r)); }
}
const admin = new Psql(null);
const service = new Psql("service_role");
await service.ready;
const as = (user, sql) => admin.raw("BEGIN; SELECT set_config('request.jwt.claims','{\"sub\":\"" + user + "\"}',true); " + sql + "; COMMIT;").catch(async (e) => { await admin.raw("ROLLBACK;"); throw e; });
const val = async (user, sql) => (await as(user, "SELECT set_config('alx.v',(" + sql + ")::text,false)"), admin.raw("SELECT current_setting('alx.v');"));
const row = async (sql) => (await admin.raw(sql + ";")).split("|");
const execute = async (sql, params, {statementTimeoutMs = 3000} = {}) => {
  await service.query("BEGIN", []);
  try {
    await service.query("SELECT set_config('statement_timeout',$1,true)", [statementTimeoutMs + "ms"]);
    const rows = await service.query(sql, params);
    await service.query("COMMIT", []);
    return rows;
  } catch (e) { await service.query("ROLLBACK", []).catch(() => {}); throw e; }
};

let auth, jobId, output, result, cost;
const objects = new Map();
const storage = {kind: "private",
  async put(key, bytes) { objects.set(key, Uint8Array.from(bytes)); return {private: true, sha256: sh(bytes), byteCount: bytes.length}; },
  async get(key) { const b = objects.get(key); return b ? {private: true, bytes: Uint8Array.from(b)} : null; }};

await step("real dispatch is locked: profile and adapter flags false, DB mode is mock or disabled only, the worker refuses a non-mock provider", async () => {
  assert.equal(providerProfile.REAL_DISPATCH_ENABLED, false);
  assert.equal(adapter.REAL_DISPATCH_ENABLED, false);
  let sent = 0;
  const a = adapter.createRealProviderAdapter({transport: {send: async () => { sent++; }, find: async () => null}, store: {record: async () => "recorded", get: async () => null, claimCharge: async () => "recorded"},
    provider: "openai", model: "gpt-image-2.5-sunburst-2026-09-08", modelRevision: "synthetic", maxChargeCents: 100});
  await assert.rejects(a.generate({dispatchKey: "mpg:synthetic-rehearsal-0001", spec: SPEC}), /locked/);
  assert.equal(sent, 0);
  assert.equal((await row("SELECT mode FROM public.mp_generation_control"))[0], "mock");
  await assert.rejects(admin.raw("UPDATE public.mp_generation_control SET mode='live';"), /check constraint|violates/);
  assert.throws(() => createGenerationWorker({execute, storage, decoder, workerId: "w-real", provider: {[Symbol.for("marketpass.openai-provider-port")]: true, generate() {}, lookup() {}},
    lineageGate: {gate: {ok: true, isHistorical: () => false}, parentsOf: () => [], rootAttested: () => true}}), /not a mock|locked/);
  return {real_dispatch_enabled: false, db_modes: ["disabled", "mock"], adapter_send_calls: sent};
});

await step("owner authorization of seven days or less", async () => {
  await assert.rejects(as(OWNER, "SELECT public.mp_generation_authorize(ARRAY['infiniti'],1,50,50,clock_timestamp()+interval '8 days','synthetic rehearsal: too long')"), /7 days/);
  auth = await val(OWNER, "public.mp_generation_authorize(ARRAY['infiniti'],1,50,50,clock_timestamp()+interval '2 days','synthetic commissioning rehearsal')");
  const [status, mode] = await row("SELECT a.status,x.approval_mode FROM public.mp_generation_authorizations a JOIN public.mp_generation_authorization_approvals x ON x.authorization_id=a.id WHERE a.id='" + auth + "'");
  assert.deepEqual([status, mode], ["active", "single-owner"]);
  return {authorization: auth, window_days: 2, approval_mode: mode};
});

await step("enqueue a new-vehicle Inventory job", async () => {
  jobId = await val(OWNER, "(SELECT e.job_id FROM public.mp_generation_enqueue('" + auth + "','synthetic-rehearsal-0001','" + JSON.stringify(SPEC) + "'::jsonb) e)");
  assert.equal((await row("SELECT state FROM public.mp_generation_jobs WHERE id='" + jobId + "'"))[0], "queued");
  return {job: jobId};
});

await step("lease, mock dispatch and private completion through the server worker construction path", async () => {
  const manifest = new TextEncoder().encode(JSON.stringify({record_count: 1, records: [{sha256: "d1".repeat(32)}]}));
  const [comp] = await row("SELECT composition_sha FROM public.mp_generation_composition_matrix WHERE composition_code='RI-03' AND device_profile='inventory-oem-classic-3x2'");
  const roots = [CFG, SRC, comp, PLATE];
  const registry = new Set(roots);
  const records = Object.fromEntries(roots.map((d) => [d, {origin: "owner-supplied-reference", registryId: "synthetic-rehearsal-" + d.slice(0, 8), registrySha256: d}]));
  let generated = 0;
  const provider = registerMockProvider({lookupSupported: true, async generate({dispatchKey, spec}) {
    generated++;
    const bytes = await realWebp(sharp, spec.width, spec.height, 11);
    cost = 4;
    return {bytes, sha256: sh(bytes), actualCents: cost, receipt: "synthetic-mock:" + dispatchKey};
  }, lookup: async () => null});
  const worker = createServerGenerationWorker({execute, provider, storage, decoder, workerId: "w-rehearsal",
    historical: {manifestBytes: manifest, pin: {schema: "mp-artwork-repository-pin-v1", manifest_sha256: sh(manifest), expected_records: 1}},
    trust: {records, registry, receipts: new Map()}});
  const r = await worker.runOnce({signal: new AbortController().signal});
  assert.equal(r.state, "succeeded");
  assert.equal(generated, 1);
  const [state, sha, priv, key] = await row("SELECT state,result_sha,private,storage_key FROM public.mp_generation_outputs WHERE job_id='" + jobId + "'");
  assert.deepEqual([state, priv], ["pending-review", "t"]);
  assert.equal(objects.has(key), true);
  output = (await row("SELECT id FROM public.mp_generation_outputs WHERE job_id='" + jobId + "'"))[0];
  result = sha;
  const parents = (await admin.raw("SELECT string_agg(parent_sha,',' ORDER BY parent_sha) FROM public.mp_generation_lineage_ancestry(ARRAY['" + sha + "']);")).split(",");
  assert.deepEqual(parents, [...roots].sort());
  return {dispatch_key: r.dispatchKey, output, result_sha: sha, lineage_edges: parents.length, mock_generate_calls: generated};
});

await step("independent engineering certification of the output", async () => {
  const tol = {schema: "mp-image-qc-tolerances-v1", version: 1, tolerances: [{name: "PAINT_DE_MAX", value: 3, unit: "deltaE2000", direction: "max", meaning: "synthetic rehearsal tolerance"}]};
  const chk = {schema: "mp-real-render-acceptance-checklist-v1", version: 1, items: [{id: "synthetic-geometry", area: "synthetic", requirement: "synthetic rehearsal item", evidence: "QC report"}]};
  for (const [kind, body] of [["tolerances", tol], ["acceptance-checklist", chk]]) {
    await as(OWNER, "SELECT public.mp_qc_propose_control('" + kind + "','" + JSON.stringify(body) + "'::jsonb,repeat('1',64),'synthetic rehearsal control')");
    await as(REVIEWER, "SELECT public.mp_qc_certify_control('" + kind + "',1,public.mp_qc_body_sha('" + JSON.stringify(body) + "'::jsonb),repeat('2',64))");
    await as(OWNER, "SELECT public.mp_qc_approve_control('" + kind + "',1,public.mp_qc_body_sha('" + JSON.stringify(body) + "'::jsonb))");
  }
  await assert.rejects(as(OWNER, "SELECT public.mp_reviewer_certify_artwork('" + output + "',repeat('3',64),'pass',1,1,'{\"synthetic-geometry\":\"pass\"}'::jsonb,'owner cannot certify')"), /reviewer|business role/);
  const d = await val(REVIEWER, "public.mp_reviewer_certify_artwork('" + output + "',repeat('3',64),'pass',1,1,'{\"synthetic-geometry\":\"pass\"}'::jsonb,'synthetic rehearsal certification')");
  assert.equal(d, "certified");
  return {decision: d, reviewer: REVIEWER};
});

await step("owner acceptance, then reviewer approval", async () => {
  await assert.rejects(as(REVIEWER, "SELECT public.mp_owner_decide_artwork('" + output + "','approved','reviewer cannot decide')"), /not authorized|certifier|owner/);
  const m = await val(OWNER, "public.mp_owner_decide_artwork('" + output + "','approved','synthetic rehearsal owner acceptance')");
  assert.equal(m, "single-owner");
  assert.equal(await val(REVIEWER, "public.mp_generation_review('" + output + "','approved','synthetic rehearsal approval')"), "approved");
  assert.equal((await row("SELECT state FROM public.mp_generation_outputs WHERE id='" + output + "'"))[0], "approved");
  return {approval_mode: m, output_state: "approved"};
});

await step("cost reconciliation against mock provider cost buckets", async () => {
  const [day, cents] = await row("SELECT to_char(e.created_at AT TIME ZONE 'UTC','YYYY-MM-DD'),j.actual_cents FROM public.mp_generation_jobs j "
    + "JOIN public.mp_generation_events e ON e.job_id=j.id AND e.kind='succeed' WHERE j.id='" + jobId + "'");
  const ledger = [{day, chargeCents: Number(cents)}];
  const ok = providerProfile.reconcileDaily(ledger, [{day, usd: cost / 100}]);
  assert.deepEqual(ok, {status: "reconciled", findings: []});
  const off = providerProfile.reconcileDaily(ledger, [{day, usd: (cost + 5) / 100}]);
  assert.equal(off.status, "findings");
  const [settled] = await row("SELECT settled_cents FROM public.mp_generation_authorizations WHERE id='" + auth + "'");
  assert.equal(Number(settled), Number(cents));
  return {day, ledger_cents: Number(cents), provider_mock_cents: cost, authorization_settled_cents: Number(settled), mismatch_detected: off.findings[0].finding};
});

await step("delivery refuses a calibration-only output", async () => {
  const contract = JSON.parse(readFileSync(join(HERE, "composition-contract-v1.json"), "utf8"));
  const hist = new TextEncoder().encode(JSON.stringify({record_count: 1, records: [{sha256: "d1".repeat(32)}]}));
  const gate = loadHistoricalDigests(hist, {schema: "mp-artwork-repository-pin-v1", manifest_sha256: sh(hist), expected_records: 1});
  const receipts = new Map();
  const att = (x) => { const r = sh("synthetic-receipt:" + x); receipts.set(r, x); return {origin: "original-provider-generation", providerReceiptSha256: r}; };
  const R = createDestinationResolver(contract, gate, {registry: new Set(), receipts});
  const p = R.plan.inventory;
  const req = {destination: "inventory", backgroundVersion: "angled", compositionCode: p.codes.angled[0], deviceProfile: p.profiles[0]};
  const id = (n) => "74000000-0000-4000-8000-" + String(n).padStart(12, "0");
  const mk = (calibrationOnly) => {
    const asset = {tenant: id(11), store: id(12), stay: id(13), vin: SYN_VIN, family: p.family, pack: p.pack, compositionCode: req.compositionCode,
      deviceProfile: req.deviceProfile, backgroundVersion: "angled", sha256: result, backgroundSha: PLATE, sourceSha: SRC, lineage: [CFG],
      approved: true, current: true, approvedBy: OWNER, intakeBy: REVIEWER, approvalRevision: "a1", rightsCurrent: true, verifiedBytes: true,
      sourceKind: "factory", appearanceVerified: true, configurationSha: CFG, actualStayVerified: false, disclosureApproved: false, calibrationOnly};
    asset.ancestry = Object.fromEntries([result, PLATE, SRC, CFG].map((x) => [x, []]));
    asset.rootAttestations = Object.fromEntries([result, PLATE, SRC, CFG].map((x) => [x, att(x)]));
    return {verified: true, current: true, tenant: id(11), store: id(12), stay: id(13), vin: SYN_VIN, condition: "new", inStock: true, custodyVerified: true, subscribed: true,
      destinations: {inventory: true, marketpass: true, "customer-room": true}, configurationSha: CFG,
      revisions: {platform: "1", rooftop: "2", preferences: "3", configuration: "4", policy: "5", season: "6", head: "7"},
      policy: {revision: "p1", factoryAllowed: true, actualAllowed: true, representativeAllowed: true, cpoAllowed: true},
      head: {versionId: id(20), revision: "7", action: "assign", retired: false, asset},
      fallbacks: {actualPhoto: {authorized: true, tenant: id(11), store: id(12), stay: id(13), vin: SYN_VIN, sha256: sh("synthetic-photo")},
        neutral: {approved: true, current: true, tenant: null, family: p.family, deviceProfile: req.deviceProfile, sha256: sh("synthetic-neutral")}}};
  };
  const cal = R.resolve(req, mk(true));
  assert.equal(cal.reason, "calibration-only");
  assert.notEqual(cal.sha256, result);
  const control = R.resolve(req, mk(false));
  assert.notEqual(control.reason, "calibration-only");
  for (const x of [cal, control]) assert.deepEqual([x.publicationAuthorized, x.generationAuthorized, x.paidDispatch, x.bytesAuthorized], [false, false, false, false]);
  return {calibration_only: {kind: cal.kind, reason: cal.reason}, control_without_flag: {kind: control.kind, reason: control.reason}};
});

await step("the readiness report and the dry run keep real generation blocked", async () => {
  const py = (code) => spawnSync("python3", ["-c", code], {cwd: HERE, encoding: "utf8", env: {...process.env}});
  const rd = py("import sys,json;sys.path.insert(0,'photographic');import generation_readiness_report as G;r=G.build();print(json.dumps({'mp':r['layouts']['MP-G01']['first_background_generation']['permitted'],'full':r['full_catalog']['permitted'],'auth':r['generation_authorized'],'first':len(r['blocker_separation']['first_image']['blockers'])}))");
  assert.equal(rd.status, 0, rd.stderr);
  const r = JSON.parse(rd.stdout);
  assert.deepEqual([r.mp, r.full, r.auth], [false, false, false]);
  assert.ok(r.first > 0);
  const dr = spawnSync("python3", ["commissioning_dry_run.py", "--step", "1"], {cwd: HERE, encoding: "utf8"});
  assert.equal(dr.status, 3);
  assert.match(dr.stdout, /REFUSED/);
  return {mp_g01_first_background_permitted: false, full_catalog_permitted: false, generation_authorized: false, first_image_blockers: r.first, dry_run_exit: dr.status};
});

await admin.raw("UPDATE public.mp_generation_control SET mode='disabled';");
await service.close(); await admin.close();
const ok = transcript.every((s) => s.ok);
console.log(JSON.stringify({schema: "mp-commissioning-rehearsal-v1", synthetic: true, real_dispatch_possible: false, all_steps_ok: ok, steps: transcript}, null, 1));
process.exit(ok ? 0 : 1);
