// Which store a scan is for (STORE-CONTRACT.md). A store is a dealer_stores
// row, one rooftop of a dealer group (the tenant). Instant VIN is switched on
// and counted per store, so every lookup and every session request names one:
//   - a tenant with one active store sends that store;
//   - a tenant with several picks one: the app's current store when it is one
//     of them, else the store this person last picked for this tenant (kept in
//     localStorage as a preference, the store id and nothing else), else the
//     person chooses before the first scan;
//   - a tenant with no active store on record sends none, and instant-vin
//     answers for the tenant.
// Nothing here decides whether a store may look a VIN up; instant-vin does.

import { normalizeStoreId } from "@/lib/instantVin";
import type { DataOrigin } from "./contract";

export { normalizeStoreId };

export interface ScanStore {
  /** dealer_stores.id, lower case. */
  id: string;
  name: string;
}

export type StoreList = { status: "ok"; stores: ScanStore[] } | { status: "failed" } | { status: "unauthorized" };

/** The tenant's active stores, read with the person's own access. */
export interface StorePort {
  origin: DataOrigin;
  list(tenantId: string, opts: { signal: AbortSignal }): Promise<StoreList>;
}

export type StoreSource = "context" | "preference" | "picked";

export type StoreChoice =
  | { status: "loading" }
  | { status: "failed"; why: "failed" | "unauthorized" }
  /** No active store on record: requests carry no store_id. */
  | { status: "none" }
  | { status: "single"; store: ScanStore }
  | { status: "chosen"; store: ScanStore; stores: ScanStore[]; from: StoreSource }
  /** Several stores and none chosen yet: nothing is scanned until the person picks one. */
  | { status: "choose"; stores: ScanStore[] };

/** The store_id to send: a store id, null for a tenant with none, undefined while it is not known. */
export function storeIdOf(choice: StoreChoice | null): string | null | undefined {
  if (!choice) return undefined;
  if (choice.status === "single" || choice.status === "chosen") return choice.store.id;
  if (choice.status === "none") return null;
  return undefined;
}

export const storeReady = (choice: StoreChoice | null): boolean => storeIdOf(choice) !== undefined;

/** Distinct active stores with a usable id, in the order given. */
export function cleanStores(rows: ReadonlyArray<{ id: unknown; name: unknown }>): ScanStore[] {
  const seen = new Set<string>();
  const out: ScanStore[] = [];
  for (const r of rows) {
    const id = normalizeStoreId(r.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: typeof r.name === "string" && r.name.trim() ? r.name.trim() : "Unnamed store" });
  }
  return out;
}

/** The store for this scan screen, from the tenant's active stores and what is known about the person's choice. */
export function chooseStore(stores: ScanStore[], o: { picked?: string | null; context?: string | null; preferred?: string | null }): StoreChoice {
  if (stores.length === 0) return { status: "none" };
  if (stores.length === 1) return { status: "single", store: stores[0] };
  const find = (id: string | null | undefined) => {
    const n = normalizeStoreId(id);
    return n ? stores.find((s) => s.id === n) ?? null : null;
  };
  for (const [from, id] of [["picked", o.picked], ["context", o.context], ["preference", o.preferred]] as const) {
    const store = find(id);
    if (store) return { status: "chosen", store, stores, from };
  }
  return { status: "choose", stores };
}

export const STORE_PREFERENCE_PREFIX = "instant-vin.store.v1:";

type PrefStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface StorePreference {
  get(userId: string, tenantId: string): string | null;
  set(userId: string, tenantId: string, storeId: string): void;
}

/** The last store a person picked for a tenant: the store id only, per user and tenant. */
export function storePreference(storage: PrefStorage | null): StorePreference {
  const key = (u: string, t: string) => `${STORE_PREFERENCE_PREFIX}${u}:${t}`;
  return {
    get(u, t) {
      try {
        return normalizeStoreId(storage?.getItem(key(u, t)) ?? null);
      } catch {
        return null;
      }
    },
    set(u, t, id) {
      const n = normalizeStoreId(id);
      if (!n) return;
      try { storage?.setItem(key(u, t), n); } catch { /* a refused write leaves the choice for this page only */ }
    },
  };
}

/** This browser's localStorage, or no preference where it is refused. */
export function localStorePreference(): StorePreference {
  let storage: PrefStorage | null = null;
  try {
    storage = typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    storage = null;
  }
  return storePreference(storage);
}
