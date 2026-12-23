import type { InstantVinDataRevision, InstantVinResult } from "@/lib/instantVin";

// What one browser tab keeps about a VIN it already looked up, so a rescan
// shows the sticker without buying the decode again.
//
// Only sessionStorage is used, never localStorage: the copy dies with the
// tab. An answer that came with a decode session is kept there until the
// session's own expiry; an answer without one is kept in memory only, for the
// default token lifetime. The key carries the user and the tenant, so a
// person never sees a copy made under another account or rooftop.

export const REUSE_KEY_PREFIX = "instant-vin.reuse.v1:";
export const DEFAULT_REUSE_TTL_S = 1800;
const MAX_REUSE_TTL_S = 3600;
/** Previews larger than this stay in memory only; a reload then presents the session for the drawing again. */
export const MAX_STORED_SVG_CHARS = 1_500_000;

export interface ReuseKey { userId: string; tenantId: string; vin: string }

export interface ReuseRecord extends ReuseKey {
  v: 1;
  token: string | null;
  /** Epoch milliseconds. */
  expiresAt: number;
  storedAt: number;
  dataRevision: InstantVinDataRevision | null;
  result: InstantVinResult;
  previewSvg: string | null;
  pages: number | null;
}

export interface ReuseStore {
  get(key: ReuseKey): ReuseRecord | null;
  put(record: ReuseRecord): void;
  /** Keeps the drawing but forgets the token, after the server refused it. */
  forgetToken(key: ReuseKey): void;
  drop(key: ReuseKey): void;
  clear(): void;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const keyOf = (k: ReuseKey): string => `${REUSE_KEY_PREFIX}${k.userId}:${k.tenantId}:${k.vin.toUpperCase()}`;

/** When a copy must be dropped: the token's own expiry, never more than an hour out; the default lifetime without one. */
export function reuseExpiry(token: string | null, expiresAtIso: string | null, now: number): number {
  const ceiling = now + MAX_REUSE_TTL_S * 1000;
  if (!token) return now + DEFAULT_REUSE_TTL_S * 1000;
  const stated = expiresAtIso ? Date.parse(expiresAtIso) : NaN;
  return Number.isFinite(stated) ? Math.min(stated, ceiling) : now + DEFAULT_REUSE_TTL_S * 1000;
}

const valid = (r: unknown, key: ReuseKey): r is ReuseRecord => {
  if (typeof r !== "object" || r === null) return false;
  const x = r as Partial<ReuseRecord>;
  return x.v === 1 && x.userId === key.userId && x.tenantId === key.tenantId && x.vin === key.vin.toUpperCase()
    && typeof x.expiresAt === "number" && typeof x.result === "object" && x.result !== null;
};

export function createReuseStore(options: { storage: StorageLike | null; now?: () => number; maxSvgChars?: number }): ReuseStore {
  const memory = new Map<string, ReuseRecord>();
  const now = options.now ?? (() => Date.now());
  const maxSvg = options.maxSvgChars ?? MAX_STORED_SVG_CHARS;
  const storage = options.storage;

  const remove = (k: string) => {
    memory.delete(k);
    try { storage?.removeItem(k); } catch { /* storage refused; memory is already clear */ }
  };

  const sweep = () => {
    const t = now();
    for (const [k, r] of memory) if (r.expiresAt <= t) memory.delete(k);
    if (!storage) return;
    try {
      const stale: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k || !k.startsWith(REUSE_KEY_PREFIX)) continue;
        try {
          const r = JSON.parse(storage.getItem(k) ?? "null") as Partial<ReuseRecord> | null;
          if (!r || typeof r.expiresAt !== "number" || r.expiresAt <= t) stale.push(k);
        } catch {
          stale.push(k);
        }
      }
      for (const k of stale) storage.removeItem(k);
    } catch { /* storage unavailable */ }
  };

  const write = (record: ReuseRecord) => {
    if (!storage || !record.token) return;
    const k = keyOf(record);
    const body = record.previewSvg && record.previewSvg.length > maxSvg ? { ...record, previewSvg: null } : record;
    try {
      storage.setItem(k, JSON.stringify(body));
    } catch {
      // Over quota: keep the token and the result, and let the session redraw.
      try { storage.setItem(k, JSON.stringify({ ...record, previewSvg: null })); } catch { /* memory copy stands */ }
    }
  };

  return {
    get(key) {
      sweep();
      const k = keyOf(key);
      const hit = memory.get(k);
      if (hit) return hit;
      if (!storage) return null;
      try {
        const raw = storage.getItem(k);
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        if (!valid(parsed, key) || parsed.expiresAt <= now()) { remove(k); return null; }
        memory.set(k, parsed);
        return parsed;
      } catch {
        remove(k);
        return null;
      }
    },
    put(record) {
      const r = { ...record, vin: record.vin.toUpperCase() };
      if (r.expiresAt <= now()) return;
      memory.set(keyOf(r), r);
      write(r);
    },
    forgetToken(key) {
      const k = keyOf(key);
      const r = memory.get(k);
      try { storage?.removeItem(k); } catch { /* ignore */ }
      if (r) memory.set(k, { ...r, token: null });
    },
    drop(key) {
      remove(keyOf(key));
    },
    clear() {
      for (const k of [...memory.keys()]) remove(k);
      if (!storage) return;
      try {
        const mine: string[] = [];
        for (let i = 0; i < storage.length; i++) {
          const k = storage.key(i);
          if (k && k.startsWith(REUSE_KEY_PREFIX)) mine.push(k);
        }
        for (const k of mine) storage.removeItem(k);
      } catch { /* ignore */ }
    },
  };
}

/** The tab's sessionStorage, or memory alone where the browser refuses it. */
export function sessionReuseStore(maxSvgChars?: number): ReuseStore {
  let storage: StorageLike | null = null;
  try {
    storage = typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    storage = null;
  }
  return createReuseStore({ storage, maxSvgChars });
}
