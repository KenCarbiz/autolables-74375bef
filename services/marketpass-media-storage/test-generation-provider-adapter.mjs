import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {REAL_DISPATCH_ENABLED, prepareDispatch, interpretResponse, createRealProviderAdapter} from "./generation-provider-adapter.mjs";
import {createGenerationWorker} from "./generation-worker.mjs";
import {syntheticWebp} from "./webp-inspect.mjs";

const sha = (b) => createHash("sha256").update(b).digest("hex");
const d = (c) => c.repeat(64);
const SPEC = {oem: "infiniti", configurationSha: d("c"), compositionSha: d("a"), backgroundSha: d("b"), cameraFingerprint: d("f"),
  deviceProfile: "inventory-oem-classic-3x2", width: 1920, height: 1280};
const JOB = {dispatchKey: "dispatch-0001-abcdef", spec: SPEC};
const ID = {provider: "test-provider", model: "test-model", modelRevision: "r1", maxChargeCents: 40};
const ledger = () => { const m = new Map(); return {chargesFor: (k) => m.get(k) ?? [], record: (k, c) => m.set(k, [...(m.get(k) ?? []), c]), m}; };
const answer = (prepared, over = {}) => { const bytes = syntheticWebp(prepared.body.width, prepared.body.height, prepared.requestSha);
  return {idempotencyKey: prepared.idempotencyKey, requestSha: prepared.requestSha, bytes, sha256: sha(bytes), width: prepared.body.width, height: prepared.body.height, charge: {id: "ch_1", cents: 30}, ...over}; };
// A transport that is fake by construction: it holds results in memory and has no network code.
const fake = (script) => { const store = new Map(); let sends = 0;
  return {kind: "certification-fake", get sends() { return sends; }, store,
    async send(p) { sends++; const r = await script(p, sends); if (r?.idempotencyKey) store.set(p.idempotencyKey, r); return r; },
    async find(k) { return store.get(k) ?? null; }}; };
let n = 0;
const t = async (name, fn) => { await fn(); n++; };

