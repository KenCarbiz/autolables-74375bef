// Signed wire of marketpass-native-delivery/1. Same HMAC construction and the same
// keys as the v1 artwork exchange, under its own protocol name, so neither protocol's
// signature verifies in the other. Web Crypto only. No HTTP route or credentials here.
import { validateCrossPlatformArtwork } from "./cross-platform-artwork.mjs";
import {
  CONSUMER, FALLBACKS, NATIVE_DELIVERY_VERSION, NATIVE_DESKTOP, NATIVE_GATEWAY_AUDIENCE, NATIVE_GATEWAY_PATH, PRODUCER, SIGNED_REFUSALS, SILENT_REFUSALS, TARGET_KEYS,
  crossPlatformExpected, exact, pinsDigest, pinsMatchTarget, sha, slug, timestamp, uuid, validPins, validTarget,
} from "./native-delivery-contract.mjs";

const LIMIT = 16384, WINDOW = 15000;
const CLAIM_KEYS = ["protocol", "issuer", "audience", "method", ...TARGET_KEYS, "nonce", "issuedMs", "expiresMs"];
const PAYLOAD_KEYS = ["contract", "operation", "outcome", "reason", "fallback", "issuer", "audience", "environment", "pins", "pinsDigest", "reference", "gateway", "issuedAt", "expiresAt", "publicationAuthorized", "paidDispatch"];
const ORDER = { scope: ["tenantId", "storeId", "instanceId", "vin"], composition: ["layout", "lighting", "position"] };

