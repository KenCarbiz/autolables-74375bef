import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync("src/pages/K208Document.tsx", "utf8");
const generator = readFileSync("supabase/functions/generate-vehicle-forms/index.ts", "utf8");

describe("K-208 legacy As Is output safeguards", () => {
  it("uses the same age and field agreement for customer copy, evidence filing, and manual selection", () => {
    expect(page).toContain('["B", "C"].includes(insp?.result_initial ?? "") && !canMarkAsIs');
    expect(page).toContain('reportedYears.every(year => year === currentYear)');
    expect(page).toContain('if (holdAsIsCopy) return;');
    expect(page).toContain('if (!insp || !formRef.current || holdAsIsCopy) return;');
    expect(page).toContain('holdAsIsCopy ? "no-print"');
    expect(page).toContain('disabled={holdAsIsCopy || (res.code !== "A" && !canMarkAsIs)}');
  });
  it("never copies a conflicting legacy initial to a generated K-208", () => {
    expect(generator).toContain('canMarkConnecticutK208AsIs(verifiedYear) && reportedYears.every(year => year === verifiedYear)');
    expect(generator).toContain('certInitial === "A" || (certInitial && canIssueAsIs) ? certInitial : ""');
  });
});
