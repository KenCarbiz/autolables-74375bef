import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { contractProblems, handleOwnershipIngest, statusFor, type OwnershipEvent } from "../../functions/autofilm-ownership-ingest/ingest";

const SECRET = "test-secret";
const NOW = 1_796_600_000;
const sign = (body: string, t = NOW, secret = SECRET) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;

const sale: OwnershipEvent = {
  event_id: "sale.recorded:5a1e0000-0000-4000-8000-000000000001", event_type: "sale.recorded",
  tenant_id: "a0000000-0000-4000-8000-000000000001", rooftop_id: "f0000000-0000-4000-8000-000000000001",
  sale_ref: "5a1e0000-0000-4000-8000-000000000001", customer_ref: "c0000000-0000-4000-8000-000000000001",
  vin: "5N1AL1F83VC332076", revision: 1, sold_at: "2026-12-06T15:00:00Z", delivered_at: null,
};
const delivery: OwnershipEvent = { ...sale, event_id: "delivery.confirmed:5a1e0000-0000-4000-8000-000000000001", event_type: "delivery.confirmed", revision: 2, delivered_at: "2026-12-07T15:00:00Z" };

function deps(reply: { data?: unknown; error?: { message: string } | null } = { data: { status: "applied" } }) {
  const calls: OwnershipEvent[] = [];
  return {
    calls,
    d: { secret: SECRET, enabled: true, nowSeconds: () => NOW, rpc: async (e: OwnershipEvent) => { calls.push(e); return { data: reply.data ?? null, error: reply.error ?? null }; } },
  };
}

describe("autofilm-ownership-ingest", () => {
  it("accepts a correctly signed delivery and passes only contract fields to the database", async () => {
    const body = JSON.stringify(delivery);
    const { d, calls } = deps({ data: { status: "applied", ownership_state: "retired_to_ownership" } });
    const r = await handleOwnershipIngest("POST", sign(body), body, d);
    expect(r.status).toBe(200);
    expect(r.body.ownership_state).toBe("retired_to_ownership");
    expect(calls).toEqual([delivery]);
  });

  it("refuses when switched off, unconfigured, unsigned, stale or tampered, before reading the body", async () => {
    const body = JSON.stringify(sale);
    const off = deps();
    expect((await handleOwnershipIngest("POST", sign(body), body, { ...off.d, enabled: false })).status).toBe(503);
    expect((await handleOwnershipIngest("POST", sign(body), body, { ...off.d, secret: undefined })).status).toBe(503);
    expect((await handleOwnershipIngest("POST", null, body, off.d)).status).toBe(401);
    expect((await handleOwnershipIngest("POST", sign(body, NOW - 301), body, off.d)).status).toBe(401);
    expect((await handleOwnershipIngest("POST", sign(body, NOW, "other"), body, off.d)).status).toBe(401);
    expect((await handleOwnershipIngest("POST", sign(body), body.replace("2026-12-06", "2026-12-05"), off.d)).status).toBe(401);
    expect((await handleOwnershipIngest("GET", sign(body), body, off.d)).status).toBe(405);
    expect(off.calls).toHaveLength(0);
  });

  it("refuses a pending sale dressed as a delivery and any field outside the contract", () => {
    expect(contractProblems({ ...delivery, delivered_at: null })).toContain("delivered_at_required");
    expect(contractProblems({ ...sale, delivered_at: "2026-12-07T15:00:00Z" })).toContain("delivered_at_on_sale");
    expect(contractProblems({ ...delivery, delivered_at: "2026-12-05T15:00:00Z" })).toContain("delivered_before_sold");
    expect(contractProblems({ ...sale, customer_name: "Pat Buyer" })).toContain("unexpected_key:customer_name");
    expect(contractProblems({ ...sale, vin: "BADVIN" })).toContain("vin_invalid");
    expect(contractProblems(sale as unknown as Record<string, unknown>)).toEqual([]);
  });

  it("maps each receipt to whether AutoFilm should retry", () => {
    expect(statusFor({ status: "applied" })).toBe(200);
    expect(statusFor({ status: "already" })).toBe(200);
    expect(statusFor({ status: "unmatched" })).toBe(409);
    expect(statusFor({ status: "held" })).toBe(503);
    expect(statusFor({ status: "conflict" })).toBe(422);
    expect(statusFor({ status: "rejected", code: "connection_not_enabled" })).toBe(403);
    expect(statusFor({ status: "rejected", code: "malformed" })).toBe(422);
    expect(statusFor({})).toBe(503);
  });

  it("answers 503 when the database call fails, so a failed write is never read as done", async () => {
    const body = JSON.stringify(sale);
    const { d } = deps({ error: { message: "boom" } });
    expect((await handleOwnershipIngest("POST", sign(body), body, d)).status).toBe(503);
  });
});
