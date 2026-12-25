// Turns an inbound SMS into a suppression-ledger event. Kept out of the
// webhook entrypoint so it can be exercised with a fake client.

import { classifyInboundSms, toE164 } from "./smsKeywords.ts";
import type { GateDb } from "./messaging_gate.ts";

export interface InboundSms {
  fromNumber: string | null;
  body: string | null;
  messageId: string | null;
  receivedAt: string | null;
}

export type OptOutOutcome =
  | { recorded: true; event: string; tenantId: string | null }
  | { recorded: false; reason: "no_keyword" | "help" | "bad_phone" | "duplicate" };

const phoneVariants = (e164: string): string[] => {
  const digits = e164.replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  const out = new Set<string>([e164, digits, ten]);
  if (ten.length === 10) {
    out.add(`${ten.slice(0, 3)}-${ten.slice(3, 6)}-${ten.slice(6)}`);
    out.add(`(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`);
    out.add(`${ten.slice(0, 3)}.${ten.slice(3, 6)}.${ten.slice(6)}`);
    out.add(`+1${ten}`);
  }
  return [...out];
};

// Tenant is attributed only when every matching lead belongs to one tenant.
// A number known to two dealers is left tenant-null: the opt-out applies to
// the number everywhere either way.
export const resolveTenantForPhone = async (db: GateDb, e164: string): Promise<string | null> => {
  try {
    const { data, error } = await db
      .from("leads")
      .select("tenant_id")
      .in("phone", phoneVariants(e164))
      .limit(50);
    if (error || !Array.isArray(data)) return null;
    const tenants = new Set(
      (data as Array<{ tenant_id?: string | null }>).map((r) => r.tenant_id).filter((t): t is string => !!t),
    );
    return tenants.size === 1 ? [...tenants][0] : null;
  } catch {
    return null;
  }
};

export const recordInboundOptOut = async (db: GateDb, sms: InboundSms): Promise<OptOutOutcome> => {
  const cls = classifyInboundSms(sms.body);
  if (cls.kind === "help") return { recorded: false, reason: "help" };
  if (!cls.event) return { recorded: false, reason: "no_keyword" };

  const phone = toE164(sms.fromNumber);
  if (!phone) return { recorded: false, reason: "bad_phone" };

  const tenantId = await resolveTenantForPhone(db, phone);
  const received = sms.receivedAt && !Number.isNaN(new Date(sms.receivedAt).getTime())
    ? new Date(sms.receivedAt).toISOString()
    : null;

  const { error } = await db.from("sms_opt_out_events").insert({
    phone,
    event: cls.event,
    keyword: cls.keyword,
    message_id: sms.messageId,
    reported_by: "signalhouse-webhook",
    tenant_id: tenantId,
    source_product: "autolabels",
    provider_received_at: received,
  });
  if (error) {
    if ((error as { code?: string }).code === "23505") return { recorded: false, reason: "duplicate" };
    throw error;
  }
  return { recorded: true, event: cls.event, tenantId };
};
