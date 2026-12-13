// GENERATED — do not edit.
// Mirror of src/lib/autospy/collectionInvocationV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CollectionInvocationV2 = {
  kind: "manual" | "scheduled";
  watchlistId: string;
  dispatchId: string | null;
};

// Service/cron authentication and all paid-call controls remain required in
// the handler. A scheduled request can name only the configured pilot; it
// cannot select another watchlist, contract, provider, price or budget.
export function readCollectionInvocationV2(body: string, configuredWatchlistId: string): CollectionInvocationV2 | null {
  if (!UUID.test(configuredWatchlistId) || body.length > 4096) return null;
  let value: unknown;
  try { value = body.trim() ? JSON.parse(body) : null; } catch { return null; }
  const watchlistId = configuredWatchlistId.toLowerCase();
  if (value === null) return { kind: "manual", watchlistId, dispatchId: null };
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).length === 0) return { kind: "manual", watchlistId, dispatchId: null };
  if (Object.keys(input).some(key => !["op", "watchlistId", "dispatchId"].includes(key)) ||
      input.op !== "scheduled_v2_collection" || typeof input.watchlistId !== "string" ||
      input.watchlistId.toLowerCase() !== watchlistId || typeof input.dispatchId !== "string" || !UUID.test(input.dispatchId)) return null;
  return { kind: "scheduled", watchlistId, dispatchId: input.dispatchId.toLowerCase() };
}

export async function authorizeCollectionDispatchV2(
  invocation: CollectionInvocationV2,
  contractRef: string,
  phase: "begin" | "current",
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>,
): Promise<boolean> {
  if (invocation.kind === "manual") return true;
  if (!invocation.dispatchId || !contractRef.trim()) return false;
  try {
    const result = await rpc(phase === "begin" ? "autospy_v2_begin_dispatch_candidate" : "autospy_v2_dispatch_current_candidate", {
      p_dispatch: invocation.dispatchId, p_watchlist: invocation.watchlistId, p_contract: contractRef,
    });
    return !result.error && result.data === true;
  } catch { return false; }
}
