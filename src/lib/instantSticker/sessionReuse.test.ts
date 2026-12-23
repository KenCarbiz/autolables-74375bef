import { describe, expect, it } from "vitest";
import { createReuseStore, DEFAULT_REUSE_TTL_S, REUSE_KEY_PREFIX, reuseExpiry, type ReuseRecord } from "./sessionReuse";
import type { InstantVinResult } from "@/lib/instantVin";

class MemoryStorage implements Storage {
  map = new Map<string, string>();
  quota = Infinity;
  get length() { return this.map.size; }
  clear() { this.map.clear(); }
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  removeItem(k: string) { this.map.delete(k); }
  setItem(k: string, v: string) {
    if (v.length > this.quota) throw new DOMException("full", "QuotaExceededError");
    this.map.set(k, String(v));
  }
}

const T0 = Date.parse("2026-12-22T15:00:00Z");
const key = { userId: "u1", tenantId: "t1", vin: "5N1DL1FS7TC000017" };
const record = (over: Partial<ReuseRecord> = {}): ReuseRecord => ({
  v: 1, ...key, token: "p.s", expiresAt: T0 + 600_000, storedAt: T0, dataRevision: null,
  result: { vin: key.vin, state: "complete" } as unknown as InstantVinResult, previewSvg: "<svg/>", pages: 1, ...over,
});

describe("reuseExpiry", () => {
  it("follows the token's own expiry, never past an hour, and the default without one", () => {
    expect(reuseExpiry("p.s", "2026-12-22T15:30:00Z", T0)).toBe(Date.parse("2026-12-22T15:30:00Z"));
    expect(reuseExpiry("p.s", "2026-12-23T15:00:00Z", T0)).toBe(T0 + 3_600_000);
    expect(reuseExpiry("p.s", null, T0)).toBe(T0 + DEFAULT_REUSE_TTL_S * 1000);
    expect(reuseExpiry(null, "2026-12-22T15:59:00Z", T0)).toBe(T0 + DEFAULT_REUSE_TTL_S * 1000);
  });
});

describe("createReuseStore", () => {
  it("writes a token-carrying copy to sessionStorage and reads it back in a new store", () => {
    const storage = new MemoryStorage();
    createReuseStore({ storage, now: () => T0 }).put(record());
    expect([...storage.map.keys()]).toEqual([`${REUSE_KEY_PREFIX}u1:t1:5N1DL1FS7TC000017`]);
    expect(createReuseStore({ storage, now: () => T0 }).get(key)?.token).toBe("p.s");
  });

  it("keeps a copy without a token in memory only", () => {
    const storage = new MemoryStorage();
    const store = createReuseStore({ storage, now: () => T0 });
    store.put(record({ token: null }));
    expect(storage.length).toBe(0);
    expect(store.get(key)?.previewSvg).toBe("<svg/>");
  });

  it("drops a copy at its expiry, in memory and in storage", () => {
    let now = T0;
    const storage = new MemoryStorage();
    const store = createReuseStore({ storage, now: () => now });
    store.put(record());
    now = T0 + 600_000;
    expect(store.get(key)).toBeNull();
    expect(storage.length).toBe(0);
  });

  it("ignores and removes a damaged or foreign entry", () => {
    const storage = new MemoryStorage();
    storage.setItem(`${REUSE_KEY_PREFIX}u1:t1:5N1DL1FS7TC000017`, "{not json");
    storage.setItem("someone-else", "keep");
    const store = createReuseStore({ storage, now: () => T0 });
    expect(store.get(key)).toBeNull();
    storage.setItem(`${REUSE_KEY_PREFIX}u1:t1:5N1DL1FS7TC000017`, JSON.stringify({ ...record(), tenantId: "t2" }));
    expect(store.get(key)).toBeNull();
    expect(storage.getItem("someone-else")).toBe("keep");
  });

  it("stores a large drawing in memory only, and survives a full storage", () => {
    const storage = new MemoryStorage();
    const big = `<svg>${"x".repeat(200)}</svg>`;
    createReuseStore({ storage, now: () => T0, maxSvgChars: 100 }).put(record({ previewSvg: big }));
    expect(createReuseStore({ storage, now: () => T0 }).get(key)?.previewSvg).toBeNull();
    const full = new MemoryStorage();
    full.quota = 400;
    const store = createReuseStore({ storage: full, now: () => T0 });
    store.put(record({ previewSvg: `<svg>${"y".repeat(1000)}</svg>` }));
    expect(store.get(key)?.previewSvg).toContain("yyy");
    expect(JSON.parse(full.getItem(`${REUSE_KEY_PREFIX}u1:t1:5N1DL1FS7TC000017`)!).previewSvg).toBeNull();
  });

  it("forgets a refused token but keeps the drawing, and clears only its own keys", () => {
    const storage = new MemoryStorage();
    storage.setItem("other", "1");
    const store = createReuseStore({ storage, now: () => T0 });
    store.put(record());
    store.forgetToken(key);
    expect(store.get(key)).toMatchObject({ token: null, previewSvg: "<svg/>" });
    expect(storage.getItem(`${REUSE_KEY_PREFIX}u1:t1:5N1DL1FS7TC000017`)).toBeNull();
    store.put(record({ vin: "JN1BJ1CW0LW000029" }));
    store.clear();
    expect([...storage.map.keys()]).toEqual(["other"]);
  });

  it("works with no storage at all", () => {
    const store = createReuseStore({ storage: null, now: () => T0 });
    store.put(record());
    expect(store.get(key)?.token).toBe("p.s");
    store.drop(key);
    expect(store.get(key)).toBeNull();
  });
});
