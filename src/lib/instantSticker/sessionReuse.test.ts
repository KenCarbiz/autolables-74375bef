import { describe, expect, it, vi } from "vitest";
import {
  createReuseStore, DECODED_KEY_PREFIX, DEFAULT_REUSE_TTL_S, pageReuseStore, REUSE_KEY_PREFIX, reuseExpiry, sessionLifetimeMs, SWEEP_EVERY_MS,
  type ReuseRecord,
} from "./sessionReuse";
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
const STORE = "00000000-0000-4000-8000-0000000005a1";
const key = { userId: "u1", tenantId: "t1", storeId: STORE, vin: "5N1DL1FS7TC000017" };
const SCOPE = `u1:t1:${STORE}:5N1DL1FS7TC000017`;
const record = (over: Partial<ReuseRecord> = {}): ReuseRecord => ({
  v: 2, ...key, token: "p.s", expiresAt: T0 + 600_000, storedAt: T0, dataRevision: null,
  result: { vin: key.vin, state: "complete" } as unknown as InstantVinResult, previewSvg: "<svg/>", pages: 1, ...over,
});

describe("reuseExpiry", () => {
  it("follows the session's own lifetime, never past an hour, and the default without one", () => {
    const issued = "2026-12-22T15:00:00Z";
    expect(reuseExpiry("p.s", "2026-12-22T15:30:00Z", T0, issued)).toBe(T0 + 1_800_000);
    expect(reuseExpiry("p.s", "2026-12-23T15:00:00Z", T0, issued)).toBe(T0 + 3_600_000);
    expect(reuseExpiry("p.s", null, T0, issued)).toBe(T0 + DEFAULT_REUSE_TTL_S * 1000);
    expect(reuseExpiry(null, "2026-12-22T15:59:00Z", T0, issued)).toBe(T0 + DEFAULT_REUSE_TTL_S * 1000);
  });
});

describe("reuseExpiry relative to the device (COR-09)", () => {
  it("adds the server's own lifetime to the send time, whatever the device clock says", () => {
    const issued = "2026-12-22T15:00:00.000Z";
    const expires = "2026-12-22T15:30:00.000Z";
    const fast = T0 + 31 * 60_000;
    expect(reuseExpiry("p.s", expires, fast, issued)).toBe(fast + 1_800_000);
    const slow = T0 - 45 * 60_000;
    expect(reuseExpiry("p.s", expires, slow, issued)).toBe(slow + 1_800_000);
    expect(reuseExpiry("p.s", "2026-12-22T17:00:00.000Z", T0, issued)).toBe(T0 + 3_600_000);
    expect(reuseExpiry("p.s", expires, T0, null)).toBe(T0 + DEFAULT_REUSE_TTL_S * 1000);
    expect(reuseExpiry("p.s", issued, T0, expires)).toBe(T0 + DEFAULT_REUSE_TTL_S * 1000);
    expect(sessionLifetimeMs(expires, issued)).toBe(1_800_000);
    expect(sessionLifetimeMs(null, issued)).toBeNull();
  });

  it("keeps a copy on a tablet whose clock runs 31 minutes fast", () => {
    const fast = T0 + 31 * 60_000;
    const storage = new MemoryStorage();
    const store = createReuseStore({ storage, now: () => fast });
    store.put(record({ expiresAt: reuseExpiry("p.s", "2026-12-22T15:30:00.000Z", fast, "2026-12-22T15:00:00.000Z"), storedAt: fast }));
    expect(storage.length).toBe(1);
    expect(store.get(key)?.token).toBe("p.s");
  });
});

