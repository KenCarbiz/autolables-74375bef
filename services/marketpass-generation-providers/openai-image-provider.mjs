// OpenAI image provider profile for evaluation. Real dispatch is disabled: no
// function here opens a connection, and dispatch() always throws. It maps a
// prepared dispatch (generation-provider-adapter prepareDispatch output) to an
// OpenAI Images request, parses an answer, prices it from returned usage and
// reconciles the ledger with OpenAI's daily cost buckets.
//
// Facts below were read from developers.openai.com on 2026-12-16 (see
// EVIDENCE). Two provider limits shape the design: there is no documented
// idempotency key and no lookup of a request by our key, so an attempt whose
// answer is lost is never retried automatically and stays unreconciled until
// the daily cost buckets settle it; and there is no seed, so an output is not
// reproducible and every accepted image is stored, never regenerated.
import {createHash} from "node:crypto";

export const REAL_DISPATCH_ENABLED = false;
export const PROVIDER = "openai";

export const EVIDENCE = Object.freeze({
  retrieved: "2026-12-16",
  sources: Object.freeze([
    "https://developers.openai.com/api/docs/guides/image-generation (sizes, quality values, formats, moderation, retries, request ids; 824 output tokens for one 2.6 example)",
    "https://developers.openai.com/api/reference/resources/images/methods/generate (model ids incl. dated 2.5 snapshots, custom sizes, quality scope, complexity, response echo fields, usage)",
    "https://developers.openai.com/api/reference/resources/images/methods/edit (JSON images[] of image_url or file_id, at most 16; custom sizes for gpt-image-2 and the 2.5 models; xhigh and max for 2.5 only; omit input_fidelity for gpt-image-2)",
    "https://developers.openai.com/api/docs/pricing (standard: image input $8/M, image output $30/M, text input $5/M; a second half-price table, likely Batch; lists gpt-image-2.6-sunburst and -flare only)",
  ]),
  // Places where OpenAI's own pages disagree, read 2026-12-16. Each one keeps a
  // model out of the pilot until it is settled (pilotReadiness).
  conflicts: Object.freeze([
    "pricing page lists only gpt-image-2.6-sunburst and -flare; gpt-image-2.5 has no published rate there",
    "API reference (generate and edit) allows custom WIDTHxHEIGHT only for gpt-image-2 and the gpt-image-2.5 models; the guide also names 2.6",
    "API reference scopes quality xhigh and max to gpt-image-2.5 only; the guide says Sunburst and Flare support them",
  ]),
  unconfirmed: Object.freeze([
    "output tokens per image at 1920x1280 and 1920x1440 for any priced quality (only token rates are published; the guide's calculator is not machine-readable); the per-image proxy below comes from the deprecated gpt-image-2 table",
    "how the complexity setting (low, medium, high; default high) changes output tokens",
    "whether OpenAI honours an Idempotency-Key header on image requests (not in the image docs)",
    "transparent background support on the 2.5 and 2.6 models",
    "whether failed or moderated requests are billed",
  ]),
});

const CUSTOM = {multiple: 16, maxEdge: 3840, maxRatio: 3, minPixels: 655360, maxPixels: 8294400};
const V25 = Object.freeze({...CUSTOM, status: "current", productionMaxPixels: 2560 * 1440,
  note: "above 2560x1440 is experimental; editing precision", qualities: ["low", "medium", "high", "xhigh", "max"],
  customSizesDocumented: "api-reference-and-guide", pricePublished: false});
export const MODELS = Object.freeze({
  "gpt-image-2.5-sunburst-2026-09-08": V25,
  "gpt-image-2.5-sunburst": V25,
  "gpt-image-2.6-sunburst": Object.freeze({...CUSTOM, status: "current", productionMaxPixels: CUSTOM.maxPixels,
    note: "complexity control and markup-guided edits", qualities: ["low", "medium", "high", "xhigh", "max"],
    customSizesDocumented: "guide-only", pricePublished: true}),
  "gpt-image-2": Object.freeze({...CUSTOM, status: "deprecated", productionMaxPixels: CUSTOM.maxPixels,
    note: "deprecated previous generation; its per-image table is only a price proxy", qualities: ["low", "medium", "high"],
    customSizesDocumented: "api-reference-and-guide", pricePublished: false}),
});

