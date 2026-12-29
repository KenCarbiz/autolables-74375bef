import { describe, expect, it, vi } from "vitest";
import { classifyEngagementReply, createEngagementSender, type SenderEnv } from "./engagementSender";

describe("classifyEngagementReply", () => {
  it("counts only a body that says the event was kept as stored", () => {
    expect(classifyEngagementReply(200, { ok: true, event_stored: true }).outcome).toBe("stored");
    expect(classifyEngagementReply(200, { ok: true, inserted: 0 }).outcome).toBe("unknown");
    expect(classifyEngagementReply(200, { ok: true, inserted: 3 }).outcome).toBe("unknown");
    expect(classifyEngagementReply(200, null).outcome).toBe("unknown");
  });
  it("never reads event_stored:false as stored", () => {
    expect(classifyEngagementReply(200, { ok: true, event_stored: false, outcome: "partial" })).toEqual({ outcome: "partial", retry: false });
    expect(classifyEngagementReply(200, { ok: true, event_stored: false, retry: true }).retry).toBe(true);
  });
  it("separates duplicate, suppressed, rejected and retryable", () => {
    expect(classifyEngagementReply(200, { ok: true, duplicate: true, event_stored: true }).outcome).toBe("duplicate_confirmed");
    expect(classifyEngagementReply(200, { ok: true, suppressed: true, event_stored: false }).outcome).toBe("suppressed_by_policy");
    expect(classifyEngagementReply(422, { ok: false }).outcome).toBe("rejected");
    expect(classifyEngagementReply(503, {})).toEqual({ outcome: "retryable_failure", retry: true });
    expect(classifyEngagementReply(429, {})).toEqual({ outcome: "retryable_failure", retry: true });
  });
});

const harness = (replies: Array<{ status: number; body?: unknown } | Error>, hidden = false, beacon: boolean | null = true) => {
  const timers: Array<() => void> = [];
  const bodies: string[] = [];
  const fetchMock = vi.fn(async (_u: string, init: RequestInit) => {
    bodies.push(String(init.body));
    const r = replies.shift() ?? { status: 200, body: { ok: true, event_stored: true } };
    if (r instanceof Error) throw r;
    return { status: r.status, json: async () => r.body };
  });
  const beaconMock = vi.fn(() => true);
  const env: SenderEnv = {
    fetch: fetchMock, beacon: beacon === null ? null : beaconMock, hidden: () => hidden,
    later: (fn) => { timers.push(fn); return 0; },
  };
  return { env, fetchMock, beaconMock, timers, bodies };
};
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("createEngagementSender", () => {
  it("reports a beacon as queued and unconfirmed, never stored", async () => {
    const h = harness([], true);
    const s = createEngagementSender(h.env);
    expect(await s.send("u", "{}")).toBe("queued_unconfirmed");
    expect(s.stats.stored).toBe(0);
    expect(s.stats.queued_unconfirmed).toBe(1);
    expect(h.fetchMock).not.toHaveBeenCalled();
  });
  it("falls back to fetch when the beacon queue refuses", async () => {
    const h = harness([], true);
    h.beaconMock.mockReturnValue(false as never);
    const s = createEngagementSender(h.env);
    expect(await s.send("u", "{}")).toBe("stored");
  });
  it("resends a retryable failure with the identical body and counts the final outcome once", async () => {
    const h = harness([{ status: 503, body: {} }, new Error("net"), { status: 200, body: { ok: true, event_stored: true } }]);
    const s = createEngagementSender(h.env);
    expect(await s.send("u", '{"event":{"event_id":"E1"}}')).toBe("retryable_failure");
    h.timers.shift()!(); await flush();
    h.timers.shift()!(); await flush();
    expect(new Set(h.bodies).size).toBe(1);
    expect(s.stats.stored).toBe(1);
    expect(s.stats.retryable_failure).toBe(0);
    expect(s.stats.resent).toBe(2);
  });
  it("gives up after the last delay and counts a retryable failure", async () => {
    const h = harness([{ status: 503 }, { status: 503 }, { status: 503 }, { status: 503 }]);
    const s = createEngagementSender(h.env);
    await s.send("u", "{}");
    for (let i = 0; i < 3; i++) { h.timers.shift()!(); await flush(); }
    expect(s.stats.retryable_failure).toBe(1);
    expect(h.timers.length).toBe(0);
  });
  it("does not retry a refusal", async () => {
    const h = harness([{ status: 422, body: { ok: false } }]);
    const s = createEngagementSender(h.env);
    expect(await s.send("u", "{}")).toBe("rejected");
    expect(h.timers.length).toBe(0);
  });
  it("does not count a 2xx with an unreadable reply as stored", async () => {
    const h = harness([{ status: 200, body: { ok: true, inserted: 0 } }]);
    const s = createEngagementSender(h.env);
    expect(await s.send("u", "{}")).toBe("unknown");
    expect(s.stats.stored).toBe(0);
  });
});
