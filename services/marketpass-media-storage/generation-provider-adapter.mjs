// Real generation provider adapter, kept disabled. It implements the worker's
// provider port shape but is double-locked: REAL_DISPATCH_ENABLED is false in
// this build, and createGenerationWorker accepts only kind "mock". While locked
// the dispatch path runs only against a transport wrapped by
// certificationTransport() here; a transport's own label is never trusted. Enabling real dispatch needs a code
// change, an independent review and Ken's written authorization.
//
// Reconciliation trusts only durable evidence: the original request is
// recorded once (and checked against the dispatched job) before anything is
// sent, and every provider answer, fresh or looked up later, is checked
// against that stored record. Nothing about what was asked is reconstructed
// from the provider's answer. A charge is claimed once per dispatch through an
// atomic ledger; missing or conflicting evidence fails closed.
import {createHash} from "node:crypto";
import {IMAGE_LIMITS, preflightImage} from "./image-decoder.mjs";

export const REAL_DISPATCH_ENABLED = false;
const SHA = /^[a-f0-9]{64}$/;
const KEY = /^[A-Za-z0-9._:-]{16,128}$/;
const CHARGE = /^[A-Za-z0-9._:-]{4,128}$/;
const REQUIRED = ["oem", "configurationSha", "compositionSha", "backgroundSha", "cameraFingerprint", "deviceProfile", "width", "height"];
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
export const canonical = (v) => JSON.stringify(v, (_, x) => x && typeof x === "object" && !Array.isArray(x) && !(x instanceof Uint8Array)
  ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x);

const CERTIFICATION = new WeakSet();
export function certificationTransport({send, find}) {
  if (typeof send !== "function" || typeof find !== "function") throw new TypeError("transport");
  const t = Object.freeze({kind: "certification-fake", send: (...a) => send(...a), find: (...a) => find(...a)});
  CERTIFICATION.add(t);
  return t;
}

export class ProviderError extends Error {
  constructor(message, retryable) { super(message); this.retryable = retryable; }
}
const fatal = (m) => new ProviderError(m, false);

// Exact, reproducible request: every input that can change the picture is in
// it, the seed is derived from those inputs, and the request digest pins them.
export function prepareDispatch({dispatchKey, spec, model}, {provider, modelRevision, maxChargeCents}) {
  if (!KEY.test(dispatchKey ?? "")) throw fatal("dispatch key invalid");
  if (!spec || typeof spec !== "object") throw fatal("spec required");
  for (const k of REQUIRED) if (spec[k] === undefined || spec[k] === null) throw fatal("spec missing " + k);
  for (const k of ["configurationSha", "compositionSha", "backgroundSha", "cameraFingerprint"])
    if (!SHA.test(spec[k])) throw fatal("spec " + k + " is not a digest");
  if (!Number.isSafeInteger(spec.width) || !Number.isSafeInteger(spec.height) || spec.width < 64 || spec.height < 64
    || spec.width > IMAGE_LIMITS.maxDimension || spec.height > IMAGE_LIMITS.maxDimension) throw fatal("native geometry invalid");
  if (spec.customerRoom === true || spec.destination === "customer-room") throw fatal("Customer Room generation is held");
  if (!Number.isSafeInteger(maxChargeCents) || maxChargeCents <= 0) throw fatal("charge ceiling required");
  const inputs = {oem: spec.oem, configurationSha: spec.configurationSha, compositionSha: spec.compositionSha, backgroundSha: spec.backgroundSha,
    cameraFingerprint: spec.cameraFingerprint, deviceProfile: spec.deviceProfile, width: spec.width, height: spec.height,
    provider, model, modelRevision};
  const seed = Number(BigInt("0x" + sha256(canonical(inputs)).slice(0, 12)) % 2147483647n);
  const body = {...inputs, seed, output: {format: "webp", lossless: true, width: spec.width, height: spec.height}, maxChargeCents};
  return Object.freeze({idempotencyKey: dispatchKey, body: Object.freeze(body), requestSha: sha256(canonical(body)), modelRevision});
}

