// Refused provider bytes are kept before the job is failed. Mock execute, mock
// provider, in-memory private storage: no database, no network, no spend.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createGenerationWorker, createServerGenerationWorker, registerMockProvider, failureNote, refusedKeyFor, REFUSED_KEY_PREFIX} from "./generation-worker.mjs";
import {loadHistoricalDigests} from "./historical-digest-gate.mjs";
import {syntheticLineageGate} from "./lineage-test-fixtures.mjs";
import {loadSharpDecoder} from "./image-decoder.mjs";
import {realWebp} from "./image-test-fixtures.mjs";

const sharpSpec = process.env.ALX_SHARP_MODULE;
if (!sharpSpec) { console.log("SKIPPED: ALX_SHARP_MODULE is not set; the retention test needs sharp for real WebP bytes."); process.exit(0); }
const sharp = (await import(sharpSpec)).default;
const decoder = await loadSharpDecoder(sharpSpec);
const sh = (b) => createHash("sha256").update(b).digest("hex");
const JOB = "71000000-0000-4000-8000-0000000000aa", LEASE = "71000000-0000-4000-8000-0000000000bb";
const SPEC = {width: 320, height: 240};
const good = await realWebp(sharp, 320, 240, 3);
const wrongSize = await realWebp(sharp, 160, 120, 4);
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(64).fill(7)]);
let n = 0;
const t = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error("FAILED " + name); throw e; } };

const LINEAGE = {backgroundSha: "a".repeat(64), compositionSha: "b".repeat(64), configurationSha: "c".repeat(64), vehicleSourceSha: "d".repeat(64)};
function db(lineage = LINEAGE, ancestry = null) {
  const log = {fails: [], completes: 0, lineage: 0, dispatched: 0, ancestry: []};
  const execute = async (sql, params) => {
    if (sql.includes("mp_generation_lineage_ancestry")) { log.ancestry.push(params[0]); if (ancestry instanceof Error) throw ancestry; return ancestry ?? []; }
    if (sql.includes("mp_generation_claim")) return [{job_id: JOB, lease_token: LEASE, dispatch_key: null, reconcile: false, attempt: 1, spec: SPEC, provider: "openai", model: "m", reserved_cents: 4}];
    if (sql.includes("mark_dispatched")) log.dispatched++;
    if (sql.includes("mark_dispatched")) return [{dispatch_key: "mpg:" + JOB}];
    if (sql.includes("job_lineage")) { log.lineage++; return [{lineage}]; }
    if (sql.includes("complete_private")) { log.completes++; return [{outcome: "succeeded"}]; }
    if (sql.includes("mp_generation_fail")) { log.fails.push({note: params[2], retryable: params[3]}); return [{outcome: params[3] ? "queued" : "failed"}]; }
    throw Error("unexpected sql");
  };
  return {log, execute};
}
function store({failPuts = 0, corrupt = false, lie = false, publicPut = false, publicGet = false} = {}) {
  const objects = new Map(), calls = {put: [], get: []};
  let fails = failPuts;
  return {objects, calls, store: {kind: "private",
    async put(key, bytes) { calls.put.push(key); if (fails > 0) { fails--; throw Error("storage 503"); } objects.set(key, Uint8Array.from(bytes)); return {private: !publicPut, sha256: lie ? "0".repeat(64) : sh(bytes), byteCount: bytes.length}; },
    async get(key) { calls.get.push(key); const b = objects.get(key); if (!b) return null; const c = Uint8Array.from(b); if (corrupt) c[c.length - 1] ^= 1; return {private: !publicGet, bytes: c}; }}};
}
function run({generate, lookupSupported = false, storage = store(), lineage, lineageGate}) {
  const d = db(lineage), calls = {generate: 0};
  const provider = registerMockProvider({lookupSupported, generate: async (...a) => { calls.generate++; return generate(...a); }, lookup: async () => null});
  const worker = createGenerationWorker({execute: d.execute, provider, storage: storage.store, decoder, workerId: "w-retain", lineageGate: lineageGate ?? syntheticLineageGate()});
  return {d, calls, storage, go: () => worker.runOnce({signal: new AbortController().signal})};
}
const billedError = (bytes = png, over = {}) => Object.assign(new Error("openai answer refused: charge-above-ceiling"),
  {retryable: false, png: Buffer.from(bytes), pngSha256: sh(bytes), requestId: "req_billed_1", usage: {output_tokens: 9}, chargeCents: 77, ...over});
