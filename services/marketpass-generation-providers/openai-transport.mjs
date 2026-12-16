// HTTPS transport for the OpenAI image port. It is built and tested offline:
// send() refuses to call fetch unless the caller passes enabled === true and
// openai-image-provider's REAL_DISPATCH_ENABLED is true, and that constant stays
// false in this build, so no live call is possible without a separate change.
// `send` is shaped for createOpenAIProviderPort: send(request, {signal, references}).
import {createHash} from "node:crypto";
import {REAL_DISPATCH_ENABLED} from "./openai-image-provider.mjs";

export const DEFAULT_BASE_URL = "https://api.openai.com/v1";
export const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
const MAX_REFERENCES = 16;
const SHA = /^[a-f0-9]{64}$/;
const LOOPBACK = /^http:\/\/127\.0\.0\.1:\d{1,5}(\/v1)?$/;
const ENDPOINTS = new Set(["/v1/images/generations", "/v1/images/edits"]);
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const transportFailure = (message) => Object.assign(new Error(message), {transportError: true});
const refusal = (message) => Object.assign(new Error(message), {transportError: false});

export function checkBaseUrl(baseUrl, {loopback}) {
  if (typeof baseUrl !== "string") throw new TypeError("baseUrl");
  const trimmed = baseUrl.replace(/\/+$/, "");
  if (loopback) {
    if (!LOOPBACK.test(trimmed)) throw new TypeError("test transport only talks to http://127.0.0.1:<port>");
    return trimmed;
  }
  let u;
  try { u = new URL(trimmed); } catch { throw new TypeError("baseUrl"); }
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) throw new TypeError("baseUrl must be a plain https URL");
  return trimmed;
}

// Resolve request.endpoint (which already starts with /v1) against a base that
// may or may not end in /v1.
export function joinUrl(base, path) {
  return base.replace(/\/v1$/, "") + path;
}

// One bounded exchange: timeout combined with the caller's signal, redirects
// returned as answers, response size capped while streaming. The returned
// error messages never carry headers, URLs with credentials or the key.
export async function boundedFetch(fetchImpl, url, init, {signal, timeoutMs, maxBytes = MAX_RESPONSE_BYTES}) {
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
  const onAbort = () => ctl.abort();
  if (signal) { if (signal.aborted) ctl.abort(); else signal.addEventListener("abort", onAbort, {once: true}); }
  try {
    const res = await fetchImpl(url, {...init, redirect: "manual", signal: ctl.signal});
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) { ctl.abort(); throw transportFailure("openai response too large"); }
    const chunks = [];
    let total = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) { ctl.abort(); throw transportFailure("openai response too large"); }
        chunks.push(value);
      }
    }
    const headers = {};
    res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    let body = null;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { body = null; }
    return {status: res.status, headers, body};
  } catch (e) {
    if (e?.transportError) throw e;
    throw transportFailure(timedOut ? "openai request timed out" : signal?.aborted ? "openai request aborted" : "openai network error" + (e?.cause?.code ? " (" + e.cause.code + ")" : ""));
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

function make({fetchImpl, baseUrl = DEFAULT_BASE_URL, apiKey, projectId, timeoutMs = 120000, enabled}, {loopback, requireRealDispatch}) {
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl");
  if (typeof apiKey !== "string" || apiKey.length < 1) throw new TypeError("apiKey");
  if (projectId !== undefined && (typeof projectId !== "string" || projectId.length < 1)) throw new TypeError("projectId");
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) throw new TypeError("timeoutMs");
  const base = checkBaseUrl(baseUrl, {loopback});
  return async function send(request, {signal, references: bytesBySha = {}} = {}) {
    if (enabled !== true || (requireRealDispatch && REAL_DISPATCH_ENABLED !== true)) throw new Error("OpenAI real dispatch is disabled in this build");
    if (!request || !ENDPOINTS.has(request.endpoint) || !request.fields || typeof request.fields !== "object") throw refusal("unsupported request");
    let payload = request.fields;
    if (request.endpoint === "/v1/images/edits") {
      const refs = request.references;
      if (!Array.isArray(refs) || refs.length < 1 || refs.length > MAX_REFERENCES) throw refusal("edit needs 1 to " + MAX_REFERENCES + " references");
      const images = refs.map((r) => {
        const bytes = SHA.test(r?.sha256 ?? "") ? bytesBySha[r.sha256] : undefined;
        if (!(bytes instanceof Uint8Array)) throw refusal("reference bytes missing");
        if (sha256(bytes) !== r.sha256) throw refusal("reference bytes do not match their digest");
        return {image_url: "data:image/png;base64," + Buffer.from(bytes).toString("base64")};
      });
      payload = {...request.fields, images};
    } else if (Array.isArray(request.references) && request.references.length) throw refusal("generations takes no references");
    const headers = {"content-type": "application/json", authorization: "Bearer " + apiKey};
    if (projectId) headers["openai-project"] = projectId;
    return boundedFetch(fetchImpl, joinUrl(base, request.endpoint), {method: "POST", headers, body: JSON.stringify(payload)}, {signal, timeoutMs});
  };
}

export function createOpenAISend(opts) {
  return make(opts ?? {}, {loopback: false, requireRealDispatch: true});
}

// Test-only seam: it skips the REAL_DISPATCH_ENABLED check so the HTTP path can
// be exercised, and in exchange it can only reach http://127.0.0.1:<port>, so
// it can never carry a request or a key to a real provider.
export function createOpenAISendForTest(opts) {
  return make(opts ?? {}, {loopback: true, requireRealDispatch: false});
}