// Whether a model can carry the paid pilot on OpenAI's own documentation. The
// pilot uses custom sizes (1920x1440) and needs a published rate; a model whose
// docs disagree on either is held until OpenAI confirms in writing. A dated
// snapshot is required so the model cannot change under an approved plan.
export function pilotReadiness(model) {
  const m = MODELS[model];
  if (!m) return {ready: false, blockers: ["unknown-model"]};
  const blockers = [];
  if (m.status !== "current") blockers.push("model-not-current");
  if (!/-\d{4}-\d{2}-\d{2}$/.test(model)) blockers.push("no-dated-snapshot-pinned");
  if (!m.pricePublished) blockers.push("price-not-on-official-pricing-page");
  if (m.customSizesDocumented !== "api-reference-and-guide") blockers.push("custom-size-support-conflicts-in-openai-docs");
  blockers.push("tokens-per-image-unconfirmed");
  return {ready: blockers.length === 0, blockers};
}
export const CAPABILITIES = Object.freeze({seed: false, idempotencyKey: false, requestLookupByKey: false,
  requestIdHeader: "x-request-id", usageInResponse: true, referenceImages: true, maxReferenceImages: 16, outputFormats: ["png", "jpeg", "webp"]});

// Ceiling estimate only. 2.5 and 2.6 publish token rates, not per-image prices,
// so the ceiling scales the most expensive gpt-image-2 high-quality rate per
// megapixel (1024x1024 at $0.211, a proxy from the deprecated model) to the
// canvas, then adds reference image tokens and the prompt's text tokens at the
// published input rates. Only qualities up to high have a proxy; xhigh and max
// are refused until a priced quote exists.
export const PRICE_BASIS = Object.freeze({
  legacyHighPerImageUsd: Object.freeze({"1024x1024": 0.211, "1536x1024": 0.165, "1024x1536": 0.165}),
  imageInputUsdPerMillionTokens: 8, imageOutputUsdPerMillionTokens: 30, textInputUsdPerMillionTokens: 5,
  referenceImageTokensCeiling: 6000, promptCharsPerTokenFloor: 2, status: "estimate-unconfirmed",
  pricedQualities: Object.freeze(["low", "medium", "high"]),
});
const REFERENCE_ROLES = new Set(["approved-plate", "approved-oem-reference", "calibration-target", "approved-vehicle-layer"]);
const SHA = /^[a-f0-9]{64}$/;
const KEY = /^[A-Za-z0-9._:-]{16,128}$/;
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const canonical = (v) => JSON.stringify(v, (_, x) => x && typeof x === "object" && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x);

export function checkSize(model, width, height) {
  const m = MODELS[model];
  if (!m) return {ok: false, reason: "unknown-model"};
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return {ok: false, reason: "size-not-integer"};
  if (width % m.multiple || height % m.multiple) return {ok: false, reason: "edge-not-multiple-of-16"};
  if (Math.max(width, height) > m.maxEdge) return {ok: false, reason: "edge-above-3840"};
  if (Math.max(width, height) / Math.min(width, height) > m.maxRatio) return {ok: false, reason: "aspect-beyond-3-to-1"};
  const px = width * height;
  if (px < m.minPixels || px > m.maxPixels) return {ok: false, reason: "pixel-count-out-of-range"};
  if (px > m.productionMaxPixels) return {ok: false, reason: "experimental-size-for-model"};
  return {ok: true, reason: null};
}

export function estimateMaxCents(model, width, height, references, quality = "high", promptChars = 32000) {
  if (!checkSize(model, width, height).ok) throw new RangeError("size unsupported");
  if (!Number.isSafeInteger(references) || references < 0 || references > 16) throw new RangeError("references");
  if (!PRICE_BASIS.pricedQualities.includes(quality)) throw new RangeError("no price proxy for quality " + quality);
  if (!Number.isSafeInteger(promptChars) || promptChars < 0 || promptChars > 32000) throw new RangeError("prompt length");
  const perMp = Math.max(...Object.entries(PRICE_BASIS.legacyHighPerImageUsd).map(([s, usd]) => {
    const [w, h] = s.split("x").map(Number);
    return usd / (w * h / 1e6);
  }));
  const usd = perMp * width * height / 1e6 + references * PRICE_BASIS.referenceImageTokensCeiling * PRICE_BASIS.imageInputUsdPerMillionTokens / 1e6
    + Math.ceil(promptChars / PRICE_BASIS.promptCharsPerTokenFloor) * PRICE_BASIS.textInputUsdPerMillionTokens / 1e6;
  return Math.ceil(usd * 100);
}

