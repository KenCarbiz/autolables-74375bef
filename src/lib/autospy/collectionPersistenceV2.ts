import { executeCollectionV2, type RuntimeCollectionDeps } from "./runtimeCollectionV2.ts";
import { planObservationPersistence, type PersistenceLicense } from "./persistenceV2.ts";
import type { DealerRun, WatchMember } from "./collect.ts";

type Plan = ReturnType<typeof planObservationPersistence>;
export type PersistenceRpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
export type PersistedCollectionDeps = Omit<RuntimeCollectionDeps, "licenseVerified"> & {
  license: PersistenceLicense;
  persist: (runKey: string, plan: Plan) => Promise<boolean>;
};
export type CollectionSummary = {
  status: DealerRun["status"]; reason: string | null; persisted: boolean; rows: number; events: number;
};
export function v2RunKey(dealerId: string, now: Date): string {
  if (!dealerId.trim() || !Number.isFinite(now.getTime())) throw Error("invalid_run_key");
  return "v2:" + dealerId + ":" + now.toISOString().slice(0, 10);
}

// Service-only transactional writer adapter. Caller supplies the authenticated
// server RPC client, never a dealer-facing client. A successful provider
// response alone cannot become committed evidence.
export function createV2PersistenceWriter(rpc: PersistenceRpc) {
  return async (runKey: string, plan: Plan): Promise<boolean> => {
    const { data, error } = await rpc("autospy_v2_persist_run", {
      p_dealer: plan.dealerId, p_contract: plan.contractRef, p_run_key: runKey,
      p_status: plan.status, p_observations: plan.observations, p_events: plan.events,
    });
    if (error || !data || typeof data !== "object") return false;
    const row = data as { observations_inserted?: unknown; events_inserted?: unknown };
    return typeof row.observations_inserted === "number" &&
      Number.isSafeInteger(row.observations_inserted) &&
      row.observations_inserted >= 0 && row.observations_inserted <= plan.observations.length &&
      row.events_inserted === plan.events.length;
  };
}

// No provider authorization is inferred from a license. All existing release,
// provider certification, current sponsor and budget gates remain required.
export async function collectAndPersistV2(members: readonly WatchMember[], deps: PersistedCollectionDeps): Promise<Record<string, CollectionSummary>> {
  const license = deps.license;
  const licenseVerified = !!license.contractRef.trim() && license.sharedStorageAllowed === true &&
    Number.isFinite(deps.now.getTime()) && Date.parse(license.validUntil) > deps.now.getTime() &&
    Number.isSafeInteger(license.retentionSeconds) && license.retentionSeconds > 0;
  const runs = await executeCollectionV2(members, { ...deps, licenseVerified });
  const out: Record<string, CollectionSummary> = Object.create(null);
  for (const [dealerId, run] of Object.entries(runs)) {
    if (!["fresh", "baseline_pending", "no_new_observation"].includes(run.status) || run.reason !== null || !run.rows.length) {
      out[dealerId] = { status: run.status, reason: run.reason, persisted: false, rows: 0, events: 0 };
      continue;
    }
    try {
      const plan = planObservationPersistence(dealerId, run, license, deps.now);
      if (await deps.persist(v2RunKey(dealerId, deps.now), plan) !== true) throw Error("write_refused");
      out[dealerId] = { status: run.status, reason: null, persisted: true, rows: plan.observations.length, events: plan.events.length };
    } catch {
      out[dealerId] = { status: "failed", reason: "transactional_persistence_failed", persisted: false, rows: 0, events: 0 };
    }
  }
  return out;
}
