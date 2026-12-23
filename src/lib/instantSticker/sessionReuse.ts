import type { InstantVinDataRevision, InstantVinEnrichment, InstantVinResult, InstantVinSessionReuse } from "@/lib/instantVin";

// What one browser tab keeps about a VIN it already looked up, so a rescan
// shows the sticker without buying the decode again.
//
// Only sessionStorage is used, never localStorage: the copy dies with the
// tab. An answer that came with a decode session is kept there until the
// session's own expiry; an answer without one is kept in memory only, for the
// default token lifetime. The key carries the user, the tenant and the store,
// so a person never sees a copy made under another account, dealer group or
// store (a decode session is sealed for the store it was bought for).
//
// Expiry is measured on this device's own clock: the server's lifetime
// (session_expires_at minus the decode time it stamped on the result) is
// added to the moment this device sent the request. A device clock that is
// minutes off therefore neither keeps a session too long nor drops it at once.

export const REUSE_KEY_PREFIX = "instant-vin.reuse.v2:";
/**
 * That this tab has had a decode for a VIN, when, and for which store; no
 * provider data. It is kept per user, tenant and VIN across stores, as the
 * server's own duplicate check is, so a second paid lookup of the VIN for
 * another store of the dealer group is never sent without the person's say-so.
 */
export const DECODED_KEY_PREFIX = "instant-vin.decoded.v2:";
const DECODED_MARK_MS = 24 * 3600 * 1000;
export const DEFAULT_REUSE_TTL_S = 1800;
const MAX_REUSE_TTL_S = 3600;
/** Previews larger than this stay in memory only; a reload then presents the session for the drawing again. */
export const MAX_STORED_SVG_CHARS = 1_500_000;

/** storeId null: the tenant has no store on record, and requests name none. */
export interface ReuseKey { userId: string; tenantId: string; storeId: string | null; vin: string }

export interface ReuseRecord extends ReuseKey {
  v: 2;
  token: string | null;
  /** Epoch milliseconds. */
  expiresAt: number;
  storedAt: number;
  dataRevision: InstantVinDataRevision | null;
  result: InstantVinResult;
  previewSvg: string | null;
  pages: number | null;
  /** Whether EPA and NHTSA were still outstanding when the drawing was made. */
  enrichment?: InstantVinEnrichment | null;
  sessionReuse?: InstantVinSessionReuse | null;
}

export interface DecodedMark {
  at: number;
  /** The store the decode was for; null for a tenant with no store on record. */
  storeId: string | null;
}

export interface ReuseStore {
  get(key: ReuseKey): ReuseRecord | null;
  put(record: ReuseRecord): void;
  /** Keeps the drawing but forgets the token, after the server refused it. */
  forgetToken(key: ReuseKey): void;
  drop(key: ReuseKey): void;
  clear(): void;
  /** Remembers, for this tab, that a decode of the VIN was bought, so a later lookup is never sent without the person's say-so. */
  markDecoded?(key: ReuseKey, at: number): void;
  /** This tab's last decode of the VIN for any store of the tenant, or null. */
  decodedAt?(key: ReuseKey): DecodedMark | null;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const scopeOf = (k: ReuseKey): string => `${k.userId}:${k.tenantId}:${k.storeId ?? "-"}:${k.vin.toUpperCase()}`;
const keyOf = (k: ReuseKey): string => `${REUSE_KEY_PREFIX}${scopeOf(k)}`;
const markOf = (k: ReuseKey): string => `${DECODED_KEY_PREFIX}${k.userId}:${k.tenantId}:${k.vin.toUpperCase()}`;
const STORE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const readMark = (raw: string | null): DecodedMark | null => {
  if (raw === null) return null;
  const [at, store] = raw.split("|");
  const n = Number(at);
  if (!Number.isFinite(n)) return null;
  return { at: n, storeId: store && STORE_ID.test(store) ? store : null };
};

/**
 * The session's lifetime as the server stated it: its expiry minus the decode
 * time on the result (both from the server's clock). Null when either is
 * missing or the two do not make a positive interval.
 */
export function sessionLifetimeMs(expiresAtIso: string | null, issuedAtIso: string | null): number | null {
  const exp = expiresAtIso ? Date.parse(expiresAtIso) : NaN;
  const iat = issuedAtIso ? Date.parse(issuedAtIso) : NaN;
  const ttl = exp - iat;
  return Number.isFinite(ttl) && ttl > 0 ? ttl : null;
}

/**
 * When a copy must be dropped, on this device's clock: the server's lifetime
 * from `receivedAt` (pass the time the request was sent, so the copy never
 * outlives the server's session), never more than an hour; the default
 * lifetime without a token or a readable lifetime.
 */
export function reuseExpiry(token: string | null, expiresAtIso: string | null, receivedAt: number, issuedAtIso: string | null): number {
  const ceiling = receivedAt + MAX_REUSE_TTL_S * 1000;
  const fallback = receivedAt + DEFAULT_REUSE_TTL_S * 1000;
  if (!token) return fallback;
  const ttl = sessionLifetimeMs(expiresAtIso, issuedAtIso);
  return ttl === null ? fallback : Math.min(receivedAt + ttl, ceiling);
}

const valid = (r: unknown, key: ReuseKey): r is ReuseRecord => {
  if (typeof r !== "object" || r === null) return false;
  const x = r as Partial<ReuseRecord>;
  return x.v === 2 && x.userId === key.userId && x.tenantId === key.tenantId && (x.storeId ?? null) === key.storeId && x.vin === key.vin.toUpperCase()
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

  const marks = new Map<string, DecodedMark>();

  return {
    markDecoded(key, at) {
      const k = markOf(key);
      const mark = { at, storeId: key.storeId };
      marks.set(k, mark);
      try { storage?.setItem(k, `${at}|${key.storeId ?? "-"}`); } catch { /* memory mark stands */ }
    },
    decodedAt(key) {
      const k = markOf(key);
      let mark = marks.get(k) ?? null;
      if (mark === null && storage) {
        try { mark = readMark(storage.getItem(k)); } catch { mark = null; }
      }
      if (mark !== null && mark.at + DECODED_MARK_MS <= now()) {
        marks.delete(k);
        try { storage?.removeItem(k); } catch { /* ignore */ }
        return null;
      }
      return mark;
    },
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
      marks.clear();
      if (!storage) return;
      try {
        const mine: string[] = [];
        for (let i = 0; i < storage.length; i++) {
          const k = storage.key(i);
          if (k && (k.startsWith(REUSE_KEY_PREFIX) || k.startsWith(DECODED_KEY_PREFIX))) mine.push(k);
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
