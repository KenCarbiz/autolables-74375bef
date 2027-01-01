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

export const INVENTORY_ENDPOINT = "/v2/dealerships/inventory";

// Normalize the actual outgoing query as well as its identity. The provider
// rooftop list is a set; sorting it makes manual and scheduled requests agree.
export function canonicalInventoryParams(params: Record<string, string>): Record<string, string> {
  const entries = Object.keys(params).filter((k) => k.toLowerCase() !== "api_key").sort().map((k) =>
    [k, k === "mc_rooftop_id" && /^[A-Za-z0-9_-]+(,[A-Za-z0-9_-]+)*$/.test(params[k])
      ? [...new Set(params[k].split(","))].sort().join(",") : params[k]] as const);
  return Object.fromEntries(entries);
}

// Stable across worker restarts, manual/scheduled invocations and long queries.
// Sponsor and UTC collection date isolate independent authorized scopes.
// The database's unique request_id is the durable claim, not an in-memory cache.
export async function ledgerRequestId(day: string, tenantId: string, rooftopId: string, path: string, params: Record<string, string>): Promise<string> {
  const canonical = canonicalInventoryParams(params);
  const bytes = new TextEncoder().encode(JSON.stringify([day, tenantId, rooftopId, path, Object.entries(canonical)]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return "autospy:page:v1:" + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

export type InventoryReservation = {
  day: string; tenantId: string; rooftopId: string; path: string;
  params: Record<string, string>; runId: string; estimateMicrousd?: number;
};

export async function ledgerReserve(rpc: LedgerRpc, a: InventoryReservation): Promise<LedgerTicket | null> {
  const estimate = a.estimateMicrousd ?? 0;
  if (a.path !== INVENTORY_ENDPOINT || !a.tenantId || !a.rooftopId || !a.runId ||
      !/^\d{4}-\d{2}-\d{2}$/.test(a.day) || !Number.isSafeInteger(estimate) || estimate < 0) return null;
  const requestId = await ledgerRequestId(a.day, a.tenantId, a.rooftopId, a.path, a.params);
  // Deliberately no fallback to the old RPC: an installed legacy ledger alone
  // cannot prove that the approved aggregate ceiling is being enforced.
  const { data, error } = await rpc("autospy_rollout_reserve_approved", {
    p_request_id: requestId, p_caller: "autospy-collect", p_environment: "production", p_product: "autospy",
    p_tenant_id: a.tenantId, p_rooftop_id: a.rooftopId, p_endpoint: a.path, p_category: "syndication",
    p_run_id: a.runId, p_units: 1, p_priority: "scheduled", p_estimate_microusd: estimate,
  });
  const r = data as { granted?: boolean; replay?: boolean; state?: string; reserved_microusd?: number } | null;
  if (error || !r || r.granted !== true || r.replay !== false || r.state !== "reserved") return null;
  const amount = r.reserved_microusd;
  return typeof amount === "number" && Number.isSafeInteger(amount) && amount > 0 && amount >= estimate ? { requestId, microusd: amount } : null;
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

const enabled = (env: (k: string) => string | undefined, key: string) => (env(key) ?? "").trim().toLowerCase() === "true";
export const cycleRequested = (env: (k: string) => string | undefined) => enabled(env,"AUTOSPY_CYCLE_ENABLED");
// A new architecture cannot coexist with V1 or V2 even if only some legacy
// certification switches are present. An ambiguous configuration spends zero.
export const cycleCollectionSelected = (env: (k: string) => string | undefined) =>
  cycleRequested(env) && enabled(env,"AUTOSPY_RELEASE_ENABLED") &&
  enabled(env,"AUTOSPY_CYCLE_PROVIDER_CERTIFIED") && enabled(env,"AUTOSPY_CYCLE_PAID_CALLS_ENABLED") &&
  !enabled(env,"AUTOSPY_COLLECTION_ENABLED") && !enabled(env,"AUTOSPY_V2_COLLECTION_ENABLED");

// Time floor for the Hartford combined collection candidate, not proof of
// provider freshness. A 04:30 local preflight may not dispatch paid pages.
// Keep the UTC collection day equal to the local business date to prevent
// late-night manual retries from claiming a second set of daily page IDs.
export function cycleCollectionWindowOpen(now: Date, businessDate: string): boolean {
  if (!Number.isFinite(now.getTime()) || !/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) return false;
  return now.toISOString().slice(0,10) === businessDate &&
    now.getTime() >= Date.parse(businessDate + "T11:30:00.000Z");
}