const refusedKeys = (s) => [...s.objects.keys()];

await t("a billed refusal stores its PNG under the refused key with readback, then fails non-retryable once", async () => {
  const r = run({generate: async () => { throw billedError(); }});
  const out = await r.go();
  assert.equal(out.state, "failed"); assert.equal(r.calls.generate, 1);
  const key = "mp-private/generation/refused/" + sh(png) + ".png";
  assert.equal(refusedKeyFor(sh(png), "png"), key);
  assert.deepEqual(refusedKeys(r.storage), [key]);
  assert.deepEqual(r.storage.calls.put, [key]); assert.deepEqual(r.storage.calls.get, [key]);
  assert.equal(sh(r.storage.objects.get(key)), sh(png));
  assert.equal(r.d.log.fails.length, 1); assert.equal(r.d.log.fails[0].retryable, false);
  const note = r.d.log.fails[0].note;
  assert.ok(note.length <= 256);
  assert.ok(note.includes(key)); assert.match(note, /request req_billed_1/); assert.match(note, /cents 77/); assert.match(note, /charge-above-ceiling/);
  assert.equal(r.d.log.completes, 0, "refused bytes are never registered as an output");
});
await t("the bytes are kept before the job is failed", async () => {
  const order = [], st = store(), d = db();
  const put = st.store.put; st.store.put = async (...a) => { order.push("put"); return put(...a); };
  const worker = createGenerationWorker({execute: async (sql, p) => { if (sql.includes("mp_generation_fail")) order.push("fail"); return d.execute(sql, p); },
    provider: registerMockProvider({lookupSupported: false, generate: async () => { throw billedError(); }, lookup: async () => null}), storage: st.store, decoder, workerId: "w-order", lineageGate: syntheticLineageGate()});
  await worker.runOnce({signal: new AbortController().signal});
  assert.deepEqual(order, ["put", "fail"]);
});
await t("an unusable usage answer still keeps the bytes (cents unknown)", async () => {
  const r = run({generate: async () => { throw billedError(png, {chargeCents: null, usage: null}); }});
  assert.equal((await r.go()).state, "failed");
  assert.ok(r.d.log.fails[0].note.includes(refusedKeyFor(sh(png), "png")));
  assert.doesNotMatch(r.d.log.fails[0].note, /cents/);
});
await t("a webp error payload is kept with the webp extension", async () => {
  const r = run({generate: async () => { throw billedError(good); }});
  await r.go();
  assert.deepEqual(refusedKeys(r.storage), [refusedKeyFor(sh(good), "webp")]);
});
await t("a storage failure still fails the job non-retryable and records the evidence in the note", async () => {
  const r = run({storage: store({failPuts: 1}), generate: async () => { throw billedError(); }});
  const out = await r.go();
  assert.equal(out.state, "failed"); assert.equal(r.d.log.fails[0].retryable, false);
  const note = r.d.log.fails[0].note;
  assert.match(note, /NOT KEPT: storage 503/); assert.ok(note.includes("png " + sh(png))); assert.match(note, /request req_billed_1/); assert.match(note, /cents 77/);
  assert.equal(r.storage.objects.size, 0); assert.equal(r.d.log.completes, 0);
});
await t("a readback that differs, or a receipt that lies, is not trusted as kept", async () => {
  for (const opts of [{corrupt: true}, {lie: true}]) {
    const r = run({storage: store(opts), generate: async () => { throw billedError(); }});
    await r.go();
    assert.match(r.d.log.fails[0].note, /NOT KEPT: storage (readback|write) not verified/); assert.equal(r.d.log.fails[0].retryable, false);
  }
});
await t("an error without image bytes does not touch storage", async () => {
  const r = run({generate: async () => { throw Object.assign(new Error("openai uncertain-hold: gateway 502"), {retryable: false}); }});
  assert.equal((await r.go()).state, "failed");
  assert.equal(r.storage.calls.put.length, 0); assert.doesNotMatch(r.d.log.fails[0].note, /kept/);
});
await t("without lookup a retryable error that carried bytes is never retried", async () => {
  const r = run({generate: async () => { throw billedError(png, {retryable: true}); }});
  assert.equal((await r.go()).state, "failed"); assert.equal(r.d.log.fails[0].retryable, false); assert.equal(refusedKeys(r.storage).length, 1);
});
await t("settle refusals that hold bytes keep them: digest mismatch, preflight, geometry, decode", async () => {
  const cases = [
    ["digest", {bytes: good, sha256: "e".repeat(64)}, good, "webp", /digest does not match/],
    ["preflight", {bytes: png, sha256: sh(png)}, png, "png", /refused before decode/],
    ["geometry", {bytes: wrongSize, sha256: sh(wrongSize)}, wrongSize, "webp", /native slot geometry/],
  ];
  for (const [label, res, bytes, ext, re] of cases) {
    const r = run({generate: async () => ({...res, actualCents: 4, receipt: "r"})});
    assert.equal((await r.go()).state, "failed", label);
    const key = refusedKeyFor(sh(bytes), ext);
    assert.deepEqual(refusedKeys(r.storage), [key], label);
    assert.equal(r.d.log.fails.length, 1, label); assert.equal(r.d.log.fails[0].retryable, false, label);
    assert.ok(r.d.log.fails[0].note.includes(key), label); assert.match(r.d.log.fails[0].note, re, label);
    assert.equal(r.d.log.completes, 0, label); assert.equal(r.calls.generate, 1, label);
  }
  const d = db(), st = store();
  const w = createGenerationWorker({execute: d.execute, provider: registerMockProvider({lookupSupported: false, generate: async () => ({bytes: good, sha256: sh(good), actualCents: 4, receipt: "r"}), lookup: async () => null}),
    storage: st.store, decoder: {kind: "image-decoder", decode: async () => { throw Error("boom"); }}, workerId: "w-dec2", lineageGate: syntheticLineageGate()});
  assert.equal((await w.runOnce({signal: new AbortController().signal})).state, "failed");
  assert.deepEqual([...st.objects.keys()], [refusedKeyFor(sh(good), "webp")]);
  assert.match(d.log.fails[0].note, /failed full decode: boom/);
});
await t("a storage readback refusal after generate keeps the bytes through a verified second write", async () => {
  const r = run({storage: store({failPuts: 1}), generate: async () => ({bytes: good, sha256: sh(good), actualCents: 4, receipt: "r"})});
  assert.equal((await r.go()).state, "failed");
  assert.deepEqual(refusedKeys(r.storage), [refusedKeyFor(sh(good), "webp")]);
  assert.match(r.d.log.fails[0].note, /private storage failed: storage 503/); assert.equal(r.d.log.completes, 0);
  const r2 = run({storage: store({corrupt: true}), generate: async () => ({bytes: good, sha256: sh(good), actualCents: 4, receipt: "r"})});
  assert.equal((await r2.go()).state, "failed");
  assert.match(r2.d.log.fails[0].note, /NOT KEPT: storage readback not verified/); assert.equal(r2.d.log.fails[0].retryable, false);
});
await t("refused bytes reported stored or read back as not private are never counted as kept", async () => {
  for (const [opts, re] of [[{publicPut: true}, /NOT KEPT: storage write not verified/], [{publicGet: true}, /NOT KEPT: storage readback not verified/]]) {
    const r = run({storage: store(opts), generate: async () => { throw billedError(); }});
    assert.equal((await r.go()).state, "failed");
    assert.equal(r.d.log.fails.length, 1); assert.equal(r.d.log.fails[0].retryable, false);
    assert.match(r.d.log.fails[0].note, re); assert.ok(!r.d.log.fails[0].note.includes(refusedKeyFor(sh(png), "png")));
    assert.equal(r.d.log.completes, 0);
  }
});
await t("a provider with lookup still requeues a transient storage failure without keeping anything", async () => {
  const r = run({lookupSupported: true, storage: store({failPuts: 1}), generate: async () => ({bytes: good, sha256: sh(good), actualCents: 4, receipt: "r"})});
  assert.equal((await r.go()).state, "queued"); assert.equal(r.storage.objects.size, 0); assert.equal(r.d.log.fails[0].retryable, true);
});
await t("a result that is accepted is stored only under its output key", async () => {
  const r = run({generate: async () => ({bytes: good, sha256: sh(good), actualCents: 4, receipt: "r"})});
  assert.equal((await r.go()).state, "succeeded");
  assert.deepEqual(refusedKeys(r.storage), ["mp-private/generation/" + sh(good) + ".webp"]); assert.equal(r.d.log.fails.length, 0);
});
await t("failureNote keeps its earlier format without a kept outcome, and stays within 256 characters", () => {
  const e = {message: "m", requestId: "req_x", pngSha256: "a".repeat(64), chargeCents: 5};
  assert.equal(failureNote(e), "[request req_x; png " + "a".repeat(64) + "; cents 5] m");
  assert.equal(failureNote({message: "plain"}), "plain");
  const long = failureNote({...e, requestId: "r".repeat(200), message: "x".repeat(400)}, {key: refusedKeyFor("a".repeat(64), "png")});
  assert.equal(long.length, 256); assert.ok(long.includes(refusedKeyFor("a".repeat(64), "png")));
});
await t("the database lineage is read before dispatch and handed to the provider", async () => {
  let got;
  const r = run({generate: async (job) => { got = job; return {bytes: good, sha256: sh(good), actualCents: 4, receipt: "r"}; }});
  assert.equal((await r.go()).state, "succeeded");
  assert.deepEqual(got.lineage, LINEAGE); assert.ok(Object.isFrozen(got.lineage));
  assert.equal(r.d.log.lineage, 2, "once before dispatch, once in settle");
});
await t("unavailable or malformed lineage fails the job before dispatch and never calls generate", async () => {
  for (const lineage of [null, "not json", {}, {...LINEAGE, extra: "e".repeat(64)}, {...LINEAGE, backgroundSha: "zz"}, {backgroundSha: LINEAGE.backgroundSha}]) {
    const r = run({lineage, generate: async () => { throw Error("must not be called"); }});
    const out = await r.go();
    assert.equal(out.state, "failed"); assert.equal(r.calls.generate, 0); assert.equal(r.d.log.dispatched, 0); assert.equal(r.d.log.completes, 0);
    assert.equal(r.d.log.fails.length, 1); assert.equal(r.d.log.fails[0].retryable, false); assert.match(r.d.log.fails[0].note, /lineage unavailable before dispatch/);
    assert.equal(r.storage.objects.size, 0);
  }
});
await t("the retained prefix is one constant and every refused key uses it", () => {
  assert.equal(REFUSED_KEY_PREFIX, "mp-private/generation/refused/");
  assert.ok(refusedKeyFor("a".repeat(64), "png").startsWith(REFUSED_KEY_PREFIX)); assert.ok(refusedKeyFor("a".repeat(64), "webp").startsWith(REFUSED_KEY_PREFIX));
});

