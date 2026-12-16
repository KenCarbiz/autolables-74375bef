import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {
  REAL_DISPATCH_ENABLED, CAPABILITIES, MODELS, buildRequest, checkSize, classifyFailure, costCentsFromUsage, dispatch,
  estimateMaxCents, parseResponse, pilotReadiness, reconcileDaily,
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
const IEND = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
const pngBuf = (w, h) => { const b = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write("IHDR", 12, "latin1"); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return Buffer.concat([b, IEND]); };
const png = (w, h) => pngBuf(w, h).toString("base64");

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

// Ceiling estimates stay inside the owner's $5 per attempt and are at or below the pilot manifest's planning
// price at the manifest's own maximum reference counts and the longest prompt; unpriced qualities are refused.
test(() => {
  const manifest = JSON.parse(readFileSync(new URL("../../scripts/marketpass-media/out/pilot-generation-manifest-v1.json", import.meta.url)));
  const pol = manifest.price_estimate.reference_policy;
  for (const kind of ["plate", "vehicle"]) {
    const worst = Math.max(...["low", "medium", "high"].map((q) => estimateMaxCents(manifest.price_estimate.model, 1920, 1440, pol["max_references_" + kind], q, 32000)));
    assert.ok(worst <= 500, kind);
    assert.ok(manifest.price_estimate.cents_per_attempt[kind] >= worst, kind + " manifest price below the adapter ceiling");
  }
  for (const q of ["xhigh", "max"]) assert.throws(() => estimateMaxCents("gpt-image-2.6-sunburst", 1920, 1440, 1, q), /no price proxy/);
  assert.ok(estimateMaxCents("gpt-image-2.6-sunburst", 1920, 1440, 1, "high", 32000) > estimateMaxCents("gpt-image-2.6-sunburst", 1920, 1440, 1, "high", 0));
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
  assert.throws(() => buildRequest(prep(), {model: "gpt-image-2", quality: "high", prompt: "p", references: []}), /prepared dispatch/);
  assert.throws(() => buildRequest(prep(), {model: "gpt-image-2.6-sunburst", quality: "xhigh", prompt: "p", references: []}), /no price proxy/);
  const tight = prepareDispatch({dispatchKey: "plan-key-0000000002", spec: spec(1920, 1440), model: "gpt-image-2.6-sunburst"},
    {provider: "openai", modelRevision: "2026-12-16", maxChargeCents: 10});
  assert.throws(() => buildRequest(tight, {model: "gpt-image-2.6-sunburst", quality: "high", prompt: "p", references: []}), /exceeds the prepared/);
});

// Usage pricing and answer acceptance.
test(() => {
  assert.equal(costCentsFromUsage("gpt-image-2.6-sunburst", {input_tokens: 1000, output_tokens: 6000, input_tokens_details: {image_tokens: 900, text_tokens: 100}}), 19);
  assert.equal(costCentsFromUsage("gpt-image-2.6-sunburst", {input_tokens: 5, output_tokens: 6000, input_tokens_details: {image_tokens: 900, text_tokens: 100}}), null);
  assert.equal(costCentsFromUsage("gpt-image-2.6-sunburst", {output_tokens: -1}), null);
  assert.equal(costCentsFromUsage("gpt-image-2.6-sunburst", {input_tokens: 0, output_tokens: 0, input_tokens_details: {image_tokens: 0, text_tokens: 0}}), null);
  const req = buildRequest(prep(), {model: "gpt-image-2.6-sunburst", quality: "high", prompt: "p", references: refs});
  const usage = {input_tokens: 1000, output_tokens: 6000, input_tokens_details: {image_tokens: 900, text_tokens: 100}};
  const ok = parseResponse(req, {status: 200, headers: {"x-request-id": "req_1"}, body: {data: [{b64_json: png(1920, 1440)}], usage}});
  assert.equal(ok.accepted, true); assert.equal(ok.chargeCents, 19); assert.match(ok.imageSha256, /^[a-f0-9]{64}$/);
  const cases = [[{status: 200, headers: {}, body: {data: [{b64_json: png(1920, 1440)}], usage}}, "missing-request-id"],
    [{status: 200, headers: {"x-request-id": "r"}, body: {data: [{b64_json: png(1920, 1280)}], usage}}, "wrong-dimensions-or-format"],
    [{status: 200, headers: {"x-request-id": "r"}, body: {data: [{b64_json: png(1920, 1440)}, {b64_json: png(1920, 1440)}], usage}}, "malformed-body"],
    [{status: 200, headers: {"x-request-id": "r"}, body: {data: [{b64_json: png(1920, 1440)}]}}, "usage-missing-or-inconsistent"],
    [{status: 200, headers: {"x-request-id": "r"}, body: {data: [{b64_json: png(1920, 1440)}], usage: {...usage, output_tokens: 10_000_000}}}, "charge-above-ceiling"],
    [{status: 500, headers: {"x-request-id": "r"}, body: {}}, "provider-error"],
    [{status: 200, headers: {"x-request-id": "r"}, body: {data: [{b64_json: pngBuf(1920, 1440).subarray(0, 24).toString("base64")}], usage}}, "wrong-dimensions-or-format"],
    [{status: 200, headers: {"x-request-id": "r"}, body: {data: [null], usage}}, "malformed-body"],
    [{status: 200, headers: {"x-request-id": "r"}, body: {data: [{b64_json: png(1920, 1440)}], usage: {input_tokens: 0, output_tokens: 0, input_tokens_details: {image_tokens: 0, text_tokens: 0}}}}, "usage-missing-or-inconsistent"]];
  for (const [resp, outcome] of cases) { const r = parseResponse(req, resp); assert.equal(r.accepted, false); assert.equal(r.outcome, outcome); }
  assert.equal(parseResponse(req, {status: 200, headers: {"X-Request-Id": "req_2"}, body: {data: [{b64_json: png(1920, 1440)}], usage}}).accepted, true);
});

// Retry policy: only explicit transient answers start a new attempt; a lost answer holds.
test(() => {
  assert.deepEqual(classifyFailure({transportError: new Error("timeout")}).decision, "uncertain-hold");
  assert.equal(classifyFailure({status: 429, body: {error: {code: "insufficient_quota"}}}).decision, "stop");
  assert.equal(classifyFailure({status: 400, body: {error: {code: "moderation_blocked"}}}).retry, false);
  assert.equal(classifyFailure({status: 429, body: {}, headers: {"x-request-id": "r"}}).decision, "new-attempt");
  assert.equal(classifyFailure({status: 429, body: {error: {code: "rate_limit_exceeded"}}, headers: {"x-request-id": "r"}}).decision, "new-attempt");
  assert.equal(classifyFailure({status: 429, body: {error: {code: "something_else"}}, headers: {"x-request-id": "r"}}).retry, false);
  for (const s of [429, 500]) assert.equal(classifyFailure({status: s, body: {}, headers: {}}).decision, "uncertain-hold");
  for (const h of [{"x-request-id": "r"}, {}]) { const c = classifyFailure({status: 500, body: {}, headers: h}); assert.equal(c.decision, "uncertain-hold"); assert.equal(c.retry, false); }
  for (const s of [502, 503, 504]) assert.equal(classifyFailure({status: s, body: {}, headers: {"x-request-id": "r"}}).decision, "uncertain-hold");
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
  const padded = Array.from({length: 50}, () => ({day: "2026-12-22", chargeCents: 0}));
  assert.deepEqual(f(padded, [{day: "2026-12-22", usd: 0.5}]), ["daily-mismatch"]);
  assert.deepEqual(f([{day: "2026-12-23", chargeCents: 100}], [{day: "2026-12-23", usd: 0.99}, {day: "2026-12-23", usd: 0.99}]), ["duplicate-bucket-day", "daily-mismatch"]);
});

// Pilot readiness follows OpenAI's own documents: no model is ready while its
// price, custom-size support or token count is unconfirmed, and the manifest's
// candidates carry exactly these blockers.
test(() => {
  assert.deepEqual(pilotReadiness("gpt-image-2.5-sunburst-2026-09-08").blockers, ["price-not-on-official-pricing-page", "tokens-per-image-unconfirmed"]);
  assert.ok(pilotReadiness("gpt-image-2.5-sunburst").blockers.includes("no-dated-snapshot-pinned"));
  assert.ok(pilotReadiness("gpt-image-2.6-sunburst").blockers.includes("custom-size-support-conflicts-in-openai-docs"));
  assert.ok(pilotReadiness("gpt-image-2").blockers.includes("model-not-current"));
  assert.deepEqual(pilotReadiness("gpt-image-9"), {ready: false, blockers: ["unknown-model"]});
  for (const m of Object.keys(MODELS)) assert.equal(pilotReadiness(m).ready, false);
  const manifest = JSON.parse(readFileSync(new URL("../../scripts/marketpass-media/out/pilot-generation-manifest-v1.json", import.meta.url)));
  assert.ok(manifest.price_estimate.candidates.length >= 1);
  for (const c of manifest.price_estimate.candidates) assert.deepEqual(c.readiness_blockers, pilotReadiness(c.model).blockers, c.model);
});

// The answer must echo what was asked: a dated snapshot of the requested model
// is accepted and recorded, any other model or changed parameter is not.
test(() => {
  const req = buildRequest(prep(), {model: "gpt-image-2.6-sunburst", quality: "high", prompt: "p", references: refs});
  const usage = {input_tokens: 1000, output_tokens: 6000, input_tokens_details: {image_tokens: 900, text_tokens: 100}};
  const answer = (extra) => parseResponse(req, {status: 200, headers: {"x-request-id": "r"}, body: {data: [{b64_json: png(1920, 1440)}], usage, ...extra}});
  assert.equal(answer({model: "gpt-image-2.6-sunburst-2027-01-05"}).responseModel, "gpt-image-2.6-sunburst-2027-01-05");
  assert.equal(answer({model: "gpt-image-2.6-sunburst", quality: "high", size: "1920x1440", output_format: "png", background: "opaque"}).accepted, true);
  assert.equal(answer({model: "gpt-image-2.6-flare"}).outcome, "model-changed-by-provider");
  assert.equal(answer({model: "gpt-image-2.6-sunburstX"}).outcome, "model-changed-by-provider");
  for (const [k, v] of [["quality", "medium"], ["size", "1536x1024"], ["output_format", "jpeg"], ["background", "transparent"]])
    assert.equal(answer({[k]: v}).outcome, "parameters-changed-by-provider", k);
  assert.equal(req.complexity, "model-default");
  assert.equal("complexity" in req.fields, false);
});

console.log(n + " OpenAI image provider evaluation cases passed");
