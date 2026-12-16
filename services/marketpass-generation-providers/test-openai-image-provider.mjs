import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {
  REAL_DISPATCH_ENABLED, CAPABILITIES, MODELS, buildRequest, checkSize, classifyFailure, costCentsFromUsage, dispatch,
  estimateMaxCents, parseResponse, reconcileDaily,
} from "./openai-image-provider.mjs";
import {prepareDispatch} from "../marketpass-media-storage/generation-provider-adapter.mjs";

let n = 0;
const test = (f) => { f(); n++; };
const sha = (c) => c.repeat(64);
const spec = (w, h) => ({oem: "infiniti", configurationSha: sha("a"), compositionSha: sha("b"), backgroundSha: sha("c"),
  cameraFingerprint: sha("d"), deviceProfile: "inventory-oem-signature-4x3", width: w, height: h, destination: "inventory"});
const prep = (w = 1920, h = 1440) => prepareDispatch({dispatchKey: "plan-key-0000000001", spec: spec(w, h), model: "gpt-image-2.6-sunburst"},
  {provider: "openai", modelRevision: "2026-12-16", maxChargeCents: 500});
const refs = [{role: "approved-plate", sha256: sha("e")}, {role: "approved-oem-reference", sha256: sha("f")}];
const png = (w, h) => { const b = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b.toString("base64"); };

test(() => { assert.equal(REAL_DISPATCH_ENABLED, false); assert.throws(() => dispatch(), /disabled/); });
test(() => { assert.equal(CAPABILITIES.idempotencyKey, false); assert.equal(CAPABILITIES.seed, false); assert.equal(CAPABILITIES.requestLookupByKey, false); });

// Native pilot canvases are supported; the provider's limits are enforced.
test(() => {
  for (const m of Object.keys(MODELS)) for (const [w, h] of [[1920, 1280], [1920, 1440]]) assert.deepEqual(checkSize(m, w, h), {ok: true, reason: null}, m);
  const bad = [[1921, 1280, "edge-not-multiple-of-16"], [3856, 1280, "edge-above-3840"], [3840, 1024, "aspect-beyond-3-to-1"],
    [768, 768, "pixel-count-out-of-range"], [1.5, 1280, "size-not-integer"]];
  for (const [w, h, r] of bad) assert.equal(checkSize("gpt-image-2.6-sunburst", w, h).reason, r, `${w}x${h}`);
  assert.equal(checkSize("gpt-image-2.5-sunburst", 3840, 2160).reason, "experimental-size-for-model");
  assert.equal(checkSize("gpt-image-1", 1024, 1024).reason, "unknown-model");
});

// Ceiling estimates stay inside the owner's $5 per attempt and are at or below the pilot manifest's planning price.
test(() => {
  const plate = estimateMaxCents("gpt-image-2.6-sunburst", 1920, 1440, 1), vehicle = estimateMaxCents("gpt-image-2.6-sunburst", 1920, 1440, 2);
  assert.ok(plate <= 500 && vehicle <= 500);
  const manifest = JSON.parse(readFileSync(new URL("../../scripts/marketpass-media/out/pilot-generation-manifest-v1.json", import.meta.url)));
  assert.ok(manifest.price_estimate.cents_per_attempt.plate >= plate, "manifest plate price below the adapter ceiling");
  assert.ok(manifest.price_estimate.cents_per_attempt.vehicle >= vehicle, "manifest vehicle price below the adapter ceiling");
});

// The request is deterministic, pins references by digest and refuses historical artwork.
test(() => {
  const a = buildRequest(prep(), {model: "gpt-image-2.6-sunburst", quality: "high", prompt: "p", references: refs});
  const b = buildRequest(prep(), {model: "gpt-image-2.6-sunburst", quality: "high", prompt: "p", references: refs});
  assert.equal(a.providerRequestSha, b.providerRequestSha);
  assert.equal(a.endpoint, "/v1/images/edits");
  assert.equal(a.fields.size, "1920x1440");
  assert.equal(a.fields.n, 1);
  assert.equal(a.reproducible, false);
  assert.equal(a.dispatchKey, "plan-key-0000000001");
  assert.throws(() => buildRequest(prep(), {model: "gpt-image-2.6-sunburst", quality: "high", prompt: "p", references: [{role: "historical-artwork", sha256: sha("9")}]}), /historical/);
  assert.throws(() => buildRequest(prep(1921, 1440), {model: "gpt-image-2.6-sunburst", quality: "high", prompt: "p", references: []}));
  assert.throws(() => buildRequest(prep(), {model: "gpt-image-2", quality: "xhigh", prompt: "p", references: []}), /quality/);
  assert.equal(buildRequest(prep(), {model: "gpt-image-2.6-sunburst", quality: "high", prompt: "p", references: []}).endpoint, "/v1/images/generations");
});

