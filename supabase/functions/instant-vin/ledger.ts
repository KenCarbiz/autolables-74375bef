// The owner's authorization for one pull and the provider's answer on it.
// instant_vin_authorize_pull_v2 is asked first; while it is not installed
// (PostgREST PGRST202, Postgres 42883) v1 is asked exactly as before. Anything
// but an explicit yes refuses: an error, an unreadable row or a missing v1 all
// mean no decode is requested.

export type Via = "member" | "sister_app";
export type Product = "autolabels" | "autofilm";
export type PullOutcome = "ok" | "unsupported" | "rate_limited" | "timeout" | "error";

export interface RpcAnswer { data: unknown; error: unknown }
export interface LedgerClient { rpc(fn: string, args: Record<string, unknown>): PromiseLike<RpcAnswer> }

export const productFor = (via: Via): Product => (via === "sister_app" ? "autofilm" : "autolabels");

export type PullDecision =
  | { ok: true; pullId: number | null; version: 1 | 2 }
  | { ok: false; reason: string; retryAfterSeconds: number | null; version: 1 | 2 };

export function pullAuthorized(answer: { data: unknown; error: unknown }): { ok: true } | { ok: false; reason: string } {
  if (answer.error) return { ok: false, reason: "pull_gate_unavailable" };
  const row = Array.isArray(answer.data) ? answer.data[0] : answer.data;
  if (!row || typeof row !== "object") return { ok: false, reason: "pull_gate_unavailable" };
  const r = row as { authorized?: unknown; reason?: unknown };
  if (r.authorized === true) return { ok: true };
  return { ok: false, reason: typeof r.reason === "string" && r.reason ? `pull_${r.reason}` : "pull_not_authorized" };
}

export function functionMissing(error: unknown): boolean {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : null;
  return code === "PGRST202" || code === "42883";
}

const rpc = async (client: LedgerClient, fn: string, args: Record<string, unknown>): Promise<RpcAnswer> => {
  try {
    return await client.rpc(fn, args);
  } catch (e) {
    return { data: null, error: e ?? "rpc_threw" };
  }
};

export async function authorizePull(
  client: LedgerClient,
  a: { tenantId: string; vin: string; via: Via; product: Product; requestId: string },
): Promise<PullDecision> {
  const v2 = await rpc(client, "instant_vin_authorize_pull_v2", {
    p_tenant_id: a.tenantId, p_vin: a.vin, p_via: a.via, p_product: a.product, p_request_id: a.requestId,
  });
  if (v2.error && functionMissing(v2.error)) {
    const v1 = pullAuthorized(await rpc(client, "instant_vin_authorize_pull", { p_tenant_id: a.tenantId, p_vin: a.vin, p_via: a.via }));
    return v1.ok ? { ok: true, pullId: null, version: 1 } : { ok: false, reason: v1.reason, retryAfterSeconds: null, version: 1 };
  }
  const unavailable: PullDecision = { ok: false, reason: "pull_gate_unavailable", retryAfterSeconds: null, version: 2 };
  if (v2.error) return unavailable;
  const row = Array.isArray(v2.data) ? v2.data[0] : v2.data;
  if (!row || typeof row !== "object") return unavailable;
  const r = row as { authorized?: unknown; reason?: unknown; pull_id?: unknown; retry_after_seconds?: unknown };
  if (r.authorized === true) {
    const id = Number(r.pull_id);
    return { ok: true, pullId: Number.isSafeInteger(id) && id > 0 ? id : null, version: 2 };
  }
  const retry = Number(r.retry_after_seconds);
  return {
    ok: false,
    reason: typeof r.reason === "string" && r.reason ? `pull_${r.reason}` : "pull_not_authorized",
    retryAfterSeconds: r.retry_after_seconds !== null && Number.isSafeInteger(retry) && retry > 0 ? retry : null,
    version: 2,
  };
}

/** What the provider's answer was, for the pull's ledger row. */
export function pullOutcome(answer: { status: number | null; ok: boolean; payload: boolean; thrown: "timeout" | "error" | null }): PullOutcome {
  if (answer.thrown) return answer.thrown;
  if (answer.status === 404 || answer.status === 422) return "unsupported";
  if (answer.status === 429) return "rate_limited";
  return answer.ok && answer.payload ? "ok" : "error";
}

/** Once per pull; a ledger that cannot be reached never fails the scan. */
export async function finishPull(client: LedgerClient, pullId: number, outcome: PullOutcome, httpStatus: number | null, latencyMs: number | null): Promise<boolean> {
  const answer = await rpc(client, "instant_vin_finish_pull", {
    p_pull_id: pullId, p_outcome: outcome, p_http_status: httpStatus, p_latency_ms: latencyMs,
  });
  return !answer.error && answer.data === true;
}
