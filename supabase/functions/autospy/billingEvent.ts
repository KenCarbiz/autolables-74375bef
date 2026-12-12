// AutoCurb billing -> AutoSpy entitlement. AutoCurb's Stripe webhook forwards
// each AutoSpy subscription event here, signed with HMAC-SHA256 over the raw
// body (header X-Autospy-Signature: sha256=<hex>, secret AUTOSPY_BILLING_SECRET
// set in both projects). autospy_apply_billing_event is idempotent on the
// event id and ignores events older than the last one applied, so a replayed
// or out-of-order delivery cannot roll a status back.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { json } from "../_shared/http.ts";
import { storeIdsFromProfile } from "./context.ts";
import { isOwnSubject, listingInRooftop, ownBuild, OWN_LISTING_COLUMNS, type OwnListingRow } from "./lib/own.ts";
import { timingSafeEqual } from "./staffProjection.ts";

const PLANS = new Set(["autospy", "autospy_premium"]);
const STATUSES = new Set(["active", "pending_payment", "past_due", "canceled", "expired", "revoked"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

export async function hmacHex(secret: string, raw: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
}

export interface BillingEventBody {
  eventId: string;
  eventCreatedAt: string;
  tenantId: string;
  rooftopId: string;
  oem: string;
  plan: string;
  status: string;
  paidThrough: string | null;
  cancelAtPeriodEnd: boolean;
  billingRef: string | null;
}

const isIso = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));

export function parseBillingEvent(v: unknown): BillingEventBody | null {
  const b = v as Partial<BillingEventBody> | null;
  if (!b || typeof b !== "object") return null;
  if (typeof b.eventId !== "string" || b.eventId.length < 3 || b.eventId.length > 200) return null;
  if (!isIso(b.eventCreatedAt)) return null;
  if (typeof b.tenantId !== "string" || !UUID.test(b.tenantId)) return null;
  if (typeof b.rooftopId !== "string" || b.rooftopId.length < 1 || b.rooftopId.length > 200) return null;
  if (typeof b.oem !== "string" || !/^[A-Za-z][A-Za-z -]{1,39}$/.test(b.oem.trim())) return null;
  if (typeof b.plan !== "string" || !PLANS.has(b.plan)) return null;
  if (typeof b.status !== "string" || !STATUSES.has(b.status)) return null;
  if (b.paidThrough !== null && b.paidThrough !== undefined && !isIso(b.paidThrough)) return null;
  if (typeof b.cancelAtPeriodEnd !== "boolean") return null;
  if (b.billingRef !== null && b.billingRef !== undefined && (typeof b.billingRef !== "string" || b.billingRef.length > 200)) return null;
  return { ...b, paidThrough: b.paidThrough ?? null, billingRef: b.billingRef ?? null } as BillingEventBody;
}

export async function billingEvent(req: Request, admin: SupabaseClient): Promise<Response> {
  const secret = (Deno.env.get("AUTOSPY_BILLING_SECRET") ?? "").trim();
  if (secret.length < 32) return json(503, { error: "billing_not_configured" });
  const raw = await req.text();
  if (raw.length > 8_192) return json(413, { error: "too_large" });
  const sig = (req.headers.get("x-autospy-signature") ?? "").replace(/^sha256=/i, "").trim().toLowerCase();
  if (!sig || !timingSafeEqual(sig, await hmacHex(secret, raw))) return json(401, { error: "unauthorized" });
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return json(400, { error: "invalid_json" });
  }
  const e = parseBillingEvent(parsed);
  if (!e) return json(422, { error: "invalid_event" });
  // A typo in the Stripe metadata must not grant a store that does not exist.
  const profile = await admin.from("onboarding_profiles").select("stores").eq("tenant_id", e.tenantId).maybeSingle();
  if (profile.error) return json(503, { error: "unavailable" });
  if (!profile.data || !storeIdsFromProfile(e.tenantId, profile.data.stores).includes(e.rooftopId)) {
    return json(422, { error: "unknown_rooftop" });
  }
  // The brand must be one this rooftop actually sells when it has new stock on
  // file; a rooftop with none yet is accepted on the brand billing named.
  const { data: stock, error: se } = await admin.from("vehicle_listings").select(OWN_LISTING_COLUMNS)
    .eq("tenant_id", e.tenantId).is("archived_at", null).limit(2000);
  if (se) return json(503, { error: "unavailable" });
  const makes = new Set(((stock ?? []) as OwnListingRow[])
    .filter((r) => listingInRooftop(r, e.rooftopId, e.tenantId) && isOwnSubject(r))
    .map((r) => (ownBuild(r).make ?? "").trim().toUpperCase()).filter(Boolean));
  if (makes.size > 0 && !makes.has(e.oem.trim().toUpperCase())) return json(422, { error: "franchise_not_sold_here" });
  const sha = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)));
  const { data, error } = await admin.rpc("autospy_apply_billing_event", {
    p_event_id: e.eventId,
    p_tenant_id: e.tenantId,
    p_rooftop_id: e.rooftopId,
    p_oem: e.oem,
    p_plan: e.plan,
    p_status: e.status,
    p_paid_through: e.paidThrough,
    p_cancel_at_end: e.cancelAtPeriodEnd,
    p_billing_ref: e.billingRef,
    p_event_created_at: e.eventCreatedAt,
    p_payload_sha256: sha,
  });
  if (error) {
    console.error("[autospy] billing-event rpc failed", error.message);
    return json(500, { error: "apply_failed" });
  }
  return json(200, { outcome: data });
}
