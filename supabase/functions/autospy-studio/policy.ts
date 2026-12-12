// Demo Studio rules shared by the browser and the autospy-studio function.
// Pure: no I/O. The function is the only authority for a private prospect
// link; the browser uses the same rules only to label state.

export const STUDIO_SCHEMA = "autospy-studio/1" as const;
export const LINK_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;
export const MAX_LINK_DAYS = 30;
export const DEFAULT_LINK_DAYS = 14;

export interface StudioLink {
  id: string;
  snapshotId: string;
  demoId: string;
  /** SHA-256 of the token, hex. The token itself is shown once and never stored. */
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  label: string;
}

export type LinkDecision =
  | { ok: true; link: StudioLink }
  | { ok: false; status: 404 | 410; reason: "malformed" | "unknown" | "revoked" | "expired" | "snapshot_mismatch" };

/** Every refusal answers the same body to the prospect; reason is for the audit row only. */
export function decideLinkAccess(input: { token: string; tokenHash: string | null; link: StudioLink | null; snapshotExists: boolean; now: number }): LinkDecision {
  if (!LINK_TOKEN_PATTERN.test(input.token)) return { ok: false, status: 404, reason: "malformed" };
  const link = input.link;
  if (!link || !input.tokenHash || link.tokenHash !== input.tokenHash) return { ok: false, status: 404, reason: "unknown" };
  if (link.revokedAt) return { ok: false, status: 410, reason: "revoked" };
  const exp = Date.parse(link.expiresAt);
  if (!Number.isFinite(exp) || exp <= input.now) return { ok: false, status: 410, reason: "expired" };
  if (!input.snapshotExists) return { ok: false, status: 404, reason: "snapshot_mismatch" };
  return { ok: true, link };
}

export function linkExpiry(createdAt: number, days: number): string {
  const d = Math.min(MAX_LINK_DAYS, Math.max(1, Math.floor(Number.isFinite(days) ? days : DEFAULT_LINK_DAYS)));
  return new Date(createdAt + d * 86_400_000).toISOString();
}

export type LinkState = "active" | "expired" | "revoked";
export function linkState(link: Pick<StudioLink, "expiresAt" | "revokedAt">, now: number): LinkState {
  if (link.revokedAt) return "revoked";
  return Date.parse(link.expiresAt) > now ? "active" : "expired";
}

export function authorizePlatformAdmin(input: { userId: string | null; hasPlatformRole: boolean | null }): { ok: true } | { ok: false; status: 401 | 403 } {
  if (!input.userId) return { ok: false, status: 401 };
  if (input.hasPlatformRole !== true) return { ok: false, status: 403 };
  return { ok: true };
}

// The dealer-facing snapshot is an allowlist. Internal prospect contact and
// any key not listed here never reach a dealer page or export.
const DEALER_KEYS = ["schema", "id", "fingerprint", "createdAt", "sample", "dealer", "competitors", "vehicles", "comparisons", "coverage", "outputs", "morning"] as const;
const DEALER_PROFILE_KEYS = ["id", "name", "city", "state", "oem", "lat", "lng"] as const;

export function dealerSafeSnapshot<T extends Record<string, unknown>>(snapshot: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of DEALER_KEYS) if (k in snapshot) out[k] = snapshot[k];
  const dealer = snapshot.dealer as Record<string, unknown> | undefined;
  if (dealer) {
    const d: Record<string, unknown> = {};
    for (const k of DEALER_PROFILE_KEYS) if (k in dealer) d[k] = dealer[k];
    out.dealer = d;
  }
  return out;
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function newLinkToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