// Usage pricing and answer acceptance.
test(() => {
  assert.equal(costCentsFromUsage("gpt-image-2.6-sunburst", {input_tokens: 1000, output_tokens: 6000, input_tokens_details: {image_tokens: 900, text_tokens: 100}}), 19);
  assert.equal(costCentsFromUsage("gpt-image-2.6-sunburst", {input_tokens: 5, output_tokens: 6000, input_tokens_details: {image_tokens: 900, text_tokens: 100}}), null);
  assert.equal(costCentsFromUsage("gpt-image-2.6-sunburst", {output_tokens: -1}), null);
  const req = buildRequest(prep(), {model: "gpt-image-2.6-sunburst", quality: "high", prompt: "p", references: refs});
  const usage = {input_tokens: 1000, output_tokens: 6000, input_tokens_details: {image_tokens: 900, text_tokens: 100}};
  const ok = parseResponse(req, {status: 200, headers: {"x-request-id": "req_1"}, body: {data: [{b64_json: png(1920, 1440)}], usage}});
  assert.equal(ok.accepted, true); assert.equal(ok.chargeCents, 19); assert.match(ok.imageSha256, /^[a-f0-9]{64}$/);
  const cases = [[{status: 200, headers: {}, body: {data: [{b64_json: png(1920, 1440)}], usage}}, "missing-request-id"],
    [{status: 200, headers: {"x-request-id": "r"}, body: {data: [{b64_json: png(1920, 1280)}], usage}}, "wrong-dimensions-or-format"],
    [{status: 200, headers: {"x-request-id": "r"}, body: {data: [{b64_json: png(1920, 1440)}, {b64_json: png(1920, 1440)}], usage}}, "malformed-body"],
    [{status: 200, headers: {"x-request-id": "r"}, body: {data: [{b64_json: png(1920, 1440)}]}}, "usage-missing-or-inconsistent"],
    [{status: 200, headers: {"x-request-id": "r"}, body: {data: [{b64_json: png(1920, 1440)}], usage: {...usage, output_tokens: 10_000_000}}}, "charge-above-ceiling"],
    [{status: 500, headers: {"x-request-id": "r"}, body: {}}, "provider-error"]];
  for (const [resp, outcome] of cases) { const r = parseResponse(req, resp); assert.equal(r.accepted, false); assert.equal(r.outcome, outcome); }
});

// Retry policy: only explicit transient answers start a new attempt; a lost answer holds.
test(() => {
  assert.deepEqual(classifyFailure({transportError: new Error("timeout")}).decision, "uncertain-hold");
  assert.equal(classifyFailure({status: 429, body: {error: {code: "insufficient_quota"}}}).decision, "stop");
  assert.equal(classifyFailure({status: 400, body: {error: {code: "moderation_blocked"}}}).retry, false);
  for (const s of [429, 500, 502, 503]) assert.equal(classifyFailure({status: s, body: {}}).decision, "new-attempt");
  assert.equal(classifyFailure({status: 404, body: {}}).retry, false);
});

// Daily reconciliation against OpenAI cost buckets.
test(() => {
  const ledger = [{day: "2026-12-20", chargeCents: 19}, {day: "2026-12-20", chargeCents: 20}];
  assert.equal(reconcileDaily(ledger, [{day: "2026-12-20", usd: 0.39}]).status, "reconciled");
  assert.equal(reconcileDaily(ledger, [{day: "2026-12-20", usd: 0.40}]).status, "reconciled");
  const f = (l, b) => reconcileDaily(l, b).findings.map((x) => x.finding);
  assert.deepEqual(f(ledger, [{day: "2026-12-20", usd: 0.45}]), ["daily-mismatch"]);
  assert.deepEqual(f([], [{day: "2026-12-21", usd: 0.2}]), ["provider-charge-without-ledger"]);
  assert.deepEqual(f(ledger, []), ["ledger-day-without-bucket"]);
  assert.deepEqual(f([{day: "x", chargeCents: 1}], [{day: "2026-12-20", usd: NaN}]), ["ledger-row-invalid", "bucket-invalid"]);
});

console.log(n + " OpenAI image provider evaluation cases passed");
