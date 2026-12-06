import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pages = ["src/pages/CustomerReview.tsx", "src/pages/MobileSigning.tsx"];

describe("customer signing pages fail closed", () => {
  for (const page of pages) {
    it(`${page} signs only through record_customer_signing`, () => {
      const src = readFileSync(page, "utf8");
      expect(src).toContain('rpc("record_customer_signing"');
      expect(src).not.toMatch(/from\(\s*["']addendums["']\s*\)\s*\.update\(/);
      expect(src).not.toMatch(/best-effort co-buyer/);
    });
  }
});
