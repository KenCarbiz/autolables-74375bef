import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// notify-getready runs on Deno and has no harness here, so its audit contract
// is pinned against the source the journey's dispatch record reads.
const src = readFileSync(resolve(__dirname, "../../../supabase/functions/notify-getready/index.ts"), "utf8");

describe("notify-getready audit rows", () => {
  it("records a failed send as getready_dispatch_failed, not silence", () => {
    expect(src).toMatch(/action: ok \? "getready_dispatched" : "getready_dispatch_failed"/);
  });

  it("writes the audit row outside the success branch, with one attempt id per call", () => {
    const loop = src.slice(src.indexOf("for (const t of targets)"));
    expect(loop.indexOf("if (ok) anySent = true;")).toBeGreaterThan(-1);
    expect(loop.indexOf("if (ok) anySent = true;")).toBeLessThan(loop.indexOf('from("audit_log").insert'));
    expect(src.match(/attempt_id: attemptId/g)?.length).toBe(2);
    expect(src).toMatch(/const attemptId = crypto\.randomUUID\(\);/);
  });
});