const HIST = "9".repeat(64);
const gateOf = (digests) => {
  const bytes = new TextEncoder().encode(JSON.stringify({record_count: digests.length, records: digests.map((d) => ({sha256: d}))}));
  return loadHistoricalDigests(bytes, {schema: "mp-artwork-repository-pin-v1", manifest_sha256: sh(bytes), expected_records: digests.length});
};
await t("the worker refuses a job whose lineage reaches a historical digest, directly or through an ancestor, before dispatch", async () => {
  const gate = gateOf([HIST]);
  for (const parents of [{[LINEAGE.vehicleSourceSha]: [HIST]}, {[LINEAGE.backgroundSha]: ["e".repeat(64)], ["e".repeat(64)]: [HIST]}]) {
    const lineageGate = {gate, parentsOf: (d) => parents[d] ?? [], rootAttested: () => true};
    const r = run({lineageGate, generate: async () => { throw Error("must not be called"); }});
    const out = await r.go();
    assert.equal(out.state, "failed"); assert.equal(r.calls.generate, 0); assert.equal(r.d.log.dispatched, 0);
    assert.match(r.d.log.fails[0].note, /lineage refused before dispatch: lineage-reaches-historical-artwork/);
  }
  const direct = run({lineageGate: {gate: gateOf([LINEAGE.configurationSha]), parentsOf: () => [], rootAttested: () => true}, generate: async () => { throw Error("must not be called"); }});
  assert.equal((await direct.go()).state, "failed");
});
await t("an unknown ancestor record fails closed and a clean lineage dispatches", async () => {
  const gate = gateOf([HIST]);
  const unknown = run({lineageGate: {gate, parentsOf: () => null, rootAttested: () => true}, generate: async () => { throw Error("must not be called"); }});
  assert.equal((await unknown.go()).state, "failed"); assert.match(unknown.d.log.fails[0].note, /lineage-record-missing/);
  const clean = run({lineageGate: {gate, parentsOf: () => [], rootAttested: () => true}, generate: async () => ({bytes: good, sha256: sh(good), actualCents: 4, receipt: "r1"})});
  assert.equal((await clean.go()).state, "succeeded"); assert.equal(clean.calls.generate, 1);
});
await t("a provider output whose digest is historical is refused and never registered", async () => {
  const r = run({lineageGate: {gate: gateOf([sh(good)]), parentsOf: () => [], rootAttested: () => true}, generate: async () => ({bytes: good, sha256: sh(good), actualCents: 4, receipt: "r1"})});
  const out = await r.go();
  assert.equal(out.state, "failed"); assert.equal(r.d.log.completes, 0);
});
await t("a worker built with an unverified gate or no parent lookup is refused at construction", () => {
  const base = {execute: async () => [], provider: registerMockProvider({generate: async () => null, lookup: async () => null}), storage: store().store, decoder, workerId: "w-x"};
  assert.throws(() => createGenerationWorker({...base, lineageGate: {gate: {ok: false}, parentsOf: () => []}}), /lineage gate/);
  assert.throws(() => createGenerationWorker({...base, lineageGate: {gate: gateOf([HIST])}}), /lineage gate/);
  assert.throws(() => createGenerationWorker({...base, lineageGate: {}}), /lineage gate/);
});
await t("a non-mock provider is refused at construction without the lineage gate, independently of the provider lock", () => {
  const base = {execute: async () => [], storage: store().store, decoder, workerId: "w-nm"};
  const gate = gateOf([HIST]);
  for (const provider of [{kind: "mock", generate() {}, lookup() {}}, {kind: "live", generate() {}, lookup() {}}, {[Symbol.for("marketpass.openai-provider-port")]: true, generate() {}, lookup() {}}]) {
    for (const lineageGate of [undefined, null, {}, {gate: {ok: false}, parentsOf: () => []}, {gate, parentsOf: null}]) {
      assert.throws(() => createGenerationWorker({...base, provider, ...(lineageGate === undefined ? {} : {lineageGate})}), /lineage gate required for a non-mock provider/);
    }
    let err = null;
    try { createGenerationWorker({...base, provider, lineageGate: {gate, parentsOf: () => [], rootAttested: () => true}}); } catch (e) { err = e; }
    assert.ok(err); assert.match(err.message, /locked in this build/); assert.doesNotMatch(err.message, /lineage gate required/);
  }
  const mock = registerMockProvider({generate: async () => null, lookup: async () => null});
  assert.equal(typeof createGenerationWorker({...base, provider: mock, lineageGate: {gate, parentsOf: () => [], rootAttested: () => true}}).runOnce, "function");
});
await t("every worker, a registered mock included, is refused at construction without a complete lineage gate", () => {
  const base = {execute: async () => [], storage: store().store, decoder, workerId: "w-m", provider: registerMockProvider({generate: async () => null, lookup: async () => null})};
  const gate = gateOf([HIST]);
  for (const lineageGate of [undefined, null, {gate, parentsOf: () => []}, {gate, rootAttested: () => true}, {parentsOf: () => [], rootAttested: () => true}]) {
    assert.throws(() => createGenerationWorker({...base, ...(lineageGate === undefined ? {} : {lineageGate})}), /lineage gate required/);
  }
});
await t("a parentless lineage digest without a root attestation is refused before dispatch", async () => {
  const r = run({lineageGate: {gate: gateOf([HIST]), parentsOf: () => [], rootAttested: () => false}, generate: async () => { throw Error("must not be called"); }});
  assert.equal((await r.go()).state, "failed"); assert.equal(r.calls.generate, 0);
  assert.match(r.d.log.fails[0].note, /lineage-not-recorded/);
});
const manifest = (digests) => {
  const bytes = new TextEncoder().encode(JSON.stringify({record_count: digests.length, records: digests.map((d) => ({sha256: d}))}));
  return {manifestBytes: bytes, pin: {schema: "mp-artwork-repository-pin-v1", manifest_sha256: sh(bytes), expected_records: digests.length}};
};
const RECEIPT = "e".repeat(64);
const attested = {records: Object.fromEntries(Object.values(LINEAGE).map((d, i) => [d, {origin: "original-provider-generation", providerReceiptSha256: (i + 1).toString(16).repeat(64)}])),
  registry: [], receipts: new Map(Object.values(LINEAGE).map((d, i) => [(i + 1).toString(16).repeat(64), d]))};
