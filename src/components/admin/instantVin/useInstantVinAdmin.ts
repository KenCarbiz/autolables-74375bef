import { useCallback, useEffect, useRef, useState } from "react";
import {
  approvePull, loadOverview, reconcile, revokeApproval, setRooftop, setStore, updateAuthorization,
  type AdminFailure, type AdminResult, type AdminRpc, type AuthorizationPatch, type InstantVinAdminOverview, type RooftopPatch, type StoreSettings,
} from "@/lib/instantVinAdmin";

export type ConsoleState =
  | { status: "loading" }
  | { status: "ready"; overview: InstantVinAdminOverview }
  | { status: "not_installed" }
  | { status: "forbidden" }
  | { status: "failed"; message: string };

const fromFailure = (f: AdminFailure): ConsoleState =>
  f.kind === "not_installed" ? { status: "not_installed" }
    : f.kind === "forbidden" ? { status: "forbidden" }
      : { status: "failed", message: f.message };

/** Reads the overview and runs the writes, reloading after each accepted change. A dry-run reconciliation reloads nothing. */
export function useInstantVinAdmin(rpc: AdminRpc) {
  const [state, setState] = useState<ConsoleState>({ status: "loading" });
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const reload = useCallback(async () => {
    const r = await loadOverview(rpc);
    if (alive.current) setState(r.ok ? { status: "ready", overview: r.value } : fromFailure(r.failure));
  }, [rpc]);

  useEffect(() => { void reload(); }, [reload]);

  const run = useCallback(async <T,>(work: () => Promise<AdminResult<T>>, refresh = true): Promise<AdminResult<T>> => {
    setBusy(true);
    try {
      const r = await work();
      if (r.ok && refresh) await reload();
      return r;
    } finally {
      if (alive.current) setBusy(false);
    }
  }, [reload]);

  const update = useCallback((patch: AuthorizationPatch) => run(() => updateAuthorization(rpc, patch)), [rpc, run]);
  const rooftop = useCallback((tenantId: string, patch: RooftopPatch) => run(() => setRooftop(rpc, tenantId, patch)), [rpc, run]);
  const store = useCallback((tenantId: string, storeId: string, v: StoreSettings) => run(() => setStore(rpc, tenantId, storeId, v)), [rpc, run]);
  const approve = useCallback((tenantId: string, vin: string, minutes: number, note: string | null) => run(() => approvePull(rpc, tenantId, vin, minutes, note)), [rpc, run]);
  const revoke = useCallback((id: number, reason: string | null) => run(() => revokeApproval(rpc, id, reason)), [rpc, run]);
  const reconcileRun = useCallback((apply: boolean) => run(() => reconcile(rpc, apply), apply), [rpc, run]);

  return { state, busy, reload, update, rooftop, store, approve, revoke, reconcile: reconcileRun };
}
