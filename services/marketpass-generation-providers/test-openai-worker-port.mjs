import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createOpenAIProviderPort} from "./openai-worker-port.mjs";
import {REAL_DISPATCH_ENABLED, buildRequest} from "./openai-image-provider.mjs";
import {prepareDispatch} from "../marketpass-media-storage/generation-provider-adapter.mjs";
import {createGenerationWorker, registerMockProvider} from "../marketpass-media-storage/generation-worker.mjs";
import {syntheticLineageGate} from "../marketpass-media-storage/lineage-test-fixtures.mjs";
import {registerOpenAIPortForTest} from "./test-support/openai-loopback.mjs";

const sharpSpec = process.env.ALX_SHARP_MODULE;
if (!sharpSpec) { console.log("SKIPPED: ALX_SHARP_MODULE is not set; the OpenAI worker port test needs sharp to build and convert a real PNG."); process.exit(0); }
const sharp = (await import(sharpSpec)).default;

const sha = (b) => createHash("sha256").update(b).digest("hex");
const c64 = (c) => c.repeat(64);
const MODEL = "gpt-image-2.6-sunburst";
const spec = {oem: "infiniti", configurationSha: c64("a"), compositionSha: c64("b"), backgroundSha: c64("c"), cameraFingerprint: c64("d"),
  deviceProfile: "inventory-oem-signature-4x3", width: 1920, height: 1440, destination: "inventory"};
const prepared = prepareDispatch({dispatchKey: "plan-key-0000000001", spec, model: MODEL}, {provider: "openai", modelRevision: "2026-12-16", maxChargeCents: 500});
const KEY = prepared.idempotencyKey;
const REQ_SHA = buildRequest(prepared, {model: MODEL, quality: "high", prompt: "native canvas", references: [{role: "approved-plate", sha256: c64("e")}]}).providerRequestSha;
const compose = async () => ({prepared, quality: "high", prompt: "native canvas", references: [{role: "approved-plate", sha256: c64("e")}]});

const raw = Buffer.alloc(1920 * 1440 * 3);
for (let i = 0; i < raw.length; i++) raw[i] = (((i / 3 | 0) % 1920) * 255 / 1920 + (i % 3) * 40) & 255;
const png = new Uint8Array(await sharp(raw, {raw: {width: 1920, height: 1440, channels: 3}}).png().toBuffer());
const rgbaSha = async (bytes) => sha(await sharp(bytes).ensureAlpha().raw().toBuffer());
const realPort = async (bytes) => {
  const webp = new Uint8Array(await sharp(bytes).webp({lossless: true}).toBuffer());
  return {webp, pngRgbaSha256: await rgbaSha(bytes), webpRgbaSha256: await rgbaSha(webp)};
};
const usage = {input_tokens: 1200, output_tokens: 6000, input_tokens_details: {image_tokens: 1000, text_tokens: 200}};
const ok = (over = {}) => ({status: 200, headers: {"X-Request-Id": "req_abc123"}, body: {model: MODEL, data: [{b64_json: Buffer.from(png).toString("base64")}], usage, ...over}});
const port = (send, toLosslessWebp = realPort) => createOpenAIProviderPort({send, toLosslessWebp, compose});
const job = {dispatchKey: KEY, spec, model: MODEL};
const sig = {signal: new AbortController().signal};
const rejected = async (send, over) => { try { await port(send, over).generate(job, sig); } catch (e) { return e; } assert.fail("expected a refusal"); };
let n = 0;
const t = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error("FAILED " + name); throw e; } };

