// Consent grant ledger, contract 07 v0.1 (compliance-v2/07-consent-data-contract.md).
// Pure functions only: consent-capture writes the events, send-sms reads them.
// The template strings below mirror src/lib/payment/disclosure.ts; the vitest
// suite fails if they drift.

export const CONTRACT_VERSION = "0.1";
export const PRODUCT = "autolabels";
export const SMS_PROGRAM_NAME = "AutoLabels Dealer Messages";
export const SMS_DISCLOSURE_VERSION = "passport-sms-v2-2026-12";
export const STAFF_DISCLOSURE_VERSION = "staff-attested-sms-v1-2026-12";
export const STAFF_ATTESTATION_TEXT =
  "I confirm this customer agreed to receive text messages about this vehicle at this number, and I can show that agreement if asked.";

export type Channel = "sms" | "voice" | "email";
export type Purpose =
  | "inquiry"
  | "requested_valuation"
  | "active_acquisition"
  | "appointment"
  | "documents"
  | "marketing"
  | "reengagement"
  | "voice_ai";

export type GrantDecision =
  | { ok: true; reason: "authorized_grant"; eventId: string }
  | { ok: false; reason: "consent_missing" | "consent_scope_mismatch" | "opted_out" | "lookup_unavailable" | "sender_unmapped" };

export interface ConsentEventRow {
  event_id: string;
  event_type: "grant" | "withdrawal" | "expiration" | "correction";
  channel: Channel;
  purpose: Purpose | null;
  disclosure_verified: boolean;
  created_at: string;
}

export const CONSENT_SURFACES = ["passport_test_drive", "passport_todays_price"] as const;
export type ConsentSurface = (typeof CONSENT_SURFACES)[number];

export const isConsentSurface = (v: unknown): v is ConsentSurface =>
  typeof v === "string" && (CONSENT_SURFACES as readonly string[]).includes(v);

const SURFACE_PURPOSES: Record<ConsentSurface, Purpose[]> = {
  passport_test_drive: ["inquiry", "appointment"],
  passport_todays_price: ["inquiry"],
};

const D = "\u0001D\u0001";

const smsTemplate = (name: string) =>
  `By selecting Text and submitting, you agree to receive text messages from ${name} about this vehicle at the number provided, sent through the ${SMS_PROGRAM_NAME} program. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help. Consent is not a condition of purchase. The SMS Terms and Privacy Policy are linked below.`;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const SMS_REGEX = new RegExp(`^${esc(smsTemplate(D)).replace(esc(D), "(?<d>[^\\n\\u0001]{1,160}?)")}$`);

export interface DisclosureMatch {
  dealerName: string;
}

// The stored text must be exactly the approved rendering for some dealer name.
export function matchSmsDisclosure(text: string): DisclosureMatch | null {
  const m = SMS_REGEX.exec(text);
  if (!m?.groups?.d || !m.groups.d.trim()) return null;
  return { dealerName: m.groups.d };
}

export interface GrantPlan {
  verified: boolean;
  dealerName: string | null;
  selection: { part: string; selected: boolean }[];
  grants: { channel: Channel; purpose: Purpose }[];
}

// An unchecked or declined box is recorded in the selection vector and grants nothing.
export function planGrant(surface: ConsentSurface, text: string, smsSelected: boolean): GrantPlan {
  const match = matchSmsDisclosure(text);
  const selection = [{ part: "sms", selected: !!match && smsSelected }];
  if (!match) return { verified: false, dealerName: null, selection, grants: [] };
  const grants = smsSelected ? SURFACE_PURPOSES[surface].map((purpose) => ({ channel: "sms" as const, purpose })) : [];
  return { verified: true, dealerName: match.dealerName, selection, grants };
}

/**
 * Newest event wins for the channel+purpose. A withdrawal with no purpose
 * withdraws the whole channel. A grant counts only when its disclosure text
 * was verified against an approved template.
 */
export function decideFromEvents(events: ConsentEventRow[], channel: Channel, purpose: Purpose): GrantDecision {
  const onChannel = events
    .filter((e) => e.channel === channel)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  for (const e of onChannel) {
    if (e.event_type === "withdrawal" && (e.purpose === null || e.purpose === purpose)) return { ok: false, reason: "opted_out" };
    if (e.purpose !== purpose) continue;
    if (e.event_type === "expiration") return { ok: false, reason: "consent_missing" };
    if (e.event_type === "grant" && e.disclosure_verified) return { ok: true, reason: "authorized_grant", eventId: e.event_id };
  }
  const other = onChannel.some((e) => e.event_type === "grant" && e.disclosure_verified && e.purpose !== purpose);
  return { ok: false, reason: other ? "consent_scope_mismatch" : "consent_missing" };
}

// deno-lint-ignore no-explicit-any
type Db = { from: (t: string) => any };

/** Reads the ledger for one number at one tenant. A failed read does not authorize. */
export async function decideGrant(
  db: Db,
  args: { phone: string | null | undefined; tenantId: string | null | undefined; channel: Channel; purpose: Purpose },
): Promise<GrantDecision> {
  if (!args.tenantId) return { ok: false, reason: "sender_unmapped" };
  if (!args.phone) return { ok: false, reason: "consent_missing" };
  try {
    const { data, error } = await db
      .from("consent_events")
      .select("event_id, event_type, channel, purpose, disclosure_verified, created_at")
      .eq("phone", args.phone)
      .eq("legal_sender_id", args.tenantId)
      .eq("channel", args.channel)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error || !Array.isArray(data)) return { ok: false, reason: "lookup_unavailable" };
    return decideFromEvents(data as ConsentEventRow[], args.channel, args.purpose);
  } catch {
    return { ok: false, reason: "lookup_unavailable" };
  }
}

// The platform proxy appends the connecting address as the last hop; earlier
// hops are whatever the client sent and can be forged.
export function lastForwardedHop(headers: { get: (n: string) => string | null }): string {
  const hops = (headers.get("x-forwarded-for") || "").split(",").map((h) => h.trim()).filter(Boolean);
  return hops.length ? hops[hops.length - 1] : "";
}

export async function consentSha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function newNonce(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
}
