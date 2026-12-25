import { describe, it, expect } from "vitest";
import { buildSigningLinkSms, isUsableDealerName, SMS_OPT_OUT_LINE } from "./smsTemplates";

describe("signing-link SMS", () => {
  it("names the dealer first and ends with the opt-out line", () => {
    const msg = buildSigningLinkSms("Harte Infiniti", "2024 Q50", "https://autolabels.io/sign/abc");
    expect(msg.startsWith("Harte Infiniti:")).toBe(true);
    expect(msg.endsWith("Reply STOP to opt out.")).toBe(true);
    expect(msg).toContain("https://autolabels.io/sign/abc");
    expect(SMS_OPT_OUT_LINE).toBe("Reply STOP to opt out.");
  });

  it("treats a missing or placeholder dealer name as unusable", () => {
    expect(isUsableDealerName("Harte Infiniti")).toBe(true);
    expect(isUsableDealerName("Your Dealership")).toBe(false);
    expect(isUsableDealerName("")).toBe(false);
    expect(isUsableDealerName(undefined)).toBe(false);
  });
});
