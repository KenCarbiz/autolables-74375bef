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

export interface SmsEventRow {
  id?: number | null;
  event?: string | null;
  provider_received_at?: string | null;
  recorded_at?: string | null;
}

const effectiveMs = (r: SmsEventRow): number => {
  const t = Date.parse(String(r.provider_received_at || r.recorded_at || ""));
  return Number.isNaN(t) ? 0 : t;
};

// wrong_number, rep_reported and carrier_refused are never cleared by a START.
// A START clears only a STOP, and only when it is strictly newer by the
// provider's own message time (recorded_at when the provider sent none); a tie
// keeps the number blocked.
export const decideSmsHistory = (rows: SmsEventRow[]): GateDecision => {
  if (rows.some((r) => r.event === "wrong_number")) return { allow: false, reason: "wrong_number" };
  if (rows.some((r) => r.event === "rep_reported" || r.event === "carrier_refused")) {
    return { allow: false, reason: "opted_out" };
  }
  let lastStop = -Infinity;
  let lastStart = -Infinity;
  for (const r of rows) {
    const t = effectiveMs(r);
    if (r.event === "stop" && t > lastStop) lastStop = t;
    if (r.event === "start" && t > lastStart) lastStart = t;
  }
  if (lastStop > -Infinity && lastStart <= lastStop) return { allow: false, reason: "opted_out" };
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
        .select("id,event,provider_received_at,recorded_at")
        .eq("phone", phone)
        .limit(1000);
      if (res.error || !Array.isArray(res.data)) return unavailable;
      const decision = decideSmsHistory(res.data as SmsEventRow[]);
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