function serverRun({ancestry, generate, historical = manifest([HIST]), trust = attested}) {
  const d = db(LINEAGE, ancestry), calls = {generate: 0};
  const provider = registerMockProvider({lookupSupported: false, generate: async (...a) => { calls.generate++; return generate(...a); }, lookup: async () => null});
  const worker = createServerGenerationWorker({execute: d.execute, provider, storage: store().store, decoder, workerId: "w-server", historical, trust});
  return {d, calls, go: () => worker.runOnce({signal: new AbortController().signal})};
}
await t("the server construction path reads each job's ancestry through the worker executor before dispatch", async () => {
  const r = serverRun({ancestry: [], generate: async () => ({bytes: good, sha256: sh(good), actualCents: 4, receipt: "r1"})});
  assert.equal((await r.go()).state, "succeeded"); assert.equal(r.calls.generate, 1);
  assert.deepEqual(r.d.log.ancestry, ["{" + Object.values({backgroundSha: LINEAGE.backgroundSha, compositionSha: LINEAGE.compositionSha, configurationSha: LINEAGE.configurationSha, vehicleSourceSha: LINEAGE.vehicleSourceSha}).join(",") + "}"]);
});
await t("server ancestry that reaches a historical digest refuses before dispatch", async () => {
  const r = serverRun({ancestry: [{child_sha: LINEAGE.backgroundSha, parent_sha: HIST}], generate: async () => { throw Error("must not be called"); }});
  assert.equal((await r.go()).state, "failed"); assert.equal(r.calls.generate, 0); assert.equal(r.d.log.dispatched, 0);
  assert.match(r.d.log.fails[0].note, /lineage-reaches-historical-artwork/);
});
await t("an unreadable ancestry or an unattested root refuses before dispatch", async () => {
  const e = serverRun({ancestry: Error("statement timeout"), generate: async () => { throw Error("must not be called"); }});
  assert.equal((await e.go()).state, "failed"); assert.match(e.d.log.fails[0].note, /lineage ancestry unavailable before dispatch/); assert.equal(e.d.log.dispatched, 0);
  const u = serverRun({ancestry: [], trust: {records: {}, registry: [], receipts: new Map()}, generate: async () => { throw Error("must not be called"); }});
  assert.equal((await u.go()).state, "failed"); assert.match(u.d.log.fails[0].note, /lineage-record-missing|lineage-not-recorded/); assert.equal(u.calls.generate, 0);
});
await t("the server construction path refuses a substituted manifest, missing trust or a non-mock provider", () => {
  const base = {execute: async () => [], storage: store().store, decoder, workerId: "w-s", provider: registerMockProvider({generate: async () => null, lookup: async () => null}), trust: attested};
  const h = manifest([HIST]);
  assert.throws(() => createServerGenerationWorker({...base, historical: {manifestBytes: h.manifestBytes, pin: {...h.pin, manifest_sha256: "0".repeat(64)}}}), /historical gate refused/);
  assert.throws(() => createServerGenerationWorker({...base, historical: h, trust: undefined}), /registry and receipts/);
  assert.throws(() => createServerGenerationWorker({...base, historical: h, provider: {kind: "live", generate() {}, lookup() {}}}), /locked in this build/);
  assert.throws(() => createGenerationWorker({...base, lineageGate: {gate: gateOf([HIST]), parentsOf: () => [], rootAttested: () => true, ancestry: "server"}}), /lineage gate required/);
});
await t("two concurrent jobs on one server worker are each checked against their own ancestry", async () => {
  const A = "71000000-0000-4000-8000-0000000000a1", B = "71000000-0000-4000-8000-0000000000b1";
  const linB = {...LINEAGE, backgroundSha: "f".repeat(64)};
  const trust = {records: Object.fromEntries([...Object.values(LINEAGE), linB.backgroundSha].map((d) => [d, {origin: "owner-supplied-reference", registryId: "syn-" + d.slice(0, 6), registrySha256: d}])),
    registry: new Set([...Object.values(LINEAGE), linB.backgroundSha]), receipts: new Map()};
  const queue = [A, B], fails = [], dispatched = [];
  let release; const barrier = new Promise((r) => { release = r; }); let waiting = 0;
  const execute = async (sql, params) => {
    if (sql.includes("mp_generation_claim")) { const id = queue.shift(); return id ? [{job_id: id, lease_token: LEASE, dispatch_key: null, reconcile: false, attempt: 1, spec: SPEC, provider: "mock", model: "m", reserved_cents: 4}] : []; }
    if (sql.includes("job_lineage")) return [{lineage: params[0] === A ? LINEAGE : linB}];
    if (sql.includes("mp_generation_lineage_ancestry")) {
      const rows = params[0].includes(LINEAGE.backgroundSha) ? [{child_sha: LINEAGE.backgroundSha, parent_sha: HIST}] : [];
      if (++waiting === 2) release();
      await barrier;
      return rows;
    }
    if (sql.includes("mark_dispatched")) { dispatched.push(params[0]); return [{dispatch_key: "mpg:" + params[0]}]; }
    if (sql.includes("complete_private")) return [{outcome: "succeeded"}];
    if (sql.includes("mp_generation_fail")) { fails.push({job: params[0], note: params[2]}); return [{outcome: "failed"}]; }
    throw Error("unexpected sql");
  };
  const h = manifest([HIST]);
  const provider = registerMockProvider({lookupSupported: false, generate: async () => ({bytes: good, sha256: sh(good), actualCents: 4, receipt: "r"}), lookup: async () => null});
  const w = createServerGenerationWorker({execute, provider, storage: store().store, decoder, workerId: "w-conc", historical: h, trust});
  const sig = () => ({signal: new AbortController().signal});
  const [ra, rb] = await Promise.all([w.runOnce(sig()), w.runOnce(sig())]);
  assert.equal(ra.job, A); assert.equal(ra.state, "failed", "job A's own ancestry reaches a historical digest");
  assert.match(fails.find((f) => f.job === A).note, /lineage-reaches-historical-artwork/);
  assert.equal(rb.state, "succeeded"); assert.deepEqual(dispatched, [B]);
});
console.log(n + " generation worker retention cases passed (mock storage, no database, no network)");
