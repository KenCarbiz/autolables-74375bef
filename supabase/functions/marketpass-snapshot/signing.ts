// Request signing for the server-to-server MarketPASS snapshot read.
//
// AutoFilm's supabase/functions/marketpass-link/snapshot_signing.ts is a
// byte-identical copy; both repositories pin this file's SHA-256 so the two
// sides cannot drift. The secret is shared out of band and never travels: the
// caller sends a timestamp and HMAC-SHA256(secret, canonical request), the
// receiver recomputes it. A signature covers one rooftop, one VIN and one
// minute-scale window, so a captured request cannot be replayed for another
// vehicle or rooftop, or later.
export const SNAPSHOT_SIGNATURE_VERSION = "mp-snapshot-v1";
export const SNAPSHOT_SIGNATURE_WINDOW_MS = 120_000;
export const SNAPSHOT_MIN_SECRET_LENGTH = 32;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
const HEX64 = /^[a-f0-9]{64}$/;

export interface SnapshotRequest { rooftopId: string; vin: string }

export function parseSnapshotRequest(rooftop: unknown, vin: unknown): SnapshotRequest | null {
  const r = typeof rooftop === "string" ? rooftop.trim().toLowerCase() : "";
  const v = typeof vin === "string" ? vin.trim().toUpperCase() : "";
  return UUID.test(r) && VIN.test(v) ? { rooftopId: r, vin: v } : null;
}

export function canonicalSnapshotRequest(req: SnapshotRequest, timestampMs: number): string {
  return [SNAPSHOT_SIGNATURE_VERSION, "GET", req.rooftopId, req.vin, String(timestampMs)].join("\n");
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time for equal-length inputs; the length of a hex digest is not a secret. */
export function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function usableSecret(secret: unknown): secret is string {
  return typeof secret === "string" && secret.length >= SNAPSHOT_MIN_SECRET_LENGTH;
}

export async function signSnapshotRequest(secret: string, req: SnapshotRequest, timestampMs: number):
  Promise<{ "x-mp-timestamp": string; "x-mp-signature": string }> {
  if (!usableSecret(secret)) throw new Error("snapshot_secret_unusable");
  return { "x-mp-timestamp": String(timestampMs), "x-mp-signature": await hmacHex(secret, canonicalSnapshotRequest(req, timestampMs)) };
}

export type SignatureCheck = { ok: true } | { ok: false; reason: "secret" | "timestamp" | "stale" | "signature" };

export async function verifySnapshotRequest(secret: unknown, req: SnapshotRequest, timestamp: unknown, signature: unknown,
  nowMs: number): Promise<SignatureCheck> {
  if (!usableSecret(secret)) return { ok: false, reason: "secret" };
  if (typeof timestamp !== "string" || !/^[0-9]{13}$/.test(timestamp)) return { ok: false, reason: "timestamp" };
  const ts = Number(timestamp);
  if (Math.abs(nowMs - ts) > SNAPSHOT_SIGNATURE_WINDOW_MS) return { ok: false, reason: "stale" };
  if (typeof signature !== "string" || !HEX64.test(signature)) return { ok: false, reason: "signature" };
  const expected = await hmacHex(secret, canonicalSnapshotRequest(req, ts));
  return sameString(expected, signature) ? { ok: true } : { ok: false, reason: "signature" };
}