describe("createReuseStore", () => {
  it("never hands one dealer group's, store's or person's copy to another on a shared device", () => {
    const storage = new MemoryStorage();
    const store = createReuseStore({ storage, now: () => T0 });
    store.put(record());
    expect(store.get({ ...key, tenantId: "t2" })).toBeNull();
    expect(createReuseStore({ storage, now: () => T0 }).get({ ...key, tenantId: "t2" })).toBeNull();
    expect(store.get({ ...key, userId: "u2" })).toBeNull();
    expect(store.get({ ...key, storeId: "00000000-0000-4000-8000-0000000005a2" })).toBeNull();
    expect(createReuseStore({ storage, now: () => T0 }).get({ ...key, storeId: null })).toBeNull();
    expect(store.get(key)?.token).toBe("p.s");
  });

  it("refuses a stored copy whose own store differs from its key", () => {
    const storage = new MemoryStorage();
    storage.setItem(`${REUSE_KEY_PREFIX}${SCOPE}`, JSON.stringify({ ...record(), storeId: "00000000-0000-4000-8000-0000000005a2" }));
    expect(createReuseStore({ storage, now: () => T0 }).get(key)).toBeNull();
    expect(storage.length).toBe(0);
  });

  it("keys a tenant with no store on record apart from every store", () => {
    const storage = new MemoryStorage();
    const store = createReuseStore({ storage, now: () => T0 });
    store.put(record({ storeId: null }));
    expect([...storage.map.keys()]).toEqual([`${REUSE_KEY_PREFIX}u1:t1:-:5N1DL1FS7TC000017`]);
    expect(createReuseStore({ storage, now: () => T0 }).get({ ...key, storeId: null })?.token).toBe("p.s");
    expect(store.get(key)).toBeNull();
  });

  it("writes a token-carrying copy to sessionStorage and reads it back in a new store", () => {
    const storage = new MemoryStorage();
    createReuseStore({ storage, now: () => T0 }).put(record());
    expect([...storage.map.keys()]).toEqual([`${REUSE_KEY_PREFIX}${SCOPE}`]);
    expect(REUSE_KEY_PREFIX).toBe("instant-vin.reuse.v2:");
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
    storage.setItem(`${REUSE_KEY_PREFIX}${SCOPE}`, "{not json");
    storage.setItem("someone-else", "keep");
    const store = createReuseStore({ storage, now: () => T0 });
    expect(store.get(key)).toBeNull();
    storage.setItem(`${REUSE_KEY_PREFIX}${SCOPE}`, JSON.stringify({ ...record(), tenantId: "t2" }));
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
    expect(JSON.parse(full.getItem(`${REUSE_KEY_PREFIX}${SCOPE}`)!).previewSvg).toBeNull();
  });

  it("forgets a refused token but keeps the drawing, and clears only its own keys", () => {
    const storage = new MemoryStorage();
    storage.setItem("other", "1");
    const store = createReuseStore({ storage, now: () => T0 });
    store.put(record());
    store.forgetToken(key);
    expect(store.get(key)).toMatchObject({ token: null, previewSvg: "<svg/>" });
    expect(storage.getItem(`${REUSE_KEY_PREFIX}${SCOPE}`)).toBeNull();
    store.put(record({ vin: "JN1BJ1CW0LW000029" }));
    store.clear();
    expect([...storage.map.keys()]).toEqual(["other"]);
  });

  it("remembers for the tab that a VIN was decoded, and for which store, apart from the copy, across the dealer group's stores, for a day", () => {
    let now = T0;
    const storage = new MemoryStorage();
    const store = createReuseStore({ storage, now: () => now });
    store.markDecoded!(key, T0);
    store.put(record());
    store.drop(key);
    expect(store.get(key)).toBeNull();
    expect(createReuseStore({ storage, now: () => now }).decodedAt!(key)).toEqual({ at: T0, storeId: STORE, state: "decoded", requestId: null });
    // Another store of the same dealer group sees the mark, with the store it was for.
    expect(createReuseStore({ storage, now: () => now }).decodedAt!({ ...key, storeId: "00000000-0000-4000-8000-0000000005a2" })).toEqual({ at: T0, storeId: STORE, state: "decoded", requestId: null });
    expect(store.decodedAt!({ ...key, tenantId: "t2" })).toBeNull();
    expect(store.decodedAt!({ ...key, userId: "u2" })).toBeNull();
    expect(storage.getItem(`${DECODED_KEY_PREFIX}u1:t1:5N1DL1FS7TC000017`)).toBe(`${T0}|${STORE}`);
    now = T0 + 24 * 3600 * 1000;
    expect(store.decodedAt!(key)).toBeNull();
    expect(storage.length).toBe(0);
  });

  it("reads a mark for a tenant with no store, and one written before stores", () => {
    const storage = new MemoryStorage();
    createReuseStore({ storage, now: () => T0 }).markDecoded!({ ...key, storeId: null }, T0);
    expect(storage.getItem(`${DECODED_KEY_PREFIX}u1:t1:5N1DL1FS7TC000017`)).toBe(`${T0}|-`);
    expect(createReuseStore({ storage, now: () => T0 }).decodedAt!(key)).toEqual({ at: T0, storeId: null, state: "decoded", requestId: null });
    storage.setItem(`${DECODED_KEY_PREFIX}u1:t1:5N1DL1FS7TC000017`, String(T0));
    expect(createReuseStore({ storage, now: () => T0 }).decodedAt!(key)).toEqual({ at: T0, storeId: null, state: "decoded", requestId: null });
    storage.setItem(`${DECODED_KEY_PREFIX}u1:t1:5N1DL1FS7TC000017`, "garbage");
    expect(createReuseStore({ storage, now: () => T0 }).decodedAt!(key)).toBeNull();
  });

  it("works with no storage at all", () => {
    const store = createReuseStore({ storage: null, now: () => T0 });
    store.put(record());
    expect(store.get(key)?.token).toBe("p.s");
    store.drop(key);
    expect(store.get(key)).toBeNull();
  });
});

