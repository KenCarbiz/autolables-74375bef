import { sha256Hex } from "./policy.ts";
import { isStudioOnboardingResult, validateStudioOnboardingRequest, type StudioOnboardingResult } from "./onboardingPolicy.ts";

export const ONBOARDING_REQUEST_BYTES = 8_192;
export type OnboardingHandlerDependencies = {
  enabled: boolean;
  request: (args: { tokenHash: string; commandId: string; name: string; email: string; role: string; consent: true }) => Promise<unknown>;
};

/** Read a bounded public request; neither a bearer demo token nor contact data is logged. */
async function readBody(request: Request): Promise<unknown> {
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > ONBOARDING_REQUEST_BYTES)) throw new Error("invalid_request");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("invalid_request");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > ONBOARDING_REQUEST_BYTES) { await reader.cancel(); throw new Error("invalid_request"); }
      chunks.push(item.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

/** SQL performs the final token/expiry/revocation check in the same transaction as insertion. */
export async function handleStudioOnboardingRequest(request: Request, deps: OnboardingHandlerDependencies): Promise<{ status: number; body: StudioOnboardingResult }> {
  if (!deps.enabled) return { status: 503, body: { ok: false, error: "onboarding_unavailable" } };
  if (request.method !== "POST") return { status: 405, body: { ok: false, error: "method_not_allowed" } };
  let input: unknown;
  try { input = await readBody(request); }
  catch { return { status: 400, body: { ok: false, error: "invalid_request" } }; }
  const parsed = validateStudioOnboardingRequest(input);
  if (!parsed.ok) return { status: 400, body: { ok: false, error: "invalid_request" } };
  try {
    const { token, commandId, contact, consent } = parsed.value;
    const value = await deps.request({ tokenHash: await sha256Hex(token), commandId, ...contact, consent });
    if (value === null) return { status: 404, body: { ok: false, error: "request_unavailable" } };
    if (typeof value !== "object" || !value || Array.isArray(value)) throw new Error("invalid_result");
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === "error") {
      const error = (value as { error: unknown }).error;
      if (error === "command_conflict") return { status: 409, body: { ok: false, error } };
      if (error === "request_limit") return { status: 429, body: { ok: false, error } };
    }
    if (keys.length !== 3 || !keys.every(k => ["requestId", "state", "replayed"].includes(k))) throw new Error("invalid_result");
    const body = { ...value, ok: true };
    if (!isStudioOnboardingResult(body) || !body.ok) throw new Error("invalid_result");
    return { status: body.replayed ? 200 : 201, body };
  } catch {
    // The write may already have committed. Preserve the command for an explicit retry.
    return { status: 503, body: { ok: false, error: "outcome_unknown" } };
  }
}
