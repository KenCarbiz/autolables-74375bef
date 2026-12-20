import { describe, expect, it, vi } from "vitest";
import {
  deliverTargets, dispatchResponse, uniqueRecipients,
  type ClaimResult, type DeliveryDeps, type Recipient, type SendResult, type Target,
} from "../../functions/notify-getready/delivery";

// A stand-in for getready_delivery_claim / _finish with the same rules: one
// sending-or-sent row per department and recipient; failed rows do not block.
function fakeTracking() {
  const rows: { key: string; status: "sending" | "sent" | "failed" }[] = [];
  const keyOf = (t: Target, r: Recipient) => `${t.dept}|${r.email.trim().toLowerCase()}`;
  const claim = vi.fn(async (t: Target, r: Recipient): Promise<ClaimResult> => {
    const key = keyOf(t, r);
    const live = rows.find((x) => x.key === key && x.status !== "failed");
    const hint = `${r.email[0]}***`;
    if (live) return { claimed: false, state: live.status === "sent" ? "already_sent" : "in_flight", recipient_key: `email:${key}`, recipient_hint: hint };
    rows.push({ key, status: "sending" });
    return { claimed: true, state: "claimed", delivery_id: String(rows.length - 1), recipient_key: `email:${key}`, recipient_hint: hint };
  });
  const finish = vi.fn(async (id: string, res: SendResult) => { rows[Number(id)].status = res.ok ? "sent" : "failed"; });
  return { rows, claim, finish };
}

const target = (dept: Target["dept"], emails: string[], label = dept): Target => ({
  dept, label, subject: "s", blurb: "b", instructions: "",
  recipients: emails.map((email) => ({ email, label })),
});

function deps(over: Partial<DeliveryDeps> = {}, send?: (t: Target, r: Recipient) => SendResult) {
  const tracking = fakeTracking();
  const d: DeliveryDeps = {
    claim: tracking.claim,
    finish: tracking.finish,
    send: vi.fn(async (t: Target, r: Recipient) => (send ? send(t, r) : { ok: true, status: 200 })),
    audit: vi.fn(async () => {}),
    ...over,
  };
  return { d, tracking };
}