await t("real dispatch stays disabled and lookup is unsupported", async () => {
  assert.equal(REAL_DISPATCH_ENABLED, false);
  const p = port(async () => ok());
  assert.equal(p.lookupSupported, false);
  await assert.rejects(p.lookup(KEY, sig), /lookup unsupported/);
  assert.throws(() => createOpenAIProviderPort({send: () => {}, compose}), TypeError);
});
await t("an accepted answer becomes verified lossless WebP bytes with digest, cents and a compact receipt", async () => {
  const r = await port(async () => ok()).generate(job, sig);
  assert.ok(r.bytes instanceof Uint8Array);
  assert.equal(Buffer.from(r.bytes.subarray(0, 4)).toString("latin1"), "RIFF");
  assert.equal(Buffer.from(r.bytes.subarray(8, 12)).toString("latin1"), "WEBP");
  assert.equal(r.sha256, sha(r.bytes));
  assert.equal(await rgbaSha(r.bytes), await rgbaSha(png));
  assert.ok(Number.isSafeInteger(r.actualCents) && r.actualCents > 0);
  assert.ok(r.receipt.length <= 256);
  const rc = JSON.parse(r.receipt);
  assert.deepEqual(rc, {v: 2, rid: "req_abc123", png: sha(png), req: REQ_SHA, model: MODEL});
});
await t("the job lineage reaches compose", async () => {
  let got;
  const lineage = {backgroundSha: c64("1"), compositionSha: c64("2"), configurationSha: c64("3"), vehicleSourceSha: c64("4")};
  await createOpenAIProviderPort({send: async () => ok(), toLosslessWebp: realPort, compose: async (s, o) => { got = o; return compose(); }}).generate({...job, lineage}, sig);
  assert.deepEqual(got, {dispatchKey: KEY, model: MODEL, lineage});
});
await t("an oversized receipt drops the model, then hashes the request id, and never drops the PNG or request digest", async () => {
  const r = await port(async () => ok()).generate(job, sig);
  const long = ok(); long.headers = {"x-request-id": "req_" + "z".repeat(60)};
  const r2 = await port(async () => long).generate(job, sig);
  assert.ok(r2.receipt.length <= 256);
  const rc = JSON.parse(r2.receipt);
  assert.deepEqual(rc, {v: 2, rid: "req_" + "z".repeat(60), png: sha(png), req: REQ_SHA});
  const huge = ok(); huge.headers = {"x-request-id": "req_" + "z".repeat(120)};
  const r3 = JSON.parse((await port(async () => huge).generate(job, sig)).receipt);
  assert.deepEqual(r3, {v: 2, rid: sha("req_" + "z".repeat(120)), png: sha(png), req: REQ_SHA});
  const mid = ok({model: MODEL}); mid.headers = {"x-request-id": "r".repeat(70)};
  const rm = (await port(async () => mid).generate(job, sig)).receipt;
  assert.ok(rm.length <= 256); assert.deepEqual(Object.keys(JSON.parse(rm)), ["v", "rid", "png", "req"]); assert.equal(JSON.parse(rm).rid, "r".repeat(70));
  assert.ok(r.receipt.length > 0);
});
await t("a conversion that is not verified lossless is refused", async () => {
  const mismatch = async (b) => ({...(await realPort(b)), webpRgbaSha256: c64("0")});
  const e = await rejected(async () => ok(), mismatch);
  assert.match(e.message, /lossless/); assert.equal(e.retryable, false);
  const bad = async (b) => ({...(await realPort(b)), pngRgbaSha256: "nope", webpRgbaSha256: "nope"});
  assert.equal((await rejected(async () => ok(), bad)).retryable, false);
  assert.equal((await rejected(async () => ok(), async () => ({webp: new Uint8Array(0), pngRgbaSha256: c64("1"), webpRgbaSha256: c64("1")}))).retryable, false);
});
await t("a dispatch key that differs from the prepared dispatch is refused before any send", async () => {
  let sent = false;
  await assert.rejects(port(async () => { sent = true; return ok(); }).generate({...job, dispatchKey: "other-key-0000000001"}, sig), (e) => e.retryable === false);
  assert.equal(sent, false);
});
await t("lost or ambiguous answers are never retryable", async () => {
  for (const send of [async () => { throw new Error("socket hang up"); }, async () => ({status: 502, headers: {}, body: {}}), async () => ({status: 503, headers: {"x-request-id": "r"}, body: {}}),
    async () => ({status: 504, headers: {}, body: {}}), async () => ({status: 429, headers: {}, body: {}}), async () => ({status: 500, headers: {}, body: {}}), async () => undefined]) {
    const e = await rejected(send); assert.equal(e.retryable, false); assert.equal(e.decision, "uncertain-hold");
  }
});
await t("only a 429 rate limit that carries a request id is retryable; a 500 is held", async () => {
  const e = await rejected(async () => ({status: 429, headers: {"X-Request-Id": "req_t"}, body: {error: {code: "rate_limit_exceeded"}}}));
  assert.equal(e.retryable, true); assert.equal(e.decision, "new-attempt"); assert.match(e.reason, /429/);
  const e5 = await rejected(async () => ({status: 500, headers: {"X-Request-Id": "req_t"}, body: {error: {code: "rate_limit_exceeded"}}}));
  assert.equal(e5.retryable, false); assert.equal(e5.decision, "uncertain-hold");
});
await t("quota, moderation and other statuses are not retryable", async () => {
  const quota = await rejected(async () => ({status: 429, headers: {"x-request-id": "r"}, body: {error: {code: "insufficient_quota"}}}));
  assert.equal(quota.retryable, false); assert.equal(quota.decision, "stop");
  assert.equal((await rejected(async () => ({status: 400, headers: {"x-request-id": "r"}, body: {error: {code: "moderation_blocked"}}}))).retryable, false);
  assert.equal((await rejected(async () => ({status: 401, headers: {"x-request-id": "r"}, body: {}}))).retryable, false);
});
await t("a 200 answer that is not accepted is never retryable", async () => {
  const noId = ok(); noId.headers = {};
  const wrongSize = new Uint8Array(await sharp(Buffer.alloc(64 * 64 * 3, 9), {raw: {width: 64, height: 64, channels: 3}}).png().toBuffer());
  const above = ok({usage: {input_tokens: 0, output_tokens: 500000, input_tokens_details: {image_tokens: 0, text_tokens: 0}}});
  const cases = {"missing-request-id": noId, "malformed-body": ok({data: []}), "wrong-dimensions-or-format": ok({data: [{b64_json: Buffer.from(wrongSize).toString("base64")}]}),
    "usage-missing-or-inconsistent": ok({usage: undefined}), "charge-above-ceiling": above};
  for (const [outcome, ans] of Object.entries(cases)) {
    const e = await rejected(async () => ans); assert.equal(e.retryable, false, outcome); assert.match(e.message, new RegExp(outcome));
  }
});
await t("a provider that changed the model or parameters is refused", async () => {
  const e = await rejected(async () => ok({data: [{b64_json: Buffer.from(new Uint8Array(await sharp(Buffer.alloc(1920 * 1280 * 3, 7), {raw: {width: 1920, height: 1280, channels: 3}}).png().toBuffer())).toString("base64")}]}));
  assert.equal(e.retryable, false);
  const m = await rejected(async () => ok({model: "gpt-image-2"}));
  assert.equal(m.retryable, false); assert.equal(m.reason, "model-changed-by-provider");
  const dated = await port(async () => ok({model: MODEL + "-2027-01-05"})).generate(job, sig);
  assert.equal(JSON.parse(dated.receipt).model, MODEL + "-2027-01-05");
});
await t("only a mock registration wraps the port in the worker, and that wrapper keeps lookupSupported false", () => {
  const p = port(async () => ok());
  assert.throws(() => createGenerationWorker({execute: async () => [], provider: p, storage: {kind: "private", put() {}, get() {}}, decoder: {kind: "image-decoder", decode() {}}, workerId: "w"}), /locked in this build/);
  assert.throws(() => registerMockProvider(p), /not a mock/);
  const wrapped = registerOpenAIPortForTest(p);
  assert.equal(wrapped.lookupSupported, false);
  assert.throws(() => registerOpenAIPortForTest({generate() {}, lookup() {}, lookupSupported: false}), /not an OpenAI provider port/);
  createGenerationWorker({execute: async () => [], provider: wrapped, storage: {kind: "private", put() {}, get() {}}, decoder: {kind: "image-decoder", decode() {}}, workerId: "w", lineageGate: syntheticLineageGate()});
});
await t("a billed answer that is refused or fails conversion keeps its PNG, request id and usage-derived cents on the error", async () => {
  const above = ok({usage: {input_tokens: 0, output_tokens: 500000, input_tokens_details: {image_tokens: 0, text_tokens: 0}}});
  const e = await rejected(async () => above);
  assert.equal(e.retryable, false);
  assert.ok(Buffer.compare(e.png, Buffer.from(png)) === 0);
  assert.equal(e.pngSha256, sha(png)); assert.equal(e.requestId, "req_abc123"); assert.ok(e.chargeCents > 500);
  const noUsage = await rejected(async () => ok({usage: undefined}));
  assert.equal(noUsage.chargeCents, null); assert.equal(noUsage.pngSha256, sha(png));
  const boom = await rejected(async () => ok(), async () => { throw new Error("sharp exploded"); });
  assert.equal(boom.retryable, false); assert.match(boom.message, /webp conversion failed/);
  assert.equal(boom.pngSha256, sha(png)); assert.ok(boom.chargeCents > 0); assert.equal(boom.requestId, "req_abc123");
  const noBytes = await rejected(async () => ok({data: []}));
  assert.equal(noBytes.png, undefined);
});
await t("compose receives the dispatch key and model, and reference bytes reach send keyed by digest", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  let composed, sentOpts;
  const p = createOpenAIProviderPort({toLosslessWebp: realPort,
    compose: async (s, ctx) => { composed = {s, ctx}; return {...(await compose()), referenceBytes: {[c64("e")]: bytes}}; },
    send: async (req, opts) => { sentOpts = opts; return ok(); }});
  await p.generate(job, sig);
  assert.deepEqual(composed.ctx, {dispatchKey: KEY, model: MODEL, lineage: undefined}); assert.equal(composed.s, spec);
  assert.equal(sentOpts.references[c64("e")], bytes); assert.equal(sentOpts.signal, sig.signal);
  let plain;
  await port(async (req, opts) => { plain = opts; return ok(); }).generate(job, sig);
  assert.deepEqual(Object.keys(plain), ["signal"]);
});
await t("the port is marked non-enumerably", () => {
  const p = port(async () => ok());
  assert.deepEqual(Object.keys(p).sort(), ["generate", "lookup", "lookupSupported"]);
});
await t("a billed refusal keeps its request id, image digest and cents in the worker's failure note", async () => {
  const {failureNote} = await import("../marketpass-media-storage/generation-worker.mjs");
  const e = await rejected(async () => ok({usage: {input_tokens: 0, output_tokens: 500000, input_tokens_details: {image_tokens: 0, text_tokens: 0}}}));
  const note = failureNote(e);
  assert.ok(note.length <= 256);
  assert.match(note, /request req_abc123/);
  assert.match(note, new RegExp("png " + e.pngSha256));
  assert.match(note, new RegExp("cents " + e.chargeCents));
  assert.match(note, /charge-above-ceiling/);
});
console.log(n + " OpenAI worker port cases passed (no network, no dispatch)");