await t("real dispatch is disabled in this build", () => assert.equal(REAL_DISPATCH_ENABLED, false));
await t("a non-certification transport is locked for generate and lookup", async () => {
  let called = false;
  const real = {kind: "https", send: async () => { called = true; }, find: async () => { called = true; }};
  const a = createRealProviderAdapter({transport: real, ledger: ledger(), ...ID});
  await assert.rejects(a.generate(JOB), /locked/);
  await assert.rejects(a.lookup(JOB.dispatchKey), /locked/);
  assert.equal(called, false);
});
await t("the worker refuses the real adapter outright", () => {
  const a = createRealProviderAdapter({transport: fake(() => null), ledger: ledger(), ...ID});
  assert.throws(() => createGenerationWorker({execute: async () => [], provider: a, storage: {kind: "private", put() {}, get() {}},
    decoder: {kind: "image-decoder", decode() {}}, workerId: "w1"}), /only a mock provider/);
});
await t("requests are exact and reproducible", () => {
  const a = prepareDispatch({...JOB, model: "m"}, ID), b = prepareDispatch({...JOB, model: "m"}, ID);
  assert.equal(a.requestSha, b.requestSha); assert.equal(a.seed, b.seed);
  assert.equal(a.idempotencyKey, JOB.dispatchKey);
  for (const k of ["configurationSha", "compositionSha", "backgroundSha", "cameraFingerprint"])
    assert.notEqual(prepareDispatch({...JOB, spec: {...SPEC, [k]: d("9")}, model: "m"}, ID).requestSha, a.requestSha, k);
  assert.notEqual(prepareDispatch({...JOB, model: "m"}, {...ID, modelRevision: "r2"}).requestSha, a.requestSha);
});
await t("incomplete or invalid specs are refused before dispatch", () => {
  for (const k of ["oem", "configurationSha", "backgroundSha", "cameraFingerprint", "width"]) {
    const s = {...SPEC}; delete s[k];
    assert.throws(() => prepareDispatch({...JOB, spec: s, model: "m"}, ID), /missing/);
  }
  assert.throws(() => prepareDispatch({...JOB, spec: {...SPEC, cameraFingerprint: "estimated"}, model: "m"}, ID), /not a digest/);
  assert.throws(() => prepareDispatch({...JOB, spec: {...SPEC, width: 20000}, model: "m"}, ID), /native geometry/);
  assert.throws(() => prepareDispatch({...JOB, spec: {...SPEC, destination: "customer-room"}, model: "m"}, ID), /Customer Room/);
  assert.throws(() => prepareDispatch({...JOB, model: "m"}, {...ID, maxChargeCents: 0}), /ceiling/);
});
await t("responses must answer exactly this request", () => {
  const p = prepareDispatch({...JOB, model: "m"}, ID);
  assert.equal(interpretResponse(p, answer(p), ID).actualCents, 30);
  assert.throws(() => interpretResponse(p, answer(p, {idempotencyKey: "dispatch-other-000000"}), ID), /another dispatch/);
  assert.throws(() => interpretResponse(p, answer(p, {requestSha: d("0")}), ID), /another request/);
  assert.throws(() => interpretResponse(p, answer(p, {sha256: d("0")}), ID), /digest does not match/);
  const wrong = syntheticWebp(1280, 1280, "x");
  assert.throws(() => interpretResponse(p, answer(p, {bytes: wrong, sha256: sha(wrong)}), ID), /native canvas/);
  const junk = new Uint8Array([1, 2, 3, 4]);
  assert.throws(() => interpretResponse(p, answer(p, {bytes: junk, sha256: sha(junk)}), ID), /refused/);
  assert.throws(() => interpretResponse(p, answer(p, {charge: {id: "ch_1", cents: 41}}), ID), /exceeds the reserved ceiling/);
  assert.throws(() => interpretResponse(p, answer(p, {charge: null}), ID), /reconcilable charge/);
  assert.equal(interpretResponse(p, answer(p), ID).productionEligible, false);
});
await t("certification path generates once and reconciles the actual charge", async () => {
  const tr = fake((p) => answer(p)); const l = ledger();
  const r = await createRealProviderAdapter({transport: tr, ledger: l, ...ID}).generate(JOB);
  assert.equal(tr.sends, 1); assert.equal(r.actualCents, 30); assert.match(r.receipt, /^ch_1\|[a-f0-9]{64}$/);
  assert.deepEqual(l.m.get(JOB.dispatchKey), ["ch_1"]);
});
await t("a transient failure after the provider accepted is resolved by lookup, not a second send", async () => {
  const tr = fake(async (p, i) => { if (i === 1) { tr.store.set(p.idempotencyKey, answer(p)); throw Object.assign(Error("timeout"), {status: 504}); } return answer(p); });
  const r = await createRealProviderAdapter({transport: tr, ledger: ledger(), ...ID}).generate(JOB);
  assert.equal(tr.sends, 1); assert.equal(r.actualCents, 30);
});
await t("retries stop at the limit and stay retryable", async () => {
  const tr = fake(() => { throw Object.assign(Error("down"), {status: 503}); });
  await assert.rejects(createRealProviderAdapter({transport: tr, ledger: ledger(), ...ID, maxAttempts: 3}).generate(JOB), (e) => e.retryable === true && /after 3/.test(e.message));
  assert.equal(tr.sends, 3);
});
await t("client errors are not retried", async () => {
  const tr = fake(() => { throw Object.assign(Error("bad"), {status: 400}); });
  await assert.rejects(createRealProviderAdapter({transport: tr, ledger: ledger(), ...ID}).generate(JOB), (e) => e.retryable === false);
  assert.equal(tr.sends, 1);
});
await t("a second charge for one dispatch is detected", async () => {
  const l = ledger(); l.record(JOB.dispatchKey, "ch_earlier");
  const tr = fake((p) => answer(p, {charge: {id: "ch_2", cents: 30}}));
  await assert.rejects(createRealProviderAdapter({transport: tr, ledger: l, ...ID}).generate(JOB), /duplicate charge/);
});
await t("reconcile lookup returns the recorded result or nothing", async () => {
  const tr = fake((p) => answer(p)); const l = ledger();
  const a = createRealProviderAdapter({transport: tr, ledger: l, ...ID});
  assert.equal(await a.lookup("dispatch-missing-00000"), null);
  await a.generate(JOB);
  const again = await a.lookup(JOB.dispatchKey);
  assert.equal(again.chargeId, "ch_1"); assert.deepEqual(l.m.get(JOB.dispatchKey), ["ch_1"]);
});
await t("the adapter requires a charge ledger and identity", () => {
  assert.throws(() => createRealProviderAdapter({transport: fake(() => null), ...ID}), /ledger/);
  assert.throws(() => createRealProviderAdapter({transport: fake(() => null), ledger: ledger(), ...ID, provider: 1}), /identity/);
});
console.log(`${n} real-provider adapter cases passed (dispatch locked; certification transport only; no network, no spend)`);