describe("notify-getready per-recipient delivery", () => {
  it("sends one message per recipient and names each one in the result", async () => {
    const { d } = deps();
    const { records, summaries } = await deliverTargets(
      [target("detail", ["a@x.com", "b@x.com"]), target("vendor", ["v1@x.com"], "Tint Co"), target("vendor", ["v2@x.com"], "Wrap Co")], d);
    expect(d.send).toHaveBeenCalledTimes(4);
    expect(records.map((r) => [r.dept, r.label, r.outcome])).toEqual([
      ["detail", "detail", "sent"], ["detail", "detail", "sent"], ["vendor", "Tint Co", "sent"], ["vendor", "Wrap Co", "sent"],
    ]);
    expect(records.every((r) => r.recipient_id?.startsWith("email:"))).toBe(true);
    expect(summaries.map((s) => s.ok)).toEqual([true, true, true]);
  });

  it("names the vendor that was not reached instead of reporting success for everyone", async () => {
    const { d } = deps({}, (_t, r) => (r.email === "v2@x.com" ? { ok: false, status: 503, error: "down" } : { ok: true, status: 200 }));
    const { records, summaries } = await deliverTargets(
      [target("detail", ["a@x.com"]), target("vendor", ["v1@x.com"], "Tint Co"), target("vendor", ["v2@x.com"], "Wrap Co")], d);
    expect(records.find((r) => r.label === "Wrap Co")).toMatchObject({ outcome: "failed", status: 503 });
    expect(summaries.find((s) => s.label === "Wrap Co")).toMatchObject({ ok: false, failed: 1, last_status: 503 });
    const res = dispatchResponse("att", summaries, records);
    expect(res.status).toBe(200);
    expect((res.body.dispatched as { label: string; ok: boolean }[]).find((t) => t.label === "Wrap Co")?.ok).toBe(false);
  });

  it("a replay of a completed dispatch sends nothing and writes no audit row", async () => {
    const { d } = deps();
    const targets = [target("detail", ["a@x.com"]), target("service", ["s@x.com"])];
    await deliverTargets(targets, d);
    vi.mocked(d.send).mockClear();
    vi.mocked(d.audit).mockClear();
    const again = await deliverTargets(targets, d);
    expect(d.send).not.toHaveBeenCalled();
    expect(d.audit).not.toHaveBeenCalled();
    expect(again.records.map((r) => r.outcome)).toEqual(["already_sent", "already_sent"]);
    const res = dispatchResponse("att2", again.summaries, again.records);
    expect(res).toMatchObject({ status: 200, body: { ok: true, replayed: true } });
  });

  it("a retry re-sends only the recipients that failed", async () => {
    let down = true;
    const { d } = deps({}, (_t, r) => (down && r.email === "b@x.com" ? { ok: false, status: 503 } : { ok: true, status: 200 }));
    const targets = [target("detail", ["a@x.com", "b@x.com"])];
    await deliverTargets(targets, d);
    down = false;
    vi.mocked(d.send).mockClear();
    const retry = await deliverTargets(targets, d);
    expect(vi.mocked(d.send).mock.calls.map(([, r]) => r.email)).toEqual(["b@x.com"]);
    expect(retry.records.map((r) => r.outcome)).toEqual(["already_sent", "sent"]);
  });

  it("sends nothing when the claim cannot be recorded", async () => {
    const { d } = deps({ claim: vi.fn(async () => { throw new Error("relation does not exist"); }) });
    const { records, summaries } = await deliverTargets([target("detail", ["a@x.com"])], d);
    expect(d.send).not.toHaveBeenCalled();
    expect(records[0].outcome).toBe("not_tracked");
    expect(dispatchResponse("att", summaries, records)).toMatchObject({ status: 502, body: { ok: false, error: "tracking_unavailable" } });
  });

  it("leaves a recipient another call is still sending to that call", async () => {
    const { d, tracking } = deps();
    tracking.rows.push({ key: "detail|a@x.com", status: "sending" });
    const { records, summaries } = await deliverTargets([target("detail", ["a@x.com"])], d);
    expect(d.send).not.toHaveBeenCalled();
    expect(records[0].outcome).toBe("in_flight");
    expect(summaries[0].ok).toBe(false);
  });

  it("records a thrown send as failed and still finishes the claim", async () => {
    const { d, tracking } = deps({ send: vi.fn(async () => { throw new Error("network"); }) });
    const { records } = await deliverTargets([target("detail", ["a@x.com"])], d);
    expect(records[0]).toMatchObject({ outcome: "failed", status: null });
    expect(tracking.finish).toHaveBeenCalledWith("0", expect.objectContaining({ ok: false, error: "network" }));
  });

  it("audits each department once per call with the attempted counts", async () => {
    const { d } = deps({}, (_t, r) => (r.email === "b@x.com" ? { ok: false, status: 500 } : { ok: true, status: 200 }));
    await deliverTargets([target("detail", ["a@x.com", "b@x.com"])], d);
    expect(d.audit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(d.audit).mock.calls[0][1]).toMatchObject({ dept: "detail", attempted: 2, sent: 1, failed: 1, ok: true });
  });

  it("drops duplicate and malformed addresses before claiming", () => {
    expect(uniqueRecipients([
      { email: " A@X.com ", label: "d" }, { email: "a@x.com", label: "d" }, { email: "nope", label: "d" }, { email: "b@x.com", label: "d" },
    ]).map((r) => r.email)).toEqual(["a@x.com", "b@x.com"]);
  });

  it("reports no recipient reached as a failure", async () => {
    const { d } = deps({}, () => ({ ok: false, status: 503, error: "mail_transport_disabled" }));
    const { records, summaries } = await deliverTargets([target("detail", ["a@x.com"])], d);
    const res = dispatchResponse("att", summaries, records);
    expect(res).toMatchObject({ status: 502, body: { ok: false, replayed: false } });
    expect(res.body).not.toHaveProperty("error");
  });
});
