import { describe, expect, it } from "vitest";
import { matchSmsDisclosure, STAFF_ATTESTATION_TEXT, STAFF_DISCLOSURE_VERSION, SMS_DISCLOSURE_VERSION } from "../../../supabase/functions/_shared/consentGrant";
import { smsConsentCopyV2, SMS_CONSENT_VERSION, STAFF_SMS_CONSENT_LABEL, STAFF_SMS_CONSENT_VERSION } from "@/lib/payment/disclosure";

describe("consent grant server template tracks the page copy", () => {
  it("the server verifies exactly what smsConsentCopyV2 renders", () => {
    for (const name of ["Harte Infiniti", "the dealership", "Smith & Sons, Inc."]) {
      expect(matchSmsDisclosure(smsConsentCopyV2(name))?.dealerName).toBe(name);
    }
  });
  it("versions and the staff attestation text match the client constants", () => {
    expect(SMS_DISCLOSURE_VERSION).toBe(SMS_CONSENT_VERSION);
    expect(STAFF_DISCLOSURE_VERSION).toBe(STAFF_SMS_CONSENT_VERSION);
    expect(STAFF_ATTESTATION_TEXT).toBe(STAFF_SMS_CONSENT_LABEL);
  });
});
