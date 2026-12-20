// Read-only retrieval of a prepared MarketPASS snapshot (marketpass-shared-1.0.0).
//
// One service-role RPC, mp_read_current_snapshot, which applies every gate in
// the database (open stay, present inventory, active subscribed store, active
// in-stock custody instance, no custody milestone after the snapshot's fence,
// unexpired window). This module adds the contract check and turns every other
// outcome into a miss. A miss never queues work, never calls a provider and
// never generates: the caller renders the current governed route or shows the
// unavailable state. No route calls this yet; wiring it is a separate,
// approved step. It lives in its own folder, not _shared/, because _shared/
// plus the largest function is held under Lovable's upload ceiling
// (src/lib/factorySticker/edgeLibSync.test.ts) and every function ships all
// of _shared/; this folder will become the retrieval function itself.
import {
  type MarketPassSharedSnapshot, type SharedScope, validateSharedSnapshot,
} from "./contract.ts";

export type SnapshotRead =
  | { kind: "ready"; snapshot: MarketPassSharedSnapshot; sha: string; revision: number; expiresAt: string }
  | { kind: "miss"; reason: string };

// deno-lint-ignore no-explicit-any
type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: any }> };

const MISS = (reason: string): SnapshotRead => ({ kind: "miss", reason });

/** Scope must already be server-derived (tenant, store, custody instance, VIN). */
export async function readCurrentMarketPassSnapshot(db: Rpc, scope: SharedScope, nowMs: number = Date.now()): Promise<SnapshotRead> {
  let res: { data: unknown; error: unknown };
  try {
    res = await db.rpc("mp_read_current_snapshot", { p_tenant: scope.tenantId, p_store: scope.storeId, p_vin: scope.vin });
  } catch {
    return MISS("read_failed");
  }
  // A failed read can look like an empty one ({ data: null }); say which it was.
  if (res.error) return MISS("read_failed");
  const rows = Array.isArray(res.data) ? res.data : null;
  if (!rows) return MISS("read_failed");
  if (rows.length === 0) return MISS("not_ready");
  if (rows.length !== 1) return MISS("ambiguous");
  const row = rows[0] as Record<string, unknown>;
  if (row.instance_id !== scope.instanceId) return MISS("instance_changed");
  const expires = typeof row.expires_at === "string" ? Date.parse(row.expires_at) : NaN;
  if (!Number.isFinite(expires) || expires <= nowMs) return MISS("expired");
  if (typeof row.sha !== "string" || !/^[a-f0-9]{64}$/.test(row.sha)) return MISS("digest");
  if (typeof row.revision !== "number" || !Number.isSafeInteger(row.revision) || row.revision < 1) return MISS("revision");
  const checked = validateSharedSnapshot(row.body, scope);
  if (!checked.ok) return MISS(`contract_${checked.reason}`);
  return { kind: "ready", snapshot: checked.snapshot, sha: row.sha, revision: row.revision, expiresAt: new Date(expires).toISOString() };
}
