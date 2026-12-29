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
 * Where this tab stands with a paid lookup of a VIN, when, and for which
 * store; no provider data. It is kept per user, tenant and VIN across stores,
 * as the server's own duplicate check is, so a second paid lookup of the VIN
 * for another store of the dealer group is never sent without the person's
 * say-so. It is written when the lookup is sent, not when its answer arrives:
 * a lookup whose answer was lost may still have been bought.
 */
export const DECODED_KEY_PREFIX = "instant-vin.decoded.v2:";
const DECODED_MARK_MS = 24 * 3600 * 1000;
/** Expired copies are looked for at most this often, not on every read. */
export const SWEEP_EVERY_MS = 60_000;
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

/**
 * sent: a lookup went out and no answer has said how it ended, so it may have
 * been bought. decoded: its sticker reached this tab. lost: the allowance says
 * it was bought, or may have been, and no sticker reached this tab.
 */
export type DecodedState = "sent" | "decoded" | "lost";

export interface DecodedMark {
  at: number;
  /** The store the decode was for; null for a tenant with no store on record. */
  storeId: string | null;
  state: DecodedState;
  /** The request_id of a lookup still unanswered, so asking again is the same request and not a new purchase. */
  requestId: string | null;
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
  /** Sets where the tab stands with a paid lookup of the VIN (for any store of the tenant); null forgets it. */
  setMark?(key: ReuseKey, mark: DecodedMark | null): void;
  /** Where this tab stands with a paid lookup of the VIN, for any store of the tenant, or null. */
  decodedAt?(key: ReuseKey): DecodedMark | null;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const scopeOf = (k: ReuseKey): string => `${k.userId}:${k.tenantId}:${k.storeId ?? "-"}:${k.vin.toUpperCase()}`;
const keyOf = (k: ReuseKey): string => `${REUSE_KEY_PREFIX}${scopeOf(k)}`;
const markOf = (k: ReuseKey): string => `${DECODED_KEY_PREFIX}${k.userId}:${k.tenantId}:${k.vin.toUpperCase()}`;
const STORE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// "<at>|<store or ->" is a decode that arrived (also every mark written before lookups were marked when sent);
// "<at>|<store or ->|<state>|<request id>" names the state.
const readMark = (raw: string | null): DecodedMark | null => {
  if (raw === null) return null;
  const [at, store, state, requestId] = raw.split("|");
  const n = Number(at);
  if (!Number.isFinite(n)) return null;
  return {
    at: n, storeId: store && STORE_ID.test(store) ? store : null,
    state: state === "sent" || state === "lost" ? state : "decoded",
    requestId: state === "sent" && requestId && STORE_ID.test(requestId) ? requestId : null,
  };
};
const writeMark = (m: DecodedMark): string =>
  m.state === "decoded" ? `${m.at}|${m.storeId ?? "-"}` : `${m.at}|${m.storeId ?? "-"}|${m.state}|${m.state === "sent" ? m.requestId ?? "" : ""}`;
// A stored copy states its expiry first, so looking for expired copies reads a few characters of each and parses none.
const EXPIRY_HEAD = /^\{"expiresAt":(\d+)[,}]/;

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

  const expiryOf = (raw: string | null): number | null => {
    if (!raw) return null;
    const head = EXPIRY_HEAD.exec(raw.slice(0, 40));
    if (head) return Number(head[1]);
    // A copy written before the expiry led: read it whole, once, to decide.
    try {
      const r = JSON.parse(raw) as Partial<ReuseRecord> | null;
      return r && typeof r.expiresAt === "number" ? r.expiresAt : null;
    } catch {
      return null;
    }
  };

  // Housekeeping only: get() checks the expiry of the one copy it is asked for, so this never has to run for a read to be right.
  let sweptAt = Number.NEGATIVE_INFINITY;
  const sweep = () => {
    const t = now();
    if (t - sweptAt < SWEEP_EVERY_MS && t >= sweptAt) return;
    sweptAt = t;
    for (const [k, r] of memory) if (r.expiresAt <= t) memory.delete(k);
    if (!storage) return;
    try {
      const stale: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k || !k.startsWith(REUSE_KEY_PREFIX)) continue;
        const expiresAt = expiryOf(storage.getItem(k));
        if (expiresAt === null || expiresAt <= t) stale.push(k);
      }
      for (const k of stale) storage.removeItem(k);
    } catch { /* storage unavailable */ }
  };

  const serialize = ({ expiresAt, ...rest }: ReuseRecord): string => JSON.stringify({ expiresAt, ...rest });

  const write = (record: ReuseRecord) => {
    if (!storage || !record.token) return;
    const k = keyOf(record);
    const body = record.previewSvg && record.previewSvg.length > maxSvg ? { ...record, previewSvg: null } : record;
    try {
      storage.setItem(k, serialize(body));
    } catch {
      // Over quota: keep the token and the result, and let the session redraw.
      try { storage.setItem(k, serialize({ ...record, previewSvg: null })); } catch { /* memory copy stands */ }
    }
  };

  const marks = new Map<string, DecodedMark>();

  const setMark = (key: ReuseKey, mark: DecodedMark | null) => {
    const k = markOf(key);
    if (mark === null) {
      marks.delete(k);
      try { storage?.removeItem(k); } catch { /* memory is already clear */ }
      return;
    }
    marks.set(k, mark);
    try { storage?.setItem(k, writeMark(mark)); } catch { /* memory mark stands */ }
  };

  return {
    markDecoded(key, at) {
      setMark(key, { at, storeId: key.storeId, state: "decoded", requestId: null });
    },
    setMark,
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
      if (hit) {
        if (hit.expiresAt > now()) return hit;
        remove(k);
        return null;
      }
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

let pageStore: ReuseStore | null = null;
/**
 * One store for the whole page load. Every screen that can buy a decode
 * (/scan and /instant-sticker) keeps its copies here, so a VIN decoded on one
 * opens on the other with no second lookup, also when the server issued no
 * session and the copy lives in memory only.
 */
export const pageReuseStore = (): ReuseStore => (pageStore ??= sessionReuseStore());