// The stored original request, verified for internal integrity and for the
// adapter's own provider identity before it is trusted for anything.
export function trustedRecord(record, dispatchKey, identity) {
  if (!record || typeof record !== "object") throw fatal("no durable request record for this dispatch");
  const {body, requestSha} = record;
  if (record.dispatchKey !== dispatchKey) throw fatal("request record belongs to another dispatch");
  if (!body || typeof body !== "object" || !SHA.test(requestSha ?? "") || sha256(canonical(body)) !== requestSha)
    throw fatal("request record does not match its digest");
  if (body.provider !== identity.provider || body.model !== identity.model || body.modelRevision !== identity.modelRevision || record.modelRevision !== identity.modelRevision)
    throw fatal("request record was made for another provider or model revision");
  if (!Number.isSafeInteger(body.maxChargeCents) || body.maxChargeCents <= 0) throw fatal("request record has no charge ceiling");
  for (const k of REQUIRED) if (body[k] === undefined || body[k] === null) throw fatal("request record missing " + k);
  if (body.output?.width !== body.width || body.output?.height !== body.height) throw fatal("request record geometry inconsistent");
  const charge = record.charge;
  if (charge != null && (typeof charge !== "object" || !CHARGE.test(charge.chargeId ?? "")
    || !Number.isSafeInteger(charge.cents) || charge.cents < 0 || charge.cents > body.maxChargeCents))
    throw fatal("request record has an invalid durable charge");
  return Object.freeze({idempotencyKey: dispatchKey, requestSha, body,
    charge: charge == null ? null : Object.freeze({chargeId: charge.chargeId, cents: charge.cents})});
}

// Accept a provider answer only if it answers exactly the stored request.
export function interpretResponse(stored, res) {
  if (!res || typeof res !== "object") throw new ProviderError("empty provider response", true);
  const b = stored.body;
  if (res.idempotencyKey !== stored.idempotencyKey) throw fatal("response answers another dispatch");
  if (res.requestSha !== stored.requestSha) throw fatal("response answers another request");
  if (res.provider !== b.provider || res.model !== b.model || res.modelRevision !== b.modelRevision) throw fatal("response comes from another provider or model revision");
  if (!res.echo || typeof res.echo !== "object") throw fatal("response does not echo the request identity");
  for (const k of REQUIRED) if (res.echo[k] !== b[k]) throw fatal("response echo differs from the request: " + k);
  if (!(res.bytes instanceof Uint8Array) || res.bytes.length < 1) throw new ProviderError("response has no image", true);
  const digest = sha256(res.bytes);
  if (res.sha256 !== digest) throw fatal("response digest does not match its bytes");
  const pre = preflightImage(res.bytes, IMAGE_LIMITS);
  if (!pre.ok) throw fatal("response image refused: " + pre.reason);
  if (pre.width !== b.width || pre.height !== b.height) throw fatal("response is not the native canvas");
  const c = res.charge;
  if (!c || typeof c.id !== "string" || !CHARGE.test(c.id) || !Number.isSafeInteger(c.cents) || c.cents < 0)
    throw fatal("response has no reconcilable charge");
  if (c.cents > b.maxChargeCents) throw fatal("charge exceeds the reserved ceiling");
  return Object.freeze({bytes: res.bytes, sha256: digest, actualCents: c.cents,
    receipt: `${c.id}|${stored.requestSha}`.slice(0, 256), chargeId: c.id, productionEligible: false});
}

