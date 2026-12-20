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

  it("writes one audit row per department, failed or sent, with one attempt id per call", () => {
    expect(src.match(/crypto\.randomUUID\(\)/g)?.length).toBe(1);
    expect(src).toMatch(/const attemptId = crypto\.randomUUID\(\);/);
    expect(src.match(/\battempt_id: attemptId/g)?.length).toBe(2);
    expect(src).toMatch(/const ok = sum\.sent > 0;/);
  });

  it("claims and finishes every recipient through the delivery record, one message each", () => {
    expect(src).toMatch(/deliverTargets\(targets, \{/);
    expect(src).toMatch(/admin\.rpc\("getready_delivery_claim", \{[^}]*p_attempt_id: attemptId/);
    expect(src).toMatch(/admin\.rpc\("getready_delivery_finish"/);
    expect(src).toMatch(/to: \[r\.email\]/);
    expect(src).not.toMatch(/to: t\.recipients/);
    expect(src.match(/functions\/v1\/send-email/g)?.length).toBe(1);
  });
});
