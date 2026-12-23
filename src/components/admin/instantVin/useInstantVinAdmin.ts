import { useCallback, useEffect, useRef, useState } from "react";
import {
  loadOverview, setRooftop, updateAuthorization,
  type AdminFailure, type AdminResult, type AdminRpc, type AuthorizationPatch, type InstantVinAdminOverview, type RooftopChange,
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

/** Reads the overview and runs the two writes, reloading after each accepted change. */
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

  const run = useCallback(async <T,>(work: () => Promise<AdminResult<T>>): Promise<AdminResult<T>> => {
    setBusy(true);
    try {
      const r = await work();
      if (r.ok) await reload();
      return r;
    } finally {
      if (alive.current) setBusy(false);
    }
  }, [reload]);

  const update = useCallback((patch: AuthorizationPatch) => run(() => updateAuthorization(rpc, patch)), [rpc, run]);
  const rooftop = useCallback((change: RooftopChange) => run(() => setRooftop(rpc, change)), [rpc, run]);

  return { state, busy, reload, update, rooftop };
}