// Durable store over the proposed 20261215185000 functions. execute(sql, params)
// returns rows on the service-role connection.
export function createSqlProviderStore(execute) {
  if (typeof execute !== "function") throw new TypeError("execute");
  const one = (rows) => (Array.isArray(rows) && rows.length === 1 ? rows[0] : null);
  return Object.freeze({
    async record(p) {
      return one(await execute("SELECT public.mp_generation_record_provider_request($1::text,$2::text,$3::text,$4::jsonb) AS outcome",
        [p.idempotencyKey, p.requestSha, p.modelRevision, canonical(p.body)]))?.outcome;
    },
    async get(key) {
      let r = one(await execute("SELECT public.mp_generation_provider_request($1::text) AS record", [key]))?.record;
      if (typeof r === "string") r = JSON.parse(r);
      return r ?? null;
    },
    async claimCharge(key, chargeId, cents) {
      return one(await execute("SELECT public.mp_generation_claim_provider_charge($1::text,$2::text,$3::integer) AS outcome", [key, chargeId, cents]))?.outcome;
    },
  });
}

// store: {record(prepared) -> "recorded"|"same" (throws on conflict),
//         get(dispatchKey) -> {dispatchKey, requestSha, modelRevision, body} | null,
//         claimCharge(dispatchKey, chargeId, cents) -> "recorded"|"same" (throws on conflict)}
export function createRealProviderAdapter({transport, store, provider, model, modelRevision, maxChargeCents, maxAttempts = 3}) {
  if (!transport || typeof transport.send !== "function" || typeof transport.find !== "function") throw new TypeError("transport");
  if (!store || ["record", "get", "claimCharge"].some((k) => typeof store[k] !== "function")) throw new TypeError("durable request store required");
  if (typeof provider !== "string" || typeof model !== "string" || typeof modelRevision !== "string") throw new TypeError("provider identity");
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) throw new TypeError("maxAttempts");
  const identity = Object.freeze({provider, model, modelRevision});
  const locked = () => !REAL_DISPATCH_ENABLED && !CERTIFICATION.has(transport);
  const stored = async (key) => trustedRecord(await store.get(key), key, identity);
  const accept = async (rec, res) => {
    const out = interpretResponse(rec, res);
    const claim = await store.claimCharge(rec.idempotencyKey, out.chargeId, out.actualCents);
    if (claim !== "recorded" && claim !== "same") throw fatal("charge could not be recorded");
    return out;
  };

  async function generate(job, {signal} = {}) {
    if (locked()) throw fatal("real provider dispatch is locked in this build");
    const prepared = prepareDispatch({...job, model}, {...identity, maxChargeCents});
    const recorded = await store.record(prepared);
    if (recorded !== "recorded" && recorded !== "same") throw fatal("request could not be recorded");
    let rec = await stored(prepared.idempotencyKey);
    if (rec.requestSha !== prepared.requestSha) throw fatal("stored request differs from this dispatch");
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (signal?.aborted) throw new ProviderError("aborted", true);
      // Never send blind: a retry, or a request recorded earlier, may already have reached the provider.
      rec = await stored(prepared.idempotencyKey);
      if (attempt > 1 || recorded === "same" || rec.charge) {
        const found = await transport.find(rec.idempotencyKey, {signal});
        if (found) return accept(rec, found);
      }
      // A missing result is not evidence that a charged dispatch never ran.
      // Refresh after lookup, too: another reconciler may have recorded its
      // charge while find was pending. Only reconciliation may recover it.
      rec = await stored(prepared.idempotencyKey);
      if (rec.charge) throw new ProviderError("dispatch already charged; result unavailable; reconciliation required", true);
      let res;
      try { res = await transport.send(rec, {signal}); }
      catch (e) {
        if (e?.status && e.status < 500 && e.status !== 429) throw fatal("provider rejected the request: " + e.status);
        if (attempt === maxAttempts) throw new ProviderError("provider unavailable after " + attempt + " attempts", true);
        continue;
      }
      return accept(rec, res);
    }
    throw new ProviderError("provider unavailable", true);
  }

  async function lookup(dispatchKey, {signal} = {}) {
    if (locked()) throw fatal("real provider dispatch is locked in this build");
    const rec = await stored(dispatchKey);
    const found = await transport.find(dispatchKey, {signal});
    if (!found) return null;
    return accept(rec, found);
  }

  return Object.freeze({kind: "real", provider, model, generate, lookup});
}
