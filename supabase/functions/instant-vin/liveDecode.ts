// One paid NeoVIN decode, in the only order allowed: the owner's pull
// authorization (recorded before the request), then the shared provider gate,
// then the provider. The provider's answer is written to the provider ledger
// and to the pull's row while the caller enriches and draws; the service
// awaits that settlement before it answers.
import { authorizePull, finishPull, productFor, pullOutcome, type LedgerClient, type Via } from "./ledger.ts";
import type { DecodeOutcome } from "./service.ts";

interface ProviderAnswer {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}

export interface LiveDecodeEnv {
  client: LedgerClient;
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  fetch(url: string, init: { signal: AbortSignal }): Promise<ProviderAnswer>;
  admit(a: { url: string; caller: string; tenantId: string; vin: string; purpose: string; priority: 2 }): Promise<{ admitted: boolean; eventId: number | null; reason?: string | null }>;
  record(eventId: number | null, status: number | null, bodyText: string | null, headers: { get(name: string): string | null } | null): Promise<unknown>;
  clock(): number;
  requestId(): string;
}

const timedOut = (e: unknown): boolean => {
  const name = e && typeof e === "object" ? (e as { name?: unknown }).name : null;
  return name === "TimeoutError" || name === "AbortError";
};

export async function liveDecode(env: LiveDecodeEnv, tenantId: string, vin: string, via: Via): Promise<DecodeOutcome> {
  const url = `${env.baseUrl}/decode/car/neovin/${encodeURIComponent(vin)}/specs`;
  const t0 = env.clock();
  const pull = await authorizePull(env.client, { tenantId, vin, via, product: productFor(via), requestId: env.requestId() });
  if (!pull.ok) {
    const timings = { pull_gate: env.clock() - t0 };
    if (pull.reason === "pull_in_flight") return { ok: false, reason: "in_flight", detail: pull.reason, retryAfterSeconds: pull.retryAfterSeconds, timings };
    if (pull.reason === "pull_duplicate_recent_pull") return { ok: false, reason: "duplicate_recent_pull", detail: pull.reason, retryAfterSeconds: pull.retryAfterSeconds, timings };
    return { ok: false, reason: "budget_refused", detail: pull.reason, timings };
  }
  const gate = await env.admit({ url, caller: "instant-vin", tenantId, vin, purpose: "instant_vin_miss", priority: 2 });
  const pullGate = env.clock() - t0;
  if (!gate.admitted) {
    // Recorded, then refused by the shared gate: close the row so it does not hold the VIN as in flight.
    const settle = pull.pullId ? finishPull(env.client, pull.pullId, "error", null, null) : undefined;
    return { ok: false, reason: "budget_refused", detail: gate.reason ?? null, timings: { pull_gate: pullGate }, settle };
  }

  const t1 = env.clock();
  let answer: ProviderAnswer | null = null;
  let payload: unknown = null;
  let thrown: "timeout" | "error" | null = null;
  try {
    answer = await env.fetch(`${url}?api_key=${encodeURIComponent(env.apiKey)}`, { signal: AbortSignal.timeout(env.timeoutMs) });
    payload = answer.ok ? await answer.json().catch(() => null) : null;
  } catch (e) {
    thrown = timedOut(e) ? "timeout" : "error";
  }
  const provider = env.clock() - t1;
  const status = answer ? answer.status : null;
  const usable = !!payload && typeof payload === "object";
  const outcome = pullOutcome({ status, ok: !!answer?.ok, payload: usable, thrown });
  const settle = Promise.all([
    env.record(gate.eventId, status, status === 429 ? "rate limited" : null, answer ? answer.headers : null).catch(() => null),
    pull.pullId ? finishPull(env.client, pull.pullId, outcome, status, Math.round(provider)) : null,
  ]);
  const timings = { pull_gate: pullGate, provider };

  if (!answer) return { ok: false, reason: "provider_timeout", timings, settle };
  if (status === 429) return { ok: false, reason: "provider_rate_limited", timings, settle };
  if (status === 404 || status === 422) return { ok: false, reason: "provider_unsupported", timings, settle };
  if (!answer.ok || !usable) return { ok: false, reason: "provider_error", detail: String(status), timings, settle };
  return { ok: true, payload, fixture: false, timings, settle };
}
