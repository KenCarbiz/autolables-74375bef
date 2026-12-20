import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {REAL_DISPATCH_ENABLED, prepareDispatch, trustedRecord, interpretResponse, createRealProviderAdapter, createSqlProviderStore, canonical, certificationTransport} from "./generation-provider-adapter.mjs";
import {createGenerationWorker} from "./generation-worker.mjs";
import {syntheticWebp} from "./webp-inspect.mjs";

const sha = (b) => createHash("sha256").update(b).digest("hex");
const d = (c) => c.repeat(64);
const SPEC = {oem: "infiniti", configurationSha: d("c"), compositionSha: d("a"), backgroundSha: d("b"), cameraFingerprint: d("f"),
  deviceProfile: "inventory-oem-classic-3x2", width: 1920, height: 1280};
const JOB = {dispatchKey: "mpg:dispatch-0001-abcdef", spec: SPEC};
const ID = {provider: "test-provider", model: "test-model", modelRevision: "r1", maxChargeCents: 40};
const IDENT = {provider: ID.provider, model: ID.model, modelRevision: ID.modelRevision};
// In-memory store with the SQL semantics: one request record per dispatch, one charge per dispatch.
const memStore = () => { const req = new Map(), ch = new Map(); return {req, ch,
  async record(p) { const o = req.get(p.idempotencyKey); if (o) { if (o.requestSha === p.requestSha && canonical(o.body) === canonical(p.body)) return "same"; throw Error("conflicting request record for this dispatch"); }
    req.set(p.idempotencyKey, {dispatchKey: p.idempotencyKey, requestSha: p.requestSha, modelRevision: p.modelRevision, body: JSON.parse(canonical(p.body))}); return "recorded"; },
  async get(k) { const r = req.get(k), c = ch.get(k); return r ? {...structuredClone(r), charge: c ? {chargeId: c.id, cents: c.cents} : null} : null; },
  async claimCharge(k, id, cents) { if (!req.has(k)) throw Error("no recorded request"); if (cents > req.get(k).body.maxChargeCents) throw Error("charge exceeds the reserved ceiling");
    const o = ch.get(k); if (!o) { if ([...ch.values()].some((x) => x.id === id)) throw Error("duplicate charge for one dispatch"); ch.set(k, {id, cents}); return "recorded"; }
    if (o.id === id && o.cents === cents) return "same"; throw Error("duplicate charge for one dispatch"); } }; };
const answer = (rec, over = {}) => { const b = rec.body; const bytes = syntheticWebp(b.width, b.height, rec.requestSha);
  return {idempotencyKey: rec.idempotencyKey ?? rec.dispatchKey, requestSha: rec.requestSha, provider: b.provider, model: b.model, modelRevision: b.modelRevision,
    echo: Object.fromEntries(["oem", "configurationSha", "compositionSha", "backgroundSha", "cameraFingerprint", "deviceProfile", "width", "height"].map((k) => [k, b[k]])),
    bytes, sha256: sha(bytes), charge: {id: "ch_1", cents: 30}, ...over}; };
const fake = (script) => { const kept = new Map(); let sends = 0;
  const t = certificationTransport({async send(rec, o) { sends++; const r = await script(rec, sends); if (r?.idempotencyKey) kept.set(rec.idempotencyKey, r); return r; },
    async find(k) { return kept.get(k) ?? null; }});
  return {transport: t, kept, get sends() { return sends; }, send: t.send, find: t.find, kind: t.kind}; };
const adapter = (transport, store, over = {}) => createRealProviderAdapter({transport: transport.transport ?? transport, store, ...ID, ...over});
const recordedFor = async (store) => { const p = prepareDispatch({...JOB, model: ID.model}, ID); await store.record(p); return trustedRecord(await store.get(p.idempotencyKey), p.idempotencyKey, IDENT); };
let n = 0;
const t = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error("FAILED " + name); throw e; } };