describe("the tab's mark for a lookup that was sent (COR2-01)", () => {
  const MARK = `${DECODED_KEY_PREFIX}u1:t1:5N1DL1FS7TC000017`;
  const REQUEST = "5b6f0c1e-2f6a-4a51-9c3e-0d1f2a3b4c5d";

  it("keeps a sent lookup with its request id across a reload, and forgets it on request", () => {
    const storage = new MemoryStorage();
    const store = createReuseStore({ storage, now: () => T0 });
    store.setMark!(key, { at: T0, storeId: STORE, state: "sent", requestId: REQUEST });
    expect(storage.getItem(MARK)).toBe(`${T0}|${STORE}|sent|${REQUEST}`);
    expect(createReuseStore({ storage, now: () => T0 }).decodedAt!(key)).toEqual({ at: T0, storeId: STORE, state: "sent", requestId: REQUEST });
    store.setMark!(key, { at: T0, storeId: STORE, state: "lost", requestId: null });
    expect(storage.getItem(MARK)).toBe(`${T0}|${STORE}|lost|`);
    expect(createReuseStore({ storage, now: () => T0 }).decodedAt!(key)).toEqual({ at: T0, storeId: STORE, state: "lost", requestId: null });
    store.setMark!(key, null);
    expect(storage.getItem(MARK)).toBeNull();
    expect(store.decodedAt!(key)).toBeNull();
    expect(createReuseStore({ storage, now: () => T0 }).decodedAt!(key)).toBeNull();
  });

  it("reads a damaged request id as none, and holds no provider data in the mark", () => {
    const storage = new MemoryStorage();
    storage.setItem(MARK, `${T0}|${STORE}|sent|<script>`);
    expect(createReuseStore({ storage, now: () => T0 }).decodedAt!(key)).toEqual({ at: T0, storeId: STORE, state: "sent", requestId: null });
    storage.setItem(MARK, `${T0}|${STORE}|unknown|x`);
    expect(createReuseStore({ storage, now: () => T0 }).decodedAt!(key)?.state).toBe("decoded");
  });

  it("lets a sent mark lapse after a day, like any other", () => {
    let now = T0;
    const store = createReuseStore({ storage: new MemoryStorage(), now: () => now });
    store.setMark!(key, { at: T0, storeId: STORE, state: "sent", requestId: REQUEST });
    now = T0 + 24 * 3600 * 1000;
    expect(store.decodedAt!(key)).toBeNull();
  });
});