const bytes = (s) => new TextEncoder().encode(s);
const hex = (v) => Array.from(new Uint8Array(v), (b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (s) => Uint8Array.from(s.match(/../g), (b) => parseInt(b, 16));
const hash = async (s) => hex(await crypto.subtle.digest("SHA-256", bytes(s)));
const key = (k) => crypto.subtle.importKey("raw", k, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const macInput = (direction, id, body) => bytes(JSON.stringify([NATIVE_DELIVERY_VERSION, direction, id, body]));
export const signNative = async (k, direction, id, body) => hex(await crypto.subtle.sign("HMAC", await key(k), macInput(direction, id, body)));
const verify = async (k, direction, id, body, signature) => sha(signature) && await crypto.subtle.verify("HMAC", await key(k), unhex(signature), macInput(direction, id, body));
const keyOk = (k) => k instanceof Uint8Array && k.byteLength >= 32 && k.byteLength <= 128;
const wire = (e) => exact(e, ["keyId", "body", "signature"]) && slug(e.keyId) && typeof e.body === "string" && bytes(e.body).length <= LIMIT && sha(e.signature);
const clock = (now) => { const n = now(); if (!Number.isSafeInteger(n) || n < 1e12 || n > 9999999999999) throw Error("clock"); return n; };
const targetOf = (c) => Object.fromEntries(TARGET_KEYS.map((k) => [k, c[k]]));
const canonical = (c) => JSON.stringify(Object.fromEntries(CLAIM_KEYS.map((k) => [k, ORDER[k] ? Object.fromEntries(ORDER[k].map((x) => [x, c[k][x]])) : c[k]])));
const claimsValid = (c, n) => exact(c, CLAIM_KEYS) && c.protocol === NATIVE_DELIVERY_VERSION && c.issuer === CONSUMER && c.audience === PRODUCER && c.method === "POST"
  && validTarget(targetOf(c)) && uuid(c.nonce) && Number.isSafeInteger(c.issuedMs) && Number.isSafeInteger(c.expiresMs)
  && c.issuedMs <= n && c.expiresMs > n && c.expiresMs > c.issuedMs && c.expiresMs - c.issuedMs <= WINDOW;

// `config` is what parseArtworkExchangeKeys returns for the existing exchange keys.
function keyring(config) {
  const out = new Map();
  if (config?.enabled !== true || !Array.isArray(config.keys) || config.keys.length < 1 || config.keys.length > 4) return out;
  for (const k of config.keys) {
    if (!exact(k, ["id", "requestKey", "responseKey"]) || !slug(k.id) || out.has(k.id) || !keyOk(k.requestKey) || !keyOk(k.responseKey) || hex(k.requestKey) === hex(k.responseKey)) return new Map();
    out.set(k.id, { request: Uint8Array.from(k.requestKey), response: Uint8Array.from(k.responseKey) });
  }
  return out;
}

// ports.authority is createNativeDeliveryAuthority's result; claimNonce is the shared
// atomic claim; issueProof is createMediaProofIssuer's result. null is the uniform denial.
export function createNativeDeliveryProducer(config, ports) {
  const keys = keyring(config), authority = ports?.authority;
  const enabled = keys.size > 0 && ["now", "claimNonce", "issueProof"].every((k) => typeof ports?.[k] === "function") && typeof authority?.derive === "function";
  return async function produce(request) {
    try {
      if (!enabled || !wire(request) || !keys.has(request.keyId)) return null;
      const { keyId, body, signature } = request, k = keys.get(keyId);
      if (!await verify(k.request, "request", keyId, body, signature)) return null;
      const c = JSON.parse(body), issued = clock(ports.now);
      if (!claimsValid(c, issued) || canonical(c) !== body) return null;
      if (c.environment !== authority.environment || c.producerOrigin !== authority.producerOrigin) return null;
      if (await ports.claimNonce({ issuer: c.issuer, nonce: c.nonce, expiresMs: c.expiresMs }) !== true) return null;

      const t = targetOf(c);
      let d = await authority.derive(t), gateway = null, expires = c.expiresMs;
      if (d.ok) {
        // Authority that changed while it was being read is not authority.
        const again = await authority.derive(t);
        d = !again.ok || again.pinsDigest === d.pinsDigest ? again : { ok: false, reason: "evidence-stale", fallback: d.fallback };
      }
      if (d.ok) expires = Math.min(expires, d.expiresMs);
      if (d.ok && t.operation === "deliver") {
        const versionId = d.pins.rendition.versionId, ttlMs = expires - clock(ports.now);
        const headers = ttlMs < 1000 ? null : await ports.issueProof({
          grantId: t.mediaGrantId, tenant: t.scope.tenantId, store: t.scope.storeId, stay: d.stayId, profile: NATIVE_DESKTOP.profile, versionId,
          accessRevision: t.mediaAccessRevision, method: "GET", ttlMs,
        }, { signal: AbortSignal.timeout(2000) });
        if (headers) gateway = { audience: NATIVE_GATEWAY_AUDIENCE, method: "GET", path: NATIVE_GATEWAY_PATH + versionId, headers };
        else d = { ok: false, reason: ttlMs < 1000 ? "expiry" : "media-grant", fallback: d.fallback };
      }
      if (!d.ok && (SILENT_REFUSALS.includes(d.reason) || !SIGNED_REFUSALS.includes(d.reason))) return null;
      const delivering = d.ok && t.operation === "deliver";
      const payload = JSON.stringify({
        contract: NATIVE_DELIVERY_VERSION, operation: t.operation, outcome: d.ok ? "authorized" : "refused", reason: d.ok ? null : d.reason, fallback: d.ok ? null : d.fallback,
        issuer: PRODUCER, audience: CONSUMER, environment: authority.environment, pins: d.ok ? d.pins : null, pinsDigest: d.ok ? d.pinsDigest : null,
        reference: delivering ? { ...d.reference, expiresAt: new Date(Math.min(expires, timestamp(d.reference.expiresAt))).toISOString() } : null, gateway,
        issuedAt: new Date(issued).toISOString(), expiresAt: new Date(expires).toISOString(), publicationAuthorized: false, paidDispatch: false,
      });
      const reply = JSON.stringify([await hash(body), c.nonce, payload]);
      if (bytes(reply).length > LIMIT) return null;
      const proof = await signNative(k.response, "response", keyId, reply), n = clock(ports.now);
      return claimsValid(c, n) && expires > n ? Object.freeze({ keyId, body: reply, signature: proof }) : null;
    } catch { return null; }
  };
}

// Reference consumer. AutoFilm owns its own adapter; these two functions are the
// executable statement of what it has to sign and verify, and the fixtures run them.
export async function createNativeDeliveryRequest({ target, keyId, requestKey, nowMs, nonce = crypto.randomUUID(), ttlMs = WINDOW }) {
  const c = { protocol: NATIVE_DELIVERY_VERSION, issuer: CONSUMER, audience: PRODUCER, method: "POST", ...target, nonce, issuedMs: nowMs, expiresMs: nowMs + ttlMs };
  if (!claimsValid(c, nowMs) || !slug(keyId) || !keyOk(requestKey)) throw Error("native delivery request");
  const body = canonical(c);
  return Object.freeze({ keyId, body, signature: await signNative(requestKey, "request", keyId, body) });
}

const PROOF_KEYS = ["version", "issuer", "audience", "environment", "grantId", "tenant", "store", "stay", "channel", "profile", "versionId", "accessRevision", "method", "issuedMs", "expiresMs"];
function gatewayMatches(g, t, p) {
  if (!exact(g, ["audience", "method", "path", "headers"]) || g.audience !== NATIVE_GATEWAY_AUDIENCE || g.method !== "GET" || g.path !== NATIVE_GATEWAY_PATH + p.rendition.versionId) return false;
  if (!exact(g.headers, ["x-mp-media-proof", "x-mp-media-signature"]) || !sha(g.headers["x-mp-media-signature"]) || typeof g.headers["x-mp-media-proof"] !== "string") return false;
  const parts = g.headers["x-mp-media-proof"].split("."), q = Object.fromEntries(PROOF_KEYS.map((k, n) => [k, parts[n]]));
  return parts.length === PROOF_KEYS.length && q.audience === NATIVE_GATEWAY_AUDIENCE && q.environment === t.environment && q.grantId === t.mediaGrantId && q.accessRevision === t.mediaAccessRevision
    && q.tenant === t.scope.tenantId && q.store === t.scope.storeId && q.channel === t.channel && q.profile === t.profile && q.versionId === p.rendition.versionId && q.method === "GET";
}

// `stored` is the pins the consumer's server kept from its earlier "authorize"
// exchange, null for "authorize" itself. Nothing expected is taken from `reply`.
export async function verifyNativeDeliveryReply({ request, reply, target, stored = null, responseKey, nowMs }) {
  const bad = (reason) => Object.freeze({ ok: false, kind: "rejected", reason });
  try {
    if (!Number.isSafeInteger(nowMs) || !validTarget(target) || !keyOk(responseKey)) return bad("local-target");
    if (target.operation === "deliver" && !(validPins(stored) && pinsMatchTarget(stored, target) && pinsDigest(stored) === target.pinsDigest)) return bad("local-pins");
    if (!wire(reply) || reply.keyId !== request.keyId) return bad("envelope");
    if (!await verify(responseKey, "response", reply.keyId, reply.body, reply.signature)) return bad("signature");
    const parts = JSON.parse(reply.body), c = JSON.parse(request.body);
    if (!Array.isArray(parts) || parts.length !== 3 || parts[0] !== await hash(request.body) || parts[1] !== c.nonce || typeof parts[2] !== "string") return bad("binding");
    const p = JSON.parse(parts[2]);
    if (!exact(p, PAYLOAD_KEYS) || p.contract !== NATIVE_DELIVERY_VERSION || p.operation !== target.operation || p.publicationAuthorized !== false || p.paidDispatch !== false) return bad("contract");
    if (p.issuer !== PRODUCER || p.audience !== CONSUMER || p.environment !== target.environment) return bad("audience");
    const from = timestamp(p.issuedAt), to = timestamp(p.expiresAt);
    if (!(from <= nowMs && to > nowMs && to <= c.expiresMs && c.expiresMs > nowMs && to > from)) return bad("expiry");
    if (p.outcome === "refused") {
      if (!SIGNED_REFUSALS.includes(p.reason) || !(p.fallback === null || FALLBACKS.includes(p.fallback)) || ![p.pins, p.pinsDigest, p.reference, p.gateway].every((v) => v === null)) return bad("contract");
      return Object.freeze({ ok: false, kind: "refused", reason: p.reason, fallback: p.fallback });
    }
    if (p.outcome !== "authorized" || p.reason !== null || p.fallback !== null) return bad("contract");
    if (!validPins(p.pins) || p.pinsDigest !== pinsDigest(p.pins)) return bad("pins");
    if (!pinsMatchTarget(p.pins, target)) return bad("target");
    if (target.operation === "authorize") return p.reference === null && p.gateway === null ? Object.freeze({ ok: true, kind: "pins", pins: p.pins, pinsDigest: p.pinsDigest }) : bad("contract");
    if (p.pinsDigest !== target.pinsDigest) return bad("pins");
    const ref = validateCrossPlatformArtwork(p.reference, crossPlatformExpected(stored, p.expiresAt), nowMs);
    if (!ref.ok) return bad("reference");
    if (!gatewayMatches(p.gateway, target, stored)) return bad("gateway");
    return Object.freeze({ ok: true, kind: "delivery", reference: ref.reference, gateway: p.gateway, expiresAt: p.expiresAt, publicationAuthorized: false });
  } catch { return bad("malformed"); }
}
