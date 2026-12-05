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
});
