// Port between the generation worker and the OpenAI image profile. It only
// builds the {generate, lookup, lookupSupported:false} shape; the worker
// refuses it in registerMockProvider (see OPENAI_PORT) and real dispatch stays
// disabled in the profile. No HTTP client is imported: `send` is injected.
// OpenAI has no lookup by our key and no idempotency key, so only an explicit
// transient answer that carries a request id is retryable; a lost or ambiguous
// answer is held for the daily cost reconciliation.
import {createHash} from "node:crypto";
import {buildRequest, classifyFailure, costCentsFromUsage, parseResponse} from "./openai-image-provider.mjs";

const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const SHA = /^[a-f0-9]{64}$/;
const refuse = (message, retryable, extra = {}) => Object.assign(new Error(message), {retryable, ...extra});
// Marks the port so the worker's registerMockProvider refuses it; only the
// test-support registration helper may wrap it.
export const OPENAI_PORT = Symbol.for("marketpass.openai-provider-port");

// A 200 answer that carried image bytes was billed whether or not it is
// accepted: keep the bytes, the request id and the usage-derived cents on the
// error so the caller can persist the image and record the charge.
function billedImage(answer, model) {
  const b64 = answer?.body?.data?.[0]?.b64_json;
  if (answer?.status !== 200 || typeof b64 !== "string") return {};
  const png = Buffer.from(b64, "base64");
  if (png.length < 1) return {};
  const id = Object.entries(answer.headers ?? {}).find(([k]) => k.toLowerCase() === "x-request-id")?.[1];
  return {png, pngSha256: sha256(png), requestId: typeof id === "string" && id ? id : null, usage: answer.body.usage ?? null,
    chargeCents: costCentsFromUsage(model, answer.body.usage)};
}

export function createOpenAIProviderPort({send, toLosslessWebp, compose}) {
  if (typeof send !== "function" || typeof toLosslessWebp !== "function" || typeof compose !== "function") throw new TypeError("openai provider port");
  async function generate({dispatchKey, spec, model}, {signal} = {}) {
    const {prepared, quality, prompt, references, referenceBytes} = await compose(spec, {dispatchKey, model});
    if (!prepared || dispatchKey !== prepared.idempotencyKey) throw refuse("dispatch key differs from the prepared dispatch", false);
    const request = buildRequest(prepared, {model, quality, prompt, references});
    let answer;
    try { answer = await send(request, referenceBytes === undefined ? {signal} : {signal, references: referenceBytes}); }
    catch (e) { answer = {transportError: e ?? true}; }
    if (!answer || answer.transportError || answer.status !== 200) {
      const c = classifyFailure(answer && typeof answer === "object" ? answer : {transportError: true});
      throw refuse("openai " + c.decision + ": " + c.reason, c.decision === "new-attempt", {decision: c.decision, reason: c.reason});
    }
    const parsed = parseResponse(request, answer);
    const kept = billedImage(answer, request.fields.model);
    if (!parsed.accepted) throw refuse("openai answer refused: " + parsed.outcome, false, {...kept, decision: "review", reason: parsed.outcome, requestId: parsed.requestId ?? kept.requestId ?? null});
    const png = Buffer.from(answer.body.data[0].b64_json, "base64");
    if (sha256(png) !== parsed.imageSha256) throw refuse("provider image digest mismatch", false, kept);
    let out;
    try { out = await toLosslessWebp(png); }
    catch (e) { throw refuse("webp conversion failed: " + (e?.message ?? e), false, {...kept, reason: "webp-conversion-failed"}); }
    if (!out || !(out.webp instanceof Uint8Array) || out.webp.length < 1 || !SHA.test(out.pngRgbaSha256 ?? "") || out.pngRgbaSha256 !== out.webpRgbaSha256)
      throw refuse("webp conversion is not verified lossless", false, {...kept, reason: "webp-not-verified-lossless"});
    const bytes = out.webp;
    const u = parsed.usage, d = u.input_tokens_details ?? {};
    const core = {provider: "openai", requestId: parsed.requestId, providerImageSha256: parsed.imageSha256, responseModel: answer.body.model ?? model};
    let receipt = JSON.stringify({...core, tokens: [u.output_tokens, d.image_tokens ?? 0, d.text_tokens ?? 0]});
    if (receipt.length > 256) receipt = JSON.stringify(core);
    if (receipt.length > 256) receipt = JSON.stringify({requestId: parsed.requestId, providerImageSha256: parsed.imageSha256});
    if (receipt.length > 256) receipt = JSON.stringify({requestIdSha256: sha256(String(parsed.requestId)), providerImageSha256: parsed.imageSha256});
    return {bytes, sha256: sha256(bytes), actualCents: parsed.chargeCents, receipt};
  }
  async function lookup() { throw new Error("lookup unsupported"); }
  const port = {generate, lookup, lookupSupported: false};
  Object.defineProperty(port, OPENAI_PORT, {value: true, enumerable: false});
  return Object.freeze(port);
}
