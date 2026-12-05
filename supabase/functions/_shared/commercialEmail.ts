// Commercial-email building blocks: signed one-click unsubscribe tokens,
// RFC 8058 headers, and the CAN-SPAM footer. No remote imports so the same
// file runs under Deno (edge functions) and vitest.

export interface UnsubscribeClaims {
  email: string;
  tenantId: string | null;
}

const enc = new TextEncoder();

const toB64Url = (bytes: Uint8Array): string => {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromB64Url = (s: string): Uint8Array | null => {
  try {
    const padded = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
    const bin = atob(padded);
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
};

const hmac = async (secret: string, data: string): Promise<Uint8Array> => {
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
};

const equalBytes = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
};

export const signUnsubscribeToken = async (claims: UnsubscribeClaims, secret: string): Promise<string> => {
  const payload = toB64Url(enc.encode(JSON.stringify({
    v: 1, e: claims.email.trim().toLowerCase(), t: claims.tenantId,
  })));
  return `${payload}.${toB64Url(await hmac(secret, payload))}`;
};

export const verifyUnsubscribeToken = async (
  token: string | null | undefined,
  secret: string | null | undefined,
): Promise<UnsubscribeClaims | null> => {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const given = fromB64Url(sig);
  if (!given) return null;
  if (!equalBytes(given, await hmac(secret, payload))) return null;
  const raw = fromB64Url(payload);
  if (!raw) return null;
  try {
    const obj = JSON.parse(new TextDecoder().decode(raw)) as { v?: number; e?: unknown; t?: unknown };
    if (obj.v !== 1 || typeof obj.e !== "string" || !/^[^@\s]+@[^@\s]+$/.test(obj.e)) return null;
    return { email: obj.e, tenantId: typeof obj.t === "string" ? obj.t : null };
  } catch {
    return null;
  }
};

export const buildUnsubscribeUrl = (functionsBaseUrl: string, token: string): string =>
  `${functionsBaseUrl.replace(/\/+$/, "")}/email-unsubscribe?t=${encodeURIComponent(token)}`;

export const listUnsubscribeHeaders = (unsubscribeUrl: string): Record<string, string> => ({
  "List-Unsubscribe": `<${unsubscribeUrl}>`,
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
});

export interface SenderIdentity {
  dealerName: string;
  postalAddress: string;
}

const PLACEHOLDER_NAMES = new Set(["your dealership", "dealership", "n/a", "na", "tbd", "none", "-", "."]);

// Dealer identity comes from dealer_profiles.settings. A commercial email with
// no dealer name or no postal address is held (reason sender_unmapped).
export const resolveSenderIdentity = (settings: Record<string, unknown> | null | undefined): SenderIdentity | null => {
  const name = typeof settings?.dealer_name === "string" ? settings.dealer_name.trim() : "";
  const address = typeof settings?.dealer_address === "string" ? settings.dealer_address.trim() : "";
  if (!name || !address) return null;
  if (PLACEHOLDER_NAMES.has(name.toLowerCase())) return null;
  if (address.length < 8 || !/\d/.test(address) || !/[a-z]/i.test(address)) return null;
  return { dealerName: name.slice(0, 120), postalAddress: address.slice(0, 240) };
};

const esc = (v: string): string =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export const buildCommercialFooter = (identity: SenderIdentity, unsubscribeUrl: string): string =>
  `<div style="border-top:1px solid #e2e8f0;margin-top:24px;padding-top:12px;font-family:Inter,Arial,sans-serif;font-size:12px;color:#64748b;line-height:1.5">` +
  `<p style="margin:0 0 4px">Sent by ${esc(identity.dealerName)}, ${esc(identity.postalAddress)}.</p>` +
  `<p style="margin:0">Do not want these emails? <a href="${esc(unsubscribeUrl)}" style="color:#64748b">Unsubscribe</a>.</p>` +
  `</div>`;

export type HoldReason = "sender_unmapped" | "unsubscribe_unconfigured";

export type PreparedCommercialEmail =
  | { ok: true; html: string; headers: Record<string, string>; unsubscribeUrl: string }
  | { ok: false; hold: HoldReason };

// Appends the footer and builds the unsubscribe headers, or says why the send
// must be held. A send is never prepared without a working unsubscribe link
// and a sender identity.
export const prepareCommercialEmail = async (input: {
  html: string;
  recipient: string;
  tenantId: string | null;
  settings: Record<string, unknown> | null | undefined;
  functionsBaseUrl: string;
  secret: string | null | undefined;
}): Promise<PreparedCommercialEmail> => {
  const identity = resolveSenderIdentity(input.settings);
  if (!identity) return { ok: false, hold: "sender_unmapped" };
  if (!input.secret || !input.functionsBaseUrl) return { ok: false, hold: "unsubscribe_unconfigured" };
  const token = await signUnsubscribeToken({ email: input.recipient, tenantId: input.tenantId }, input.secret);
  const unsubscribeUrl = buildUnsubscribeUrl(input.functionsBaseUrl, token);
  return {
    ok: true,
    html: input.html + buildCommercialFooter(identity, unsubscribeUrl),
    headers: listUnsubscribeHeaders(unsubscribeUrl),
    unsubscribeUrl,
  };
};
