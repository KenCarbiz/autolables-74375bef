// Real generation provider adapter, kept disabled. It implements the worker's
// provider port shape but is double-locked: REAL_DISPATCH_ENABLED is false in
// this build, and createGenerationWorker accepts only kind "mock". While locked
// the dispatch path runs only against a certification transport that declares
// itself fake and never reaches a network. Enabling real dispatch needs a code
// change, an independent review and Ken's written authorization.
import {createHash} from "node:crypto";
import {IMAGE_LIMITS, preflightImage} from "./image-decoder.mjs";

export const REAL_DISPATCH_ENABLED = false;
const SHA = /^[a-f0-9]{64}$/;
const KEY = /^[A-Za-z0-9._:-]{16,128}$/;
const REQUIRED = ["oem", "configurationSha", "compositionSha", "backgroundSha", "cameraFingerprint", "deviceProfile", "width", "height"];
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const canonical = (v) => JSON.stringify(v, (_, x) => x && typeof x === "object" && !Array.isArray(x) && !(x instanceof Uint8Array)
  ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x);

export class ProviderError extends Error {
  constructor(message, retryable) { super(message); this.retryable = retryable; }
}

// Exact, reproducible request: every input that can change the picture is in
// it, the seed is derived from those inputs, and the request digest pins them.
export function prepareDispatch({dispatchKey, spec, model}, {provider, modelRevision, maxChargeCents}) {
  if (!KEY.test(dispatchKey ?? "")) throw new ProviderError("dispatch key invalid", false);
  if (!spec || typeof spec !== "object") throw new ProviderError("spec required", false);
  for (const k of REQUIRED) if (spec[k] === undefined || spec[k] === null) throw new ProviderError("spec missing " + k, false);
  for (const k of ["configurationSha", "compositionSha", "backgroundSha", "cameraFingerprint"])
    if (!SHA.test(spec[k])) throw new ProviderError("spec " + k + " is not a digest", false);
  if (!Number.isSafeInteger(spec.width) || !Number.isSafeInteger(spec.height) || spec.width < 64 || spec.height < 64
    || spec.width > IMAGE_LIMITS.maxDimension || spec.height > IMAGE_LIMITS.maxDimension) throw new ProviderError("native geometry invalid", false);
  if (spec.customerRoom === true || spec.destination === "customer-room") throw new ProviderError("Customer Room generation is held", false);
  if (!Number.isSafeInteger(maxChargeCents) || maxChargeCents <= 0) throw new ProviderError("charge ceiling required", false);
  const inputs = {oem: spec.oem, configurationSha: spec.configurationSha, compositionSha: spec.compositionSha, backgroundSha: spec.backgroundSha,
    cameraFingerprint: spec.cameraFingerprint, deviceProfile: spec.deviceProfile, width: spec.width, height: spec.height,
    provider, model, modelRevision};
  const seed = Number(BigInt("0x" + sha256(canonical(inputs)).slice(0, 12)) % 2147483647n);
  const body = {...inputs, seed, output: {format: "webp", lossless: true, width: spec.width, height: spec.height}, maxChargeCents};
  const requestSha = sha256(canonical(body));
  return Object.freeze({idempotencyKey: dispatchKey, body: Object.freeze(body), requestSha, seed});
}

// Accept a provider response only if it answers exactly this request: same
// idempotency key and request digest, bytes matching their digest, the native
// canvas, and a charge within the ceiling.
export function interpretResponse(prepared, res, {maxChargeCents}) {
  if (!res || typeof res !== "object") throw new ProviderError("empty provider response", true);
  if (res.idempotencyKey !== prepared.idempotencyKey) throw new ProviderError("response answers another dispatch", false);
  if (res.requestSha !== prepared.requestSha) throw new ProviderError("response answers another request", false);
  if (!(res.bytes instanceof Uint8Array) || res.bytes.length < 1) throw new ProviderError("response has no image", true);
  const digest = sha256(res.bytes);
  if (res.sha256 !== digest) throw new ProviderError("response digest does not match its bytes", false);
  const pre = preflightImage(res.bytes, IMAGE_LIMITS);
  if (!pre.ok) throw new ProviderError("response image refused: " + pre.reason, false);
  if (pre.width !== prepared.body.width || pre.height !== prepared.body.height) throw new ProviderError("response is not the native canvas", false);
  const c = res.charge;
  if (!c || typeof c.id !== "string" || !/^[A-Za-z0-9._:-]{4,128}$/.test(c.id) || !Number.isSafeInteger(c.cents) || c.cents < 0)
    throw new ProviderError("response has no reconcilable charge", false);
  if (c.cents > maxChargeCents) throw new ProviderError("charge exceeds the reserved ceiling", false);
  return Object.freeze({bytes: res.bytes, sha256: digest, actualCents: c.cents,
    receipt: `${c.id}|${prepared.requestSha}`.slice(0, 256), chargeId: c.id, productionEligible: false});
}

// ledger: {chargesFor(key) -> string[], record(key, chargeId)}; durable in production.
export function createRealProviderAdapter({transport, ledger, provider, model, modelRevision, maxChargeCents, maxAttempts = 3}) {
  if (!transport || typeof transport.send !== "function" || typeof transport.find !== "function") throw new TypeError("transport");
  if (!ledger || typeof ledger.chargesFor !== "function" || typeof ledger.record !== "function") throw new TypeError("charge ledger required");
  if (typeof provider !== "string" || typeof model !== "string" || typeof modelRevision !== "string") throw new TypeError("provider identity");
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) throw new TypeError("maxAttempts");
  const locked = () => !REAL_DISPATCH_ENABLED && transport.kind !== "certification-fake";
  const opts = {provider, modelRevision, maxChargeCents};

  const accept = (prepared, res) => {
    const out = interpretResponse(prepared, res, {maxChargeCents});
    const seen = ledger.chargesFor(prepared.idempotencyKey);
    if (seen.length && !seen.includes(out.chargeId)) throw new ProviderError("duplicate charge for one dispatch", false);
    if (!seen.includes(out.chargeId)) ledger.record(prepared.idempotencyKey, out.chargeId);
    return out;
  };

  async function generate(job, {signal} = {}) {
    if (locked()) throw new ProviderError("real provider dispatch is locked in this build", false);
    const prepared = prepareDispatch({...job, model}, opts);
    // Never send twice blind: before every attempt after the first, look the key up.
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (signal?.aborted) throw new ProviderError("aborted", true);
      if (attempt > 1) {
        const found = await transport.find(prepared.idempotencyKey, {signal});
        if (found) return accept(prepared, found);
      }
      let res;
      try { res = await transport.send(prepared, {signal}); }
      catch (e) {
        if (e?.status && e.status < 500 && e.status !== 429) throw new ProviderError("provider rejected the request: " + e.status, false);
        if (attempt === maxAttempts) throw new ProviderError("provider unavailable after " + attempt + " attempts", true);
        continue;
      }
      return accept(prepared, res);
    }
    throw new ProviderError("provider unavailable", true);
  }

  async function lookup(dispatchKey, {signal} = {}) {
    if (locked()) throw new ProviderError("real provider dispatch is locked in this build", false);
    const found = await transport.find(dispatchKey, {signal});
    if (!found) return null;
    const prepared = {idempotencyKey: dispatchKey, requestSha: found.requestSha, body: {width: found.width, height: found.height}};
    return accept(prepared, found);
  }

  return Object.freeze({kind: "real", provider, model, modelRevision, generate, lookup});
}