describe("looking for expired copies (COR-16)", () => {
  const VINS = ["5N1DL1FS7TC000017", "JN1BJ1CW0LW000029", "1HGCM82633A004352", "5N1DL1FS0TC000025"];
  const big = `<svg>${"x".repeat(20_000)}</svg>`;

  it("reads every stored copy at most once a minute, and parses none of them to do it", () => {
    let now = T0;
    const storage = new MemoryStorage();
    const writer = createReuseStore({ storage, now: () => now });
    for (const vin of VINS) writer.put(record({ vin, previewSvg: big }));
    // A fresh store, as after a reload: nothing in memory, everything in the tab's storage.
    const store = createReuseStore({ storage, now: () => now });
    const reads = vi.spyOn(storage, "getItem");
    const parses = vi.spyOn(JSON, "parse");
    expect(store.get(key)?.previewSvg).toBe(big);
    // One look at each stored copy's expiry, then the one copy asked for: only that one is parsed.
    expect(reads).toHaveBeenCalledTimes(VINS.length + 1);
    expect(parses).toHaveBeenCalledTimes(1);
    reads.mockClear();
    parses.mockClear();
    for (let i = 0; i < 10; i++) {
      now += 1000;
      expect(store.get(key)).not.toBeNull();
      expect(store.get({ ...key, vin: VINS[1] })).not.toBeNull();
    }
    // The first read of the second copy parses it into memory; after that nothing is read or parsed at all.
    expect(reads).toHaveBeenCalledTimes(1);
    expect(parses).toHaveBeenCalledTimes(1);
    now += SWEEP_EVERY_MS;
    reads.mockClear();
    parses.mockClear();
    store.get(key);
    expect(reads).toHaveBeenCalledTimes(VINS.length);
    expect(parses).not.toHaveBeenCalled();
    parses.mockRestore();
  });

  it("still never hands out an expired copy between sweeps, and clears the others at the next one", () => {
    let now = T0;
    const storage = new MemoryStorage();
    const store = createReuseStore({ storage, now: () => now });
    store.put(record({ expiresAt: T0 + 10_000 }));
    store.put(record({ vin: VINS[1], expiresAt: T0 + 10_000 }));
    store.put(record({ vin: VINS[2], expiresAt: T0 + 600_000 }));
    expect(store.get(key)).not.toBeNull();
    now = T0 + 10_000;
    // Inside the minute: the copy asked for is checked on its own and dropped; the other expired one waits for the sweep.
    expect(store.get(key)).toBeNull();
    expect(storage.getItem(`${REUSE_KEY_PREFIX}${SCOPE}`)).toBeNull();
    expect(storage.length).toBe(2);
    now = T0 + SWEEP_EVERY_MS;
    expect(store.get({ ...key, vin: VINS[2] })).not.toBeNull();
    expect([...storage.map.keys()]).toEqual([`${REUSE_KEY_PREFIX}u1:t1:${STORE}:${VINS[2]}`]);
  });

  it("states the expiry first in a stored copy, and still sweeps one written the old way", () => {
    const storage = new MemoryStorage();
    createReuseStore({ storage, now: () => T0 }).put(record());
    expect(storage.getItem(`${REUSE_KEY_PREFIX}${SCOPE}`)!.startsWith(`{"expiresAt":${T0 + 600_000},`)).toBe(true);
    const old = `${REUSE_KEY_PREFIX}u1:t1:${STORE}:${VINS[1]}`;
    storage.setItem(old, JSON.stringify(record({ vin: VINS[1], expiresAt: T0 - 1 })));
    const kept = `${REUSE_KEY_PREFIX}u1:t1:${STORE}:${VINS[2]}`;
    storage.setItem(kept, JSON.stringify(record({ vin: VINS[2] })));
    const store = createReuseStore({ storage, now: () => T0 });
    expect(store.get(key)?.token).toBe("p.s");
    expect(storage.getItem(old)).toBeNull();
    expect(store.get({ ...key, vin: VINS[2] })?.token).toBe("p.s");
  });
});

describe("pageReuseStore", () => {
  it("is one store for the page, so a copy without a session is seen by every screen", () => {
    const a = pageReuseStore();
    expect(pageReuseStore()).toBe(a);
    const now = Date.now();
    a.put(record({ token: null, expiresAt: now + 60_000, storedAt: now }));
    expect(pageReuseStore().get(key)?.previewSvg).toBe("<svg/>");
    a.clear();
  });
});