await t("real dispatch is disabled in this build", () => assert.equal(REAL_DISPATCH_ENABLED, false));
await t("a non-certification transport is locked for generate and lookup", async () => {
  let called = false;
  const real = {kind: "https", send: async () => { called = true; }, find: async () => { called = true; }};
  const a = adapter(real, memStore());
  await assert.rejects(a.generate(JOB), /locked/); await assert.rejects(a.lookup(JOB.dispatchKey), /locked/);
  assert.equal(called, false);
});
await t("a transport that only labels itself certification-fake is still locked", async () => {
  let called = false;
  const forged = {kind: "certification-fake", send: async () => { called = true; }, find: async () => { called = true; }};
  const a = createRealProviderAdapter({transport: forged, store: memStore(), ...ID});
  await assert.rejects(a.generate(JOB), /locked/); await assert.rejects(a.lookup(JOB.dispatchKey), /locked/);
  assert.equal(called, false);
});
await t("the worker refuses the real adapter outright", () => {
  assert.throws(() => createGenerationWorker({execute: async () => [], provider: adapter(fake(() => null), memStore()), storage: {kind: "private", put() {}, get() {}},
    decoder: {kind: "image-decoder", decode() {}}, workerId: "w1"}), /only a mock provider/);
});
await t("a durable request store is mandatory", () => {
  assert.throws(() => createRealProviderAdapter({transport: fake(() => null), ...ID}), /durable request store/);
  assert.throws(() => createRealProviderAdapter({transport: fake(() => null), store: {record() {}, get() {}}, ...ID}), /durable request store/);
});
await t("requests are exact and reproducible", () => {
  const a = prepareDispatch({...JOB, model: "m"}, ID), b = prepareDispatch({...JOB, model: "m"}, ID);
  assert.equal(a.requestSha, b.requestSha); assert.equal(a.body.seed, b.body.seed);
  for (const k of ["configurationSha", "compositionSha", "backgroundSha", "cameraFingerprint"])
    assert.notEqual(prepareDispatch({...JOB, spec: {...SPEC, [k]: d("9")}, model: "m"}, ID).requestSha, a.requestSha, k);
  assert.notEqual(prepareDispatch({...JOB, model: "m"}, {...ID, modelRevision: "r2"}).requestSha, a.requestSha);
  assert.throws(() => prepareDispatch({...JOB, spec: {...SPEC, cameraFingerprint: "estimated"}, model: "m"}, ID), /not a digest/);
  assert.throws(() => prepareDispatch({...JOB, spec: {...SPEC, destination: "customer-room"}, model: "m"}, ID), /Customer Room/);
});
await t("the request is recorded durably before anything is sent", async () => {
  const s = memStore(); let recordedBeforeSend = false;
  const tr = fake((rec) => { recordedBeforeSend = s.req.has(rec.idempotencyKey); return answer(rec); });
  const r = await adapter(tr, s).generate(JOB);
  assert.equal(recordedBeforeSend, true); assert.equal(r.actualCents, 30); assert.deepEqual(s.ch.get(JOB.dispatchKey), {id: "ch_1", cents: 30});
});
await t("a conflicting request record fails closed and sends nothing", async () => {
  const s = memStore(); await s.record(prepareDispatch({...JOB, model: ID.model}, {...ID, maxChargeCents: 39}));
  const tr = fake((rec) => answer(rec));
  await assert.rejects(adapter(tr, s).generate(JOB), /conflicting request record/); assert.equal(tr.sends, 0);
});
await t("a request already recorded is looked up before any send", async () => {
  const s = memStore(); const tr = fake((rec) => answer(rec)); const a = adapter(tr, s);
  await a.generate(JOB); const again = await a.generate(JOB);
  assert.equal(tr.sends, 1); assert.equal(again.chargeId, "ch_1");
});
await t("lookup without a durable request record fails closed", async () => {
  const tr = fake((rec) => answer(rec)); tr.kept.set(JOB.dispatchKey, answer({...prepareDispatch({...JOB, model: ID.model}, ID)}));
  await assert.rejects(adapter(tr, memStore()).lookup(JOB.dispatchKey), (e) => e.retryable === false && /no durable request record/.test(e.message));
});
await t("lookup never reconstructs the request from the provider's answer", async () => {
  const s = memStore(); const rec = await recordedFor(s);
  const fakeReq = prepareDispatch({...JOB, spec: {...SPEC, width: 1280, height: 1280, deviceProfile: "inventory-oem-classic-square"}, model: ID.model}, ID);
  const tr = fake(() => null); tr.kept.set(JOB.dispatchKey, answer({...fakeReq, idempotencyKey: JOB.dispatchKey}));
  await assert.rejects(adapter(tr, s).lookup(JOB.dispatchKey), /another request/);
  assert.equal(s.ch.size, 0);
  tr.kept.set(JOB.dispatchKey, answer(rec, {requestSha: fakeReq.requestSha}));
  await assert.rejects(adapter(tr, s).lookup(JOB.dispatchKey), /another request/);
});
await t("a tampered stored record is refused", async () => {
  const s = memStore(); await recordedFor(s);
  s.req.get(JOB.dispatchKey).body.maxChargeCents = 4000;
  const tr = fake(() => null); tr.kept.set(JOB.dispatchKey, {});
  await assert.rejects(adapter(tr, s).lookup(JOB.dispatchKey), /does not match its digest/);
});
await t("a record made for another provider, model or revision is refused", async () => {
  const s = memStore(); await recordedFor(s);
  const tr = fake(() => null);
  for (const over of [{provider: "other"}, {model: "other"}, {modelRevision: "r2"}])
    await assert.rejects(adapter(tr, s, over).lookup(JOB.dispatchKey), /another provider or model revision/);
});
await t("a record filed under another dispatch key is refused", async () => {
  const rec = {...(await (async () => { const s = memStore(); await recordedFor(s); return s.get(JOB.dispatchKey); })()), dispatchKey: "mpg:other-dispatch-000"};
  assert.throws(() => trustedRecord(rec, JOB.dispatchKey, IDENT), /another dispatch/);
});
await t("every identity field of the answer is checked against the stored original", async () => {
  const s = memStore(); const rec = await recordedFor(s);
  const bad = {oem: "nissan", configurationSha: d("1"), compositionSha: d("2"), backgroundSha: d("3"), cameraFingerprint: d("4"), deviceProfile: "inventory-oem-classic-4x3", width: 1280, height: 1440};
  for (const [k, v] of Object.entries(bad)) {
    const res = answer(rec); res.echo = {...res.echo, [k]: v};
    assert.throws(() => interpretResponse(rec, res), new RegExp("echo differs from the request: " + k));
  }
  assert.throws(() => interpretResponse(rec, answer(rec, {echo: undefined})), /does not echo/);
  for (const over of [{provider: "x"}, {model: "x"}, {modelRevision: "r9"}]) assert.throws(() => interpretResponse(rec, answer(rec, over)), /another provider or model revision/);
  assert.throws(() => interpretResponse(rec, answer(rec, {idempotencyKey: "mpg:other-dispatch-000"})), /another dispatch/);
});
await t("the image must be the stored native canvas, whatever the answer claims", async () => {
  const s = memStore(); const rec = await recordedFor(s);
  const wrong = syntheticWebp(1920, 1440, "x");
  assert.throws(() => interpretResponse(rec, answer(rec, {bytes: wrong, sha256: sha(wrong)})), /native canvas/);
  assert.throws(() => interpretResponse(rec, answer(rec, {sha256: d("0")})), /digest does not match/);
});
await t("the ceiling comes from the stored record, not the adapter's configuration", async () => {
  const s = memStore(); const rec = await recordedFor(s);
  const tr = fake(() => null); tr.kept.set(JOB.dispatchKey, answer(rec, {charge: {id: "ch_9", cents: 41}}));
  await assert.rejects(adapter(tr, s, {maxChargeCents: 5000}).lookup(JOB.dispatchKey), /exceeds the reserved ceiling/);
  assert.equal(s.ch.size, 0);
});
await t("a second charge for one dispatch fails closed", async () => {
  const s = memStore(); const tr = fake((rec) => answer(rec)); await adapter(tr, s).generate(JOB);
  tr.kept.set(JOB.dispatchKey, answer(await recordedFor(s), {charge: {id: "ch_2", cents: 30}}));
  await assert.rejects(adapter(tr, s).lookup(JOB.dispatchKey), /duplicate charge/);
  assert.deepEqual(s.ch.get(JOB.dispatchKey), {id: "ch_1", cents: 30});
});
await t("a charge id reused across dispatches fails closed", async () => {
  const s = memStore(); const tr = fake((rec) => answer(rec)); await adapter(tr, s).generate(JOB);
  await assert.rejects(adapter(tr, s).generate({...JOB, dispatchKey: "mpg:dispatch-0002-abcdef"}), /duplicate charge/);
});
await t("an unexpected store outcome fails closed", async () => {
  const s = memStore(); s.claimCharge = async () => undefined;
  await assert.rejects(adapter(fake((rec) => answer(rec)), s).generate(JOB), /could not be recorded/);
  const s2 = memStore(); s2.record = async () => "maybe";
  const tr = fake((rec) => answer(rec));
  await assert.rejects(adapter(tr, s2).generate(JOB), /could not be recorded/); assert.equal(tr.sends, 0);
});
await t("a transient failure after acceptance resolves by lookup, not a second send", async () => {
  const s = memStore();
  const tr = fake(async (rec, i) => { if (i === 1) { tr.kept.set(rec.idempotencyKey, answer(rec)); throw Object.assign(Error("timeout"), {status: 504}); } return answer(rec); });
  const r = await adapter(tr, s).generate(JOB);
  assert.equal(tr.sends, 1); assert.equal(r.actualCents, 30);
});
await t("retries stop at the limit; client errors are not retried", async () => {
  const tr = fake(() => { throw Object.assign(Error("down"), {status: 503}); });
  await assert.rejects(adapter(tr, memStore(), {maxAttempts: 3}).generate(JOB), (e) => e.retryable === true && /after 3/.test(e.message));
  assert.equal(tr.sends, 3);
  const tr2 = fake(() => { throw Object.assign(Error("bad"), {status: 400}); });
  await assert.rejects(adapter(tr2, memStore()).generate(JOB), (e) => e.retryable === false); assert.equal(tr2.sends, 1);
});
await t("reconcile lookup returns the recorded result or nothing", async () => {
  const s = memStore(); const tr = fake((rec) => answer(rec)); const a = adapter(tr, s);
  await s.record(prepareDispatch({...JOB, dispatchKey: "mpg:never-sent-00000", model: ID.model}, ID));
  assert.equal(await a.lookup("mpg:never-sent-00000"), null);
  await a.generate(JOB);
  assert.equal((await a.lookup(JOB.dispatchKey)).chargeId, "ch_1");
});
await t("a charged dispatch with a missing provider result is never sent again, even after restart", async () => {
  const s = memStore(); const tr = fake((rec) => answer(rec));
  await adapter(tr, s).generate(JOB); tr.kept.clear();
  for (let i = 0; i < 2; i++) {
    await assert.rejects(adapter(tr, s).generate(JOB), (e) => e.retryable === true && /already charged.*reconciliation required/.test(e.message));
    assert.equal(tr.sends, 1);
  }
  tr.kept.set(JOB.dispatchKey, answer(await recordedFor(s)));
  assert.equal((await adapter(tr, s).generate(JOB)).chargeId, "ch_1");
  assert.equal(tr.sends, 1); assert.equal(s.ch.size, 1);
});
await t("a zero-cent recorded charge also prevents another send", async () => {
  const s = memStore(); await recordedFor(s); await s.claimCharge(JOB.dispatchKey, "ch_free", 0);
  const tr = fake((rec) => answer(rec));
  await assert.rejects(adapter(tr, s).generate(JOB), /already charged/);
  assert.equal(tr.sends, 0);
});
await t("a charge recorded while lookup is pending prevents another send", async () => {
  const s = memStore(); await recordedFor(s); let sends = 0;
  const tr = certificationTransport({async find() { await s.claimCharge(JOB.dispatchKey, "ch_parallel", 30); return null; },
    async send(rec) { sends++; return answer(rec); }});
  await assert.rejects(adapter(tr, s).generate(JOB), /already charged/); assert.equal(sends, 0);
});
await t("a charge recorded during a send failure prevents the retry from sending", async () => {
  const s = memStore(); const tr = fake(async () => {
    await s.claimCharge(JOB.dispatchKey, "ch_after_timeout", 30); throw Object.assign(Error("timeout"), {status: 504});
  });
  await assert.rejects(adapter(tr, s).generate(JOB), /already charged/); assert.equal(tr.sends, 1);
});
await t("malformed durable charges fail closed before provider calls", async () => {
  for (const charge of [{}, {chargeId: "bad", cents: 0}, {chargeId: "ch_1", cents: -1},
    {chargeId: "ch_1", cents: 41}, {chargeId: "ch_1", cents: 0.5}]) {
    const s = memStore(); await recordedFor(s); const get = s.get;
    s.get = async (k) => ({...await get(k), charge}); let calls = 0;
    const tr = certificationTransport({async send() { calls++; }, async find() { calls++; }});
    await assert.rejects(adapter(tr, s).generate(JOB), /invalid durable charge/); assert.equal(calls, 0);
  }
});
await t("the SQL store preserves charge evidence in its request read", async () => {
  const s = memStore(); await recordedFor(s); await s.claimCharge(JOB.dispatchKey, "ch_1", 30);
  const st = createSqlProviderStore(async () => [{record: JSON.stringify(await s.get(JOB.dispatchKey))}]);
  const rec = trustedRecord(await st.get(JOB.dispatchKey), JOB.dispatchKey, IDENT);
  assert.deepEqual(rec.charge, {chargeId: "ch_1", cents: 30});
});
await t("the SQL store calls only the proposed reconciliation functions", async () => {
  const calls = []; const st = createSqlProviderStore(async (sql, params) => { calls.push([sql, params]); return [{outcome: "recorded", record: null}]; });
  const p = prepareDispatch({...JOB, model: ID.model}, ID);
  await st.record(p); await st.get(JOB.dispatchKey); await st.claimCharge(JOB.dispatchKey, "ch_1", 30);
  assert.match(calls[0][0], /mp_generation_record_provider_request/); assert.deepEqual(calls[0][1].slice(0, 3), [JOB.dispatchKey, p.requestSha, "r1"]);
  assert.equal(calls[0][1][3], canonical(p.body));
  assert.match(calls[1][0], /mp_generation_provider_request\(/); assert.match(calls[2][0], /mp_generation_claim_provider_charge/);
});
console.log(`${n} real-provider adapter cases passed (dispatch locked; durable request evidence; certification transport only; no network, no spend)`);
