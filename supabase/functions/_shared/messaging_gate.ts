// Suppression gate called immediately before every SMS or email provider call,
// for every caller including the service role. Fails closed: a lookup that
// errors, throws or cannot identify a recipient blocks the send.

import { toE164 } from "./smsKeywords.ts";

export type GateReason =
  | "not_suppressed"
  | "opted_out"
  | "wrong_number"
  | "lookup_unavailable";

export interface GateDecision {
  allow: boolean;
  reason: GateReason;
}

interface QueryResult {
  data: unknown;
  error: unknown;
}

// Structural subset of the supabase-js query builder the gate relies on.
// deno-lint-ignore no-explicit-any
export type GateDb = { from: (table: string) => any };

const BLOCKING_SMS_EVENTS = new Set(["stop", "carrier_refused", "rep_reported", "wrong_number"]);

export const decideSmsEvent = (event: string | null | undefined): GateDecision => {
  if (event === "wrong_number") return { allow: false, reason: "wrong_number" };
  if (event && BLOCKING_SMS_EVENTS.has(event)) return { allow: false, reason: "opted_out" };
  return { allow: true, reason: "not_suppressed" };
};

export const checkSuppression = async (
  db: GateDb,
  target: { phone?: string | null; email?: string | null },
): Promise<GateDecision> => {
  const unavailable: GateDecision = { allow: false, reason: "lookup_unavailable" };
  try {
    const hasPhone = typeof target.phone === "string" && target.phone.trim() !== "";
    const email = typeof target.email === "string" ? target.email.trim().toLowerCase() : "";
    if (!hasPhone && !email) return unavailable;

    if (hasPhone) {
      const phone = toE164(target.phone);
      if (!phone) return unavailable;
      const res: QueryResult = await db
        .from("sms_opt_out_events")
        .select("event")
        .eq("phone", phone)
        .order("recorded_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1);
      if (res.error || !Array.isArray(res.data)) return unavailable;
      const latest = (res.data[0] as { event?: string } | undefined)?.event;
      const decision = decideSmsEvent(latest);
      if (!decision.allow) return decision;
    }

    if (email) {
      const res: QueryResult = await db
        .from("email_suppressions")
        .select("id")
        .eq("email", email)
        .limit(1);
      if (res.error || !Array.isArray(res.data)) return unavailable;
      if (res.data.length > 0) return { allow: false, reason: "opted_out" };
    }

    return { allow: true, reason: "not_suppressed" };
  } catch {
    return unavailable;
  }
};

// 503 when the ledger could not be read (retry later), 403 for a real block.
export const gateHttpStatus = (d: GateDecision): number =>
  d.allow ? 200 : d.reason === "lookup_unavailable" ? 503 : 403;
