import { describe, expect, it } from "vitest";
import {
  chooseStore, cleanStores, normalizeStoreId, STORE_PREFERENCE_PREFIX, storeIdOf, storePreference, storeReady, type ScanStore,
} from "./store";

const A: ScanStore = { id: "00000000-0000-4000-8000-0000000005a1", name: "Sample INFINITI store" };
const B: ScanStore = { id: "00000000-0000-4000-8000-0000000005a2", name: "Sample Nissan store" };
const C: ScanStore = { id: "00000000-0000-4000-8000-0000000005a3", name: "Sample Honda store" };

class MemoryStorage {
  map = new Map<string, string>();
  refuse = false;
  getItem(k: string) { if (this.refuse) throw new DOMException("denied", "SecurityError"); return this.map.get(k) ?? null; }
  setItem(k: string, v: string) { if (this.refuse) throw new DOMException("denied", "SecurityError"); this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
}

describe("normalizeStoreId", () => {
  it("accepts only a strict 8-4-4-4-12 uuid and lower-cases it", () => {
    expect(normalizeStoreId(" 45CDC1E0-7E88-4B44-9D07-27369D74AB21 ")).toBe("45cdc1e0-7e88-4b44-9d07-27369d74ab21");
    for (const bad of ["", "store-1", "45cdc1e0-7e88-4b44-9d07-27369d74ab2", "{45cdc1e0-7e88-4b44-9d07-27369d74ab21}", 7, null, undefined]) {
      expect(normalizeStoreId(bad)).toBeNull();
    }
  });
});

describe("cleanStores", () => {
  it("keeps distinct stores with a usable id and names an unnamed one plainly", () => {
    expect(cleanStores([{ id: A.id.toUpperCase(), name: " Sample INFINITI store " }, { id: A.id, name: "again" }, { id: "slug", name: "x" }, { id: B.id, name: "" }]))
      .toEqual([A, { id: B.id, name: "Unnamed store" }]);
  });
});

describe("chooseStore", () => {
  it("names no store for a tenant with none on record, and the only one for a single-store tenant", () => {
    expect(chooseStore([], {})).toEqual({ status: "none" });
    expect(chooseStore([A], { context: B.id, preferred: C.id })).toEqual({ status: "single", store: A });
  });

  it("asks before the first scan when several stores fit and nothing is known", () => {
    expect(chooseStore([A, B, C], {})).toEqual({ status: "choose", stores: [A, B, C] });
  });

  it("takes this screen's pick, then the app's current store, then the person's last pick, each only when it is one of the stores", () => {
    const stores = [A, B, C];
    expect(chooseStore(stores, { picked: C.id, context: A.id, preferred: B.id })).toMatchObject({ status: "chosen", store: C, from: "picked" });
    expect(chooseStore(stores, { context: A.id.toUpperCase(), preferred: B.id })).toMatchObject({ status: "chosen", store: A, from: "context" });
    expect(chooseStore(stores, { context: "tenant-default-store", preferred: B.id })).toMatchObject({ status: "chosen", store: B, from: "preference" });
    expect(chooseStore(stores, { context: "00000000-0000-4000-8000-00000000ffff", preferred: "00000000-0000-4000-8000-00000000eeee" })).toEqual({ status: "choose", stores });
  });

  it("says which store_id to send", () => {
    expect(storeIdOf(chooseStore([A], {}))).toBe(A.id);
    expect(storeIdOf(chooseStore([A, B], { picked: B.id }))).toBe(B.id);
    expect(storeIdOf(chooseStore([], {}))).toBeNull();
    expect(storeIdOf(chooseStore([A, B], {}))).toBeUndefined();
    expect(storeIdOf({ status: "loading" })).toBeUndefined();
    expect(storeIdOf({ status: "failed", why: "failed" })).toBeUndefined();
    expect(storeIdOf(null)).toBeUndefined();
    expect([storeReady(chooseStore([], {})), storeReady(chooseStore([A, B], {}))]).toEqual([true, false]);
  });
});

describe("storePreference", () => {
  it("keeps the store id and nothing else, per user and tenant", () => {
    const storage = new MemoryStorage();
    const pref = storePreference(storage);
    pref.set("u1", "t1", B.id.toUpperCase());
    expect([...storage.map.entries()]).toEqual([[`${STORE_PREFERENCE_PREFIX}u1:t1`, B.id]]);
    expect(pref.get("u1", "t1")).toBe(B.id);
    expect(pref.get("u2", "t1")).toBeNull();
    expect(pref.get("u1", "t2")).toBeNull();
  });

  it("ignores anything that is not a store id, and a storage that refuses", () => {
    const storage = new MemoryStorage();
    const pref = storePreference(storage);
    pref.set("u1", "t1", "not-a-store");
    expect(storage.map.size).toBe(0);
    storage.map.set(`${STORE_PREFERENCE_PREFIX}u1:t1`, "{\"id\":1}");
    expect(pref.get("u1", "t1")).toBeNull();
    storage.refuse = true;
    expect(() => pref.set("u1", "t1", A.id)).not.toThrow();
    expect(pref.get("u1", "t1")).toBeNull();
    expect(storePreference(null).get("u1", "t1")).toBeNull();
  });
});
