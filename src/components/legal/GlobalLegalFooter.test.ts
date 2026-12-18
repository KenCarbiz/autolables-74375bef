import { describe, expect, it } from "vitest";
import { needsGlobalLegalFooter } from "./GlobalLegalFooter";

describe("needsGlobalLegalFooter", () => {
  it.each(["/sign/abc", "/review/abc", "/deal/abc", "/install/abc", "/ready/abc", "/scan", "/onboarding", "/waitlist", "/vehicle/1HGCM82633A004352", "/v/demo/documents", "/v/demo/warranty"])(
    "adds the footer on %s",
    (p) => expect(needsGlobalLegalFooter(p)).toBe(true),
  );

  it.each(["/", "/login", "/terms", "/v/demo", "/v3/demo", "/v/demo/verification", "/v/demo/dealer", "/dashboard"])(
    "leaves %s to its own footer",
    (p) => expect(needsGlobalLegalFooter(p)).toBe(false),
  );
});
