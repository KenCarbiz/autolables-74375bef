import { useCallback, useEffect, useMemo, useState } from "react";
import {
  chooseStore, normalizeStoreId, type StoreChoice, type StoreList, type StorePort, type StorePreference,
} from "@/lib/instantSticker/store";

export interface ScanStoreSelection {
  /** Null without a tenant, or where no store is read (the screen is switched off). */
  choice: StoreChoice | null;
  pick(storeId: string): void;
  retry(): void;
}

/**
 * The store this person scans for in this tenant: the tenant's active stores,
 * read once per tenant, and chooseStore's pick among them. A pick on this
 * screen wins for the rest of the page and is remembered as the person's
 * preference for the tenant. With no port nothing is read.
 */
export function useScanStore({ port, userId, tenantId, contextStoreId, preference }: {
  port: StorePort | null;
  userId: string | null;
  tenantId: string | null;
  /** The app's current store (TenantContext), used when it is one of the tenant's active stores. */
  contextStoreId: string | null;
  preference: StorePreference | null;
}): ScanStoreSelection {
  const scope = port && userId && tenantId ? `${userId}:${tenantId}` : "";
  const [list, setList] = useState<{ scope: string; value: StoreList } | null>(null);
  const [picked, setPicked] = useState<{ scope: string; id: string } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!port || !scope || !tenantId) return;
    const ac = new AbortController();
    let live = true;
    port.list(tenantId, { signal: ac.signal })
      .catch((): StoreList => ({ status: "failed" }))
      .then((value) => { if (live) setList({ scope, value }); });
    return () => { live = false; ac.abort(); };
  }, [port, scope, tenantId, attempt]);

  const choice = useMemo<StoreChoice | null>(() => {
    if (!scope || !userId || !tenantId) return null;
    const current = list?.scope === scope ? list.value : null;
    if (!current) return { status: "loading" };
    if (current.status !== "ok") return { status: "failed", why: current.status };
    return chooseStore(current.stores, {
      picked: picked?.scope === scope ? picked.id : null,
      context: contextStoreId,
      preferred: preference?.get(userId, tenantId) ?? null,
    });
  }, [scope, userId, tenantId, list, picked, contextStoreId, preference]);

  const pick = useCallback((storeId: string) => {
    const id = normalizeStoreId(storeId);
    if (!id || !scope || !userId || !tenantId) return;
    setPicked({ scope, id });
    preference?.set(userId, tenantId, id);
  }, [scope, userId, tenantId, preference]);

  const retry = useCallback(() => {
    setList(null);
    setAttempt((a) => a + 1);
  }, []);

  return { choice, pick, retry };
}
