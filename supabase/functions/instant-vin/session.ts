// A decode session: the one purchased NeoVIN answer, sealed (AES-256-GCM) and
// handed to the caller, so preview, enrichment, PDF, print and share all draw
// from the same paid decode without the server storing it anywhere. The
// tenant id is the additional authenticated data, so a session opens only for
// the tenant that bought it; the VIN and expiry are inside the sealed body and
// checked on open, and so is the store (dealer_stores row) it was bought for.
// Web Crypto only, so Deno and the vitest suite run the same
// code. Persistent caching is NOT this: nothing outlives the session TTL and
// nothing is written server-side.
import type { EpaInput, NhtsaInput } from "./contract.ts";

export const SESSION_VERSION = 1;
// The largest real session measured is about 22 KB (authentic INFINITI decodes, enrichment
// included); the request body itself is capped at 256 KiB (service.ts). A sealed session
// longer than this is never issued, and one presented longer than this is refused unread.
export const SESSION_MAX_CHARS = 196_608;

export interface DecodeSession {
  v: typeof SESSION_VERSION;
  tenant_id: string;
  /** The dealer_stores row the decode was bought for; null for a tenant with no active store. Absent in sessions sealed before stores. */
  store_id?: string | null;
  vin: string;
  /** The claim row that paid for the decode, when the claim ledger exists. */
  claim_id: number | null;
  decoded_at: string;
  expires_at: string;
  fixture: boolean;
  payload: unknown;
  epa: EpaInput;
  nhtsa: NhtsaInput;
  enrichment: EnrichmentState;
  /** Which source answered each dataset, for data_revision: "local:<revision>", "live:<host>" or "none". */
  sources?: EnrichmentSources;
}

export type EnrichmentStatus = "complete" | "deferred" | "unavailable" | "not_applicable";
export interface EnrichmentState { epa: EnrichmentStatus; nhtsa: EnrichmentStatus }
export interface EnrichmentSources { epa: string; nhtsa: string }

export type OpenRefusal =
  | "session_missing" | "session_malformed" | "session_invalid" | "session_expired" | "session_wrong_vin" | "session_unconfigured"
  | "session_wrong_store";

const enc = new TextEncoder();
const dec = new TextDecoder();

const b64u = (bytes: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const unb64u = (s: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

async function pipe(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  const out = new Response(new Response(bytes).body!.pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/** Derives the AES key from the configured secret. A secret shorter than 32 characters is refused, not padded. */
export async function sessionKey(secret: string): Promise<CryptoKey | null> {
  if (typeof secret !== "string" || secret.length < 32) return null;
  const raw = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode("instant-vin-session/v1"), info: enc.encode("aes-gcm-256") },
    raw, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

export async function sealSession(key: CryptoKey, s: DecodeSession): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const packed = await pipe(enc.encode(JSON.stringify(s)), new CompressionStream("gzip"));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(s.tenant_id) }, key, packed));
  return `ivs${SESSION_VERSION}.${b64u(iv)}.${b64u(ct)}`;
}

export async function openSession(
  key: CryptoKey | null, token: unknown, expect: { tenantId: string; vin: string; now: string; storeId?: string | null },
): Promise<{ ok: true; session: DecodeSession } | { ok: false; reason: OpenRefusal }> {
  if (!key) return { ok: false, reason: "session_unconfigured" };
  if (typeof token !== "string" || !token) return { ok: false, reason: "session_missing" };
  if (token.length > SESSION_MAX_CHARS) return { ok: false, reason: "session_malformed" };
  const m = /^ivs1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]+)$/.exec(token);
  if (!m) return { ok: false, reason: "session_malformed" };
  let s: DecodeSession;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(m[1]), additionalData: enc.encode(expect.tenantId) }, key, unb64u(m[2]));
    s = JSON.parse(dec.decode(await pipe(new Uint8Array(plain), new DecompressionStream("gzip"))));
  } catch (_e) {
    // A wrong tenant, a wrong key and a tampered byte all fail authentication the same way.
    return { ok: false, reason: "session_invalid" };
  }
  if (!s || s.v !== SESSION_VERSION || s.tenant_id !== expect.tenantId) return { ok: false, reason: "session_invalid" };
  // Strict: a session sealed before stores, or for another store, does not open for this one.
  if ((s.store_id ?? null) !== (expect.storeId ?? null)) return { ok: false, reason: "session_wrong_store" };
  if (s.vin !== expect.vin) return { ok: false, reason: "session_wrong_vin" };
  if (!(Date.parse(s.expires_at) > Date.parse(expect.now))) return { ok: false, reason: "session_expired" };
  return { ok: true, session: s };
}
