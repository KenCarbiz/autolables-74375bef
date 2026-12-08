import { describe, expect, it } from "vitest";
import { activityCsv } from "./ActivityView";

describe("activity CSV export", () => {
  it("prefixes cells that a spreadsheet would run as a formula", () => {
    const csv = activityCsv([
      { created_at: "2026-12-07T00:00:00Z", action: "=HYPERLINK(\"http://x\",\"y\")", entity_type: "+1", entity_id: "@cmd", details: {} },
    ] as never);
    const row = csv.split("\n")[1];
    expect(row).toContain("\"'=HYPERLINK(\"\"http://x\"\",\"\"y\"\")\"");
    expect(row).toContain("\"'+1\"");
    expect(row).toContain("\"'@cmd\"");
  });
});
