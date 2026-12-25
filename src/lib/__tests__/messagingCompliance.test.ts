import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { registerMessagingComplianceCases } from "../../../supabase/functions/_tests/messagingComplianceCases";

describe("messaging compliance (shared cases)", () => {
  registerMessagingComplianceCases(
    (name, fn) => it(name, fn),
    {
      equal: (actual, expected, msg) => expect(actual, msg).toEqual(expected),
      ok: (value, msg) => expect(Boolean(value), msg).toBe(true),
    },
  );
});

const fn = (rel: string) => readFileSync(join(__dirname, "../../../supabase/functions", rel), "utf8");

describe("messaging compliance wiring (source guards)", () => {
  it("send-sms runs the suppression gate before the provider call", () => {
    const src = fn("send-sms/index.ts");
    const gate = src.indexOf("checkSuppression(");
    const send = src.indexOf("sendSignalHouseSms(to, body)");
    expect(gate).toBeGreaterThan(-1);
    expect(send).toBeGreaterThan(gate);
  });

  it("send-sms composes the signing text with the dealer name first and the opt-out line last", () => {
    const src = fn("send-sms/index.ts");
    expect(src).toContain("body = `${dealer}: Review & sign your ${vehicle} addendum: ${new URL(signingUrl).origin}${path} Reply STOP to opt out.`;");
    expect(src).toContain('error: "dealer_name_required"');
  });

  it("send-email runs the suppression gate before the provider call for every caller", () => {
    const src = fn("send-email/index.ts");
    const gate = src.indexOf("checkSuppression(");
    const resend = src.indexOf("https://api.resend.com/emails");
    const sendgrid = src.indexOf("https://api.sendgrid.com/v3/mail/send");
    expect(gate).toBeGreaterThan(-1);
    expect(resend).toBeGreaterThan(gate);
    expect(sendgrid).toBeGreaterThan(gate);
    const before = src.slice(0, gate);
    expect(before).not.toMatch(/if \(isServiceRole\)[^{]*\{[^}]*return/);
  });

  it("both commercial senders go through the footer and unsubscribe preparation", () => {
    for (const f of ["price-drop-reengage/index.ts", "reengage-abandoned-signings/index.ts"]) {
      const src = fn(f);
      expect(src, f).toContain("prepareCommercialEmail(");
      expect(src, f).toContain("checkSuppression(");
      expect(src, f).toContain("headers: prepared.headers");
    }
  });

  it("re-engagement copy no longer promises silence while resending", () => {
    const src = fn("reengage-abandoned-signings/index.ts");
    expect(src).not.toContain("we won't keep emailing you");
  });

  it("the packet email no longer carries the AutoCurb trade promo", () => {
    const src = fn("send-passport-document-deliveries/index.ts");
    expect(src).not.toContain("Have a trade?");
    expect(src).not.toContain("Get My Trade Value");
  });

  it("the webhook records opt-outs for inbound messages", () => {
    expect(fn("signalhouse-webhook/index.ts")).toContain("recordInboundOptOut(");
  });

  it("re-engagement writes its dedupe row before sending, checks the error, and never calls .catch on the rpc", () => {
    const src = fn("reengage-abandoned-signings/index.ts");
    const claim = src.indexOf('admin.rpc("record_signing_reengagement"');
    const send = src.indexOf("/functions/v1/send-email`");
    expect(claim).toBeGreaterThan(-1);
    expect(send).toBeGreaterThan(claim);
    expect(src).toMatch(/const \{ error: claimError \} = await admin\.rpc\(/);
    expect(src.slice(claim, send)).toMatch(/if \(claimError\)[\s\S]*continue;/);
    expect(src).not.toMatch(/record_signing_reengagement"[\s\S]{0,300}\}\)\.catch/);
  });

  it("the passport verification code SMS and the customer packet email run the gate before the provider call", () => {
    const sms = fn("verify-passport-document-request/index.ts");
    const smsGate = sms.indexOf("checkSuppression(supabase, { phone })");
    expect(smsGate).toBeGreaterThan(-1);
    expect(sms.indexOf("await sendSms(phone, smsBody)")).toBeGreaterThan(smsGate);
    const mail = fn("send-passport-document-deliveries/index.ts");
    const mailGate = mail.indexOf("checkSuppression(supabase, { email:");
    expect(mailGate).toBeGreaterThan(-1);
    expect(mail.indexOf("return await resendSend({", mailGate)).toBeGreaterThan(mailGate);
  });

  it("the webhook awaits the opt-out write and answers 500 when it fails", () => {
    const src = fn("signalhouse-webhook/index.ts");
    const awaited = src.indexOf("await recordOptOut(payload)");
    expect(awaited).toBeGreaterThan(-1);
    expect(src.indexOf("opt-out not recorded", awaited)).toBeGreaterThan(awaited);
    expect(src.indexOf("persist(payload)")).toBeGreaterThan(awaited);
  });

  it("the ledger migration keeps tenant_id FK-free and scopes the dedupe index to the phone", () => {
    const sql = readFileSync(join(__dirname, "../../../supabase/migrations/20261205120000_messaging_suppression_ledger.sql"), "utf8");
    expect(sql).not.toMatch(/REFERENCES public\.tenants/);
    expect(sql).toMatch(/uq_sms_opt_out_events_message_phone_event[\s\S]*?\(message_id, phone, event\)/);
    expect(sql).toContain("COALESCE(e.provider_received_at, e.recorded_at)");
  });
});
