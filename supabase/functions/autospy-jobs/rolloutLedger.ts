// AutoSpy spend ledger (migration 20261229150000). With
// AUTOSPY_ROLLOUT_LEDGER=enforce every paid MarketCheck request must hold a
// granted reservation before fetch and is settled after. Missing or invalid
// enforcement must refuse paid transport. Only fresh reservations are owned
// by this worker; even a pending replay must not be dispatched or released.
export type LedgerRpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
export type LedgerTicket = { requestId: string; microusd: number };

export const ledgerEnforced = (env: (k: string) => string | undefined) =>
  (env("AUTOSPY_ROLLOUT_LEDGER") || "").trim().toLowerCase() === "enforce";

export const productionLedgerReady = (env: (k: string) => string | undefined, key: string) =>
  ledgerEnforced(env) && key.trim().length > 0 && !key.trim().toLowerCase().startsWith("mc_test_");

export function ledgerRequestId(runId: string, path: string, params: Record<string, string>): string {
  const keys = Object.keys(params).filter((k) => k !== "api_key").sort();
  return `autospy:${runId}:${path}?${keys.map((k) => `${k}=${params[k]}`).join("&")}`.slice(0, 200);
}

export async function ledgerReserve(rpc: LedgerRpc, a: { requestId: string; tenantId: string; rooftopId: string; path: string; runId: string }): Promise<LedgerTicket | null> {
  const { data, error } = await rpc("autospy_rollout_reserve", {
    p_request_id: a.requestId, p_caller: "autospy-collect", p_environment: "production", p_product: "autospy",
    p_tenant_id: a.tenantId, p_rooftop_id: a.rooftopId, p_endpoint: a.path, p_category: "syndication",
    p_run_id: a.runId, p_units: 1, p_priority: "scheduled", p_estimate_microusd: 0,
  });
  const r = data as { granted?: boolean; replay?: boolean; state?: string; reserved_microusd?: number } | null;
  if (error || !r || r.granted !== true || r.replay !== false || r.state !== "reserved") return null;
  return Number.isSafeInteger(r.reserved_microusd) && (r.reserved_microusd as number) > 0 ? { requestId: a.requestId, microusd: r.reserved_microusd as number } : null;
}

export async function ledgerDispatch(rpc: LedgerRpc, t: LedgerTicket): Promise<boolean> {
  const { data, error } = await rpc("autospy_rollout_dispatch", { p_request_id: t.requestId });
  return !error && data === true;
}

export async function ledgerSettle(rpc: LedgerRpc, t: LedgerTicket, outcome: "answered" | "no_answer" | "never_sent"): Promise<void> {
  try {
    await rpc("autospy_rollout_settle", { p_request_id: t.requestId, p_outcome: outcome, p_charged_microusd: outcome === "answered" ? t.microusd : null });
  } catch { /* an unsettled row stays counted as open exposure */ }
}