export function buildRequest(prepared, {model, quality, prompt, references}) {
  if (!prepared || !KEY.test(prepared.idempotencyKey ?? "") || !SHA.test(prepared.requestSha ?? "") || !prepared.body) throw new TypeError("prepared dispatch");
  const {width, height} = prepared.body;
  const size = checkSize(model, width, height);
  if (!size.ok) throw new RangeError(size.reason);
  if (!MODELS[model].qualities.includes(quality)) throw new RangeError("quality");
  if (prepared.body.model !== model) throw new RangeError("model differs from the prepared dispatch");
  if (typeof prompt !== "string" || prompt.length < 1 || prompt.length > 32000) throw new RangeError("prompt");
  if (!Array.isArray(references) || references.length > CAPABILITIES.maxReferenceImages) throw new RangeError("references");
  for (const r of references) {
    if (!r || !SHA.test(r.sha256 ?? "") || !REFERENCE_ROLES.has(r.role)) throw new RangeError("reference must be an approved, digest-pinned input; historical artwork is never a reference");
  }
  // complexity is left at the model default (documented as high) until its
  // effect on tokens is known; the identity records that choice.
  const fields = {model, prompt, size: width + "x" + height, quality, n: 1, output_format: "png", background: "opaque", moderation: "auto"};
  const request = {provider: PROVIDER, endpoint: references.length ? "/v1/images/edits" : "/v1/images/generations", fields,
    references: references.map((r) => ({role: r.role, sha256: r.sha256})), dispatchKey: prepared.idempotencyKey,
    preparedRequestSha: prepared.requestSha, reproducible: false, complexity: "model-default",
    maxChargeCents: estimateMaxCents(model, width, height, references.length, quality, prompt.length)};
  if (!Number.isSafeInteger(prepared.body.maxChargeCents) || request.maxChargeCents > prepared.body.maxChargeCents)
    throw new RangeError("estimated ceiling exceeds the prepared dispatch ceiling");
  return Object.freeze({...request, providerRequestSha: sha256(canonical(request))});
}

export function dispatch() {
  throw new Error("OpenAI real dispatch is disabled in this build");
}

