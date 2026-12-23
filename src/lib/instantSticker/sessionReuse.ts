import type { InstantVinDataRevision, InstantVinEnrichment, InstantVinResult, InstantVinSessionReuse } from "@/lib/instantVin";

// What one browser tab keeps about a VIN it already looked up, so a rescan
// shows the sticker without buying the decode again.
//
// Only sessionStorage is used, never localStorage: the copy dies with the
// tab. An answer that came with a decode session is kept there until the
// session's own expiry; an answer without one is kept in memory only, for the
// default token lifetime. The key carries the user and the tenant, so a
// person never sees a copy made under another account or rooftop.
//
// Expiry is measured on this device's own clock: the server's lifetime
// (session_expires_at minus the decode time it stamped on the result) is
// added to the moment this device sent the request. A device clock that is
// minutes off therefore neither keeps a session too long nor drops it at once.

export const REUSE_KEY_PREFIX = "instant-vin.reuse.v1:";
/** That this tab has had a decode for a VIN, and when; no provider data. */
export const DECODED_KEY_PREFIX = "instant-vin.decoded.v1:";
const DECODED_MARK_MS = 24 * 3600 * 1000;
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
  /** Whether EPA and NHTSA were still outstanding when the drawing was made. */
  enrichment?: InstantVinEnrichment | null;
  sessionReuse?: InstantVinSessionReuse | null;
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
  /** Epoch ms of this tab's last decode of the VIN, or null. */
  decodedAt?(key: ReuseKey): number | null;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const keyOf = (k: ReuseKey): string => `${REUSE_KEY_PREFIX}${k.userId}:${k.tenantId}:${k.vin.toUpperCase()}`;
const markOf = (k: ReuseKey): string => `${DECODED_KEY_PREFIX}${k.userId}:${k.tenantId}:${k.vin.toUpperCase()}`;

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
 * lifetime without a token or a readable lifetime. Without issuedAtIso the
 * stated expiry is read as an absolute time, as the first release did.
 */
export function reuseExpiry(token: string | null, expiresAtIso: string | null, receivedAt: number, issuedAtIso?: string | null): number {
  const ceiling = receivedAt + MAX_REUSE_TTL_S * 1000;
  const fallback = receivedAt + DEFAULT_REUSE_TTL_S * 1000;
  if (!token) return fallback;
  if (issuedAtIso !== undefined) {
    const ttl = sessionLifetimeMs(expiresAtIso, issuedAtIso);
    return ttl === null ? fallback : Math.min(receivedAt + ttl, ceiling);
  }
  const stated = expiresAtIso ? Date.parse(expiresAtIso) : NaN;
  return Number.isFinite(stated) ? Math.min(stated, ceiling) : fallback;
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

  const marks = new Map<string, number>();

  return {
    markDecoded(key, at) {
      const k = markOf(key);
      marks.set(k, at);
      try { storage?.setItem(k, String(at)); } catch { /* memory mark stands */ }
    },
    decodedAt(key) {
      const k = markOf(key);
      let at = marks.get(k) ?? null;
      if (at === null && storage) {
        try {
          const raw = storage.getItem(k);
          const n = raw === null ? NaN : Number(raw);
          at = Number.isFinite(n) ? n : null;
        } catch { at = null; }
      }
      if (at !== null && at + DECODED_MARK_MS <= now()) {
        marks.delete(k);
        try { storage?.removeItem(k); } catch { /* ignore */ }
        return null;
      }
      return at;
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
