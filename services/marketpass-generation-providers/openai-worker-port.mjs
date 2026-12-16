// Port between the generation worker and the OpenAI image profile. It only
// builds the {generate, lookup, lookupSupported:false} shape; the worker still
// accepts it solely through registerMockProvider, and real dispatch stays
// disabled in the profile. No HTTP client is imported: `send` is injected.
// OpenAI has no lookup by our key and no idempotency key, so only an explicit
// transient answer that carries a request id is retryable; a lost or ambiguous
// answer is held for the daily cost reconciliation.
import {createHash} from "node:crypto";
import {buildRequest, classifyFailure, parseResponse} from "./openai-image-provider.mjs";

const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const SHA = /^[a-f0-9]{64}$/;
const refuse = (message, retryable, extra = {}) => Object.assign(new Error(message), {retryable, ...extra});

export function createOpenAIProviderPort({send, toLosslessWebp, compose}) {
  if (typeof send !== "function" || typeof toLosslessWebp !== "function" || typeof compose !== "function") throw new TypeError("openai provider port");
  async function generate({dispatchKey, spec, model}, {signal} = {}) {
    const {prepared, quality, prompt, references} = await compose(spec);
    if (!prepared || dispatchKey !== prepared.idempotencyKey) throw refuse("dispatch key differs from the prepared dispatch", false);
    const request = buildRequest(prepared, {model, quality, prompt, references});
    let answer;
    try { answer = await send(request, {signal}); }
    catch (e) { answer = {transportError: e ?? true}; }
    if (!answer || answer.transportError || answer.status !== 200) {
      const c = classifyFailure(answer && typeof answer === "object" ? answer : {transportError: true});
      throw refuse("openai " + c.decision + ": " + c.reason, c.decision === "new-attempt", {decision: c.decision, reason: c.reason});
    }
    const parsed = parseResponse(request, answer);
    if (!parsed.accepted) throw refuse("openai answer refused: " + parsed.outcome, false, {decision: "review", reason: parsed.outcome, requestId: parsed.requestId ?? null});
    if (answer.body.model !== undefined && answer.body.model !== model) throw refuse("provider answered with a different model", false, {decision: "review", reason: "model-changed", requestId: parsed.requestId});
    const png = Buffer.from(answer.body.data[0].b64_json, "base64");
    if (sha256(png) !== parsed.imageSha256) throw refuse("provider image digest mismatch", false);
    const out = await toLosslessWebp(png);
    if (!out || !(out.webp instanceof Uint8Array) || out.webp.length < 1 || !SHA.test(out.pngRgbaSha256 ?? "") || out.pngRgbaSha256 !== out.webpRgbaSha256)
      throw refuse("webp conversion is not verified lossless", false);
    const bytes = out.webp;
    const body = {provider: "openai", requestId: parsed.requestId, providerImageSha256: parsed.imageSha256, responseModel: answer.body.model ?? model, usage: parsed.usage};
    let receipt = JSON.stringify(body);
    if (receipt.length > 256) receipt = JSON.stringify({provider: "openai", requestId: parsed.requestId, providerImageSha256: parsed.imageSha256});
    if (receipt.length > 256) receipt = JSON.stringify({requestId: parsed.requestId, providerImageSha256: parsed.imageSha256}).slice(0, 256);
    return {bytes, sha256: sha256(bytes), actualCents: parsed.chargeCents, receipt};
  }
  async function lookup() { throw new Error("lookup unsupported"); }
  return Object.freeze({generate, lookup, lookupSupported: false});
}