export function costCentsFromUsage(model, usage) {
  if (!MODELS[model] || !usage || typeof usage !== "object") return null;
  const d = usage.input_tokens_details ?? {};
  const nums = [usage.output_tokens, d.image_tokens ?? 0, d.text_tokens ?? 0];
  if (!nums.every((n) => Number.isSafeInteger(n) && n >= 0)) return null;
  if (usage.input_tokens !== undefined && usage.input_tokens !== (d.image_tokens ?? 0) + (d.text_tokens ?? 0)) return null;
  if (usage.output_tokens === 0) return null;
  const usd = (usage.output_tokens * PRICE_BASIS.imageOutputUsdPerMillionTokens + (d.image_tokens ?? 0) * PRICE_BASIS.imageInputUsdPerMillionTokens
    + (d.text_tokens ?? 0) * PRICE_BASIS.textInputUsdPerMillionTokens) / 1e6;
  return Math.ceil(usd * 100);
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IEND = [0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
// Signature, a first IHDR chunk and the IEND trailer; full decoding happens in
// the storage and QC steps.
function pngSize(bytes) {
  if (bytes.length < 8 + 25 + 12 || !PNG.every((b, i) => bytes[i] === b)) return null;
  if (bytes.toString("latin1", 12, 16) !== "IHDR") return null;
  if (!IEND.every((b, i) => bytes[bytes.length - 12 + i] === b)) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {width: v.getUint32(16), height: v.getUint32(20)};
}
const header = (headers, name) => {
  if (!headers || typeof headers !== "object") return undefined;
  const k = Object.keys(headers).find((h) => h.toLowerCase() === name);
  return k === undefined ? undefined : headers[k];
};

// A complete answer: exactly one PNG of the requested size, a request id and
// priced usage within the request's ceiling. Anything else is not accepted.
export function parseResponse(request, {status, headers, body}) {
  const requestId = header(headers, "x-request-id");
  if (status !== 200) return {accepted: false, outcome: "provider-error", requestId: requestId ?? null};
  if (typeof requestId !== "string" || !requestId) return {accepted: false, outcome: "missing-request-id"};
  if (!body || !Array.isArray(body.data) || body.data.length !== 1 || !body.data[0] || typeof body.data[0].b64_json !== "string")
    return {accepted: false, outcome: "malformed-body", requestId};
  const bytes = Buffer.from(body.data[0].b64_json, "base64");
  const dims = pngSize(bytes);
  const [w, h] = request.fields.size.split("x").map(Number);
  if (!dims || dims.width !== w || dims.height !== h) return {accepted: false, outcome: "wrong-dimensions-or-format", requestId};
  const echoed = {size: request.fields.size, quality: request.fields.quality, output_format: "png", background: "opaque"};
  for (const [k, v] of Object.entries(echoed)) if (body[k] !== undefined && body[k] !== v) return {accepted: false, outcome: "parameters-changed-by-provider", requestId, field: k};
  const want = request.fields.model;
  if (body.model !== undefined && body.model !== want && !(new RegExp("^" + want.replace(/[.]/g, "\\.") + "-\\d{4}-\\d{2}-\\d{2}$")).test(body.model))
    return {accepted: false, outcome: "model-changed-by-provider", requestId, responseModel: body.model};
  const chargeCents = costCentsFromUsage(request.fields.model, body.usage);
  if (chargeCents === null) return {accepted: false, outcome: "usage-missing-or-inconsistent", requestId, imageSha256: sha256(bytes)};
  if (chargeCents > request.maxChargeCents) return {accepted: false, outcome: "charge-above-ceiling", requestId, chargeCents};
  return {accepted: true, outcome: "completed", requestId, imageSha256: sha256(bytes), chargeCents, usage: body.usage, responseModel: body.model ?? null};
}

// Retry policy. Only an explicit rate-limit answer from OpenAI itself (a 429
// whose code is rate_limit_exceeded or absent and that carries its request id)
// allows a new attempt (a new dispatch key within the plan's attempt budget).
// A lost answer, a 500 or a gateway error (502, 503, 504) may follow a completed, billed generation and
// is never retried; quota, user and moderation errors need a changed request.
export function classifyFailure({status, body, headers, transportError}) {
  if (transportError || status === undefined || status === null) return {decision: "uncertain-hold", retry: false, reason: "no answer: outcome and charge unknown"};
  if (status === 502 || status === 503 || status === 504) return {decision: "uncertain-hold", retry: false, reason: "gateway " + status + ": outcome and charge unknown"};
  const code = body?.error?.code ?? body?.error?.type ?? "";
  if (code === "insufficient_quota" || code === "billing_hard_limit_reached") return {decision: "stop", retry: false, reason: "quota"};
  if (code === "moderation_blocked" || code === "image_generation_user_error") return {decision: "review", retry: false, reason: code};
  if (status === 429 && (code === "" || code === "rate_limit_exceeded")) {
    if (!header(headers, "x-request-id")) return {decision: "uncertain-hold", retry: false, reason: "transient 429 without a request id"};
    return {decision: "new-attempt", retry: true, reason: "transient 429"};
  }
  if (status === 500) return {decision: "uncertain-hold", retry: false, reason: "server error 500: outcome and charge unknown"};
  return {decision: "review", retry: false, reason: "status " + status};
}

// Settle a day: the ledger's cents for each UTC day must equal OpenAI's daily
// cost for the project within one cent per charged attempt (zero-cent rows add
// no tolerance), a day reported twice is a finding, and a provider day with no
// ledger entries is a finding. Unreconciled attempts stay open until a day
// settles them.
export function reconcileDaily(ledger, buckets) {
  const sum = new Map(), count = new Map(), findings = [];
  for (const e of ledger) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e?.day ?? "") || !Number.isSafeInteger(e.chargeCents) || e.chargeCents < 0) { findings.push({finding: "ledger-row-invalid"}); continue; }
    sum.set(e.day, (sum.get(e.day) ?? 0) + e.chargeCents);
    if (e.chargeCents > 0) count.set(e.day, (count.get(e.day) ?? 0) + 1);
  }
  const provider = new Map();
  for (const b of buckets) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b?.day ?? "") || !Number.isFinite(b.usd) || b.usd < 0) { findings.push({finding: "bucket-invalid"}); continue; }
    if (provider.has(b.day)) findings.push({finding: "duplicate-bucket-day", day: b.day});
    provider.set(b.day, (provider.get(b.day) ?? 0) + Math.round(b.usd * 100));
  }
  const seen = new Set();
  for (const [day, cents] of provider) {
    const b = {day};
    seen.add(b.day);
    const ours = sum.get(b.day) ?? 0;
    if (!sum.has(b.day) && cents > 0) findings.push({finding: "provider-charge-without-ledger", day: b.day, cents});
    else if (Math.abs(cents - ours) > (count.get(b.day) ?? 0)) findings.push({finding: "daily-mismatch", day: b.day, providerCents: cents, ledgerCents: ours});
  }
  for (const day of sum.keys()) if (!seen.has(day)) findings.push({finding: "ledger-day-without-bucket", day});
  return {status: findings.length ? "findings" : "reconciled", findings};
}
