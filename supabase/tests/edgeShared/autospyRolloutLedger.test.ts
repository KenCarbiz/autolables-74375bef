// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ledgerDispatch, ledgerEnforced, productionLedgerReady, ledgerRequestId, ledgerReserve, ledgerSettle, type LedgerRpc } from "../../functions/autospy-jobs/rolloutLedger.ts";

function rpcOf(replies: Record<string, { data: unknown; error?: unknown }>) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const rpc: LedgerRpc = async (name, args) => { calls.push({ name, args }); const r = replies[name]; return { data: r?.data ?? null, error: r?.error ?? null }; };
  return { rpc, calls };
}
const req = { requestId: "autospy:d1:/v2/dealerships/inventory?rows=1500", tenantId: "T1", rooftopId: "R1", path: "/v2/dealerships/inventory", runId: "d1" };

describe("AutoSpy spend ledger client", () => {
  it("is off unless the switch says enforce", () => {
    expect(ledgerEnforced(() => undefined)).toBe(false);
    expect(ledgerEnforced(() => "true")).toBe(false);
    expect(ledgerEnforced(() => " Enforce ")).toBe(true);
  });

  it("requires the enforcement switch and a non-sandbox key for production", () => {
    expect(productionLedgerReady(() => undefined, "example-live")).toBe(false);
    expect(productionLedgerReady(() => "true", "example-live")).toBe(false);
    expect(productionLedgerReady(() => "enforce", "")).toBe(false);
    expect(productionLedgerReady(() => "enforce", "mc_test_example")).toBe(false);
    expect(productionLedgerReady(() => "enforce", "example-live")).toBe(true);
  });

  it("builds a stable request id without the api key", () => {
    const a = ledgerRequestId("d1", "/v2/dealerships/inventory", { start: "0", rows: "1500", api_key: "secret" });
    expect(a).toBe(ledgerRequestId("d1", "/v2/dealerships/inventory", { rows: "1500", start: "0" }));
    expect(a).not.toContain("secret");
    expect(ledgerRequestId("d1", "/x", { q: "y".repeat(500) }).length).toBe(200);
  });

  it("reserves as a production syndication page and returns the reserved amount", async () => {
    const { rpc, calls } = rpcOf({ autospy_rollout_reserve: { data: { granted: true, replay: false, state: "reserved", reserved_microusd: 1000000 } } });
    expect(await ledgerReserve(rpc, req)).toEqual({ requestId: req.requestId, microusd: 1000000 });
    expect(calls[0].args).toMatchObject({ p_caller: "autospy-collect", p_environment: "production", p_product: "autospy", p_category: "syndication", p_units: 1, p_rooftop_id: "R1" });
  });

  it("refuses a refusal, an error, or a replay of a request already sent", async () => {
    expect(await ledgerReserve(rpcOf({ autospy_rollout_reserve: { data: { granted: false, reason: "release_closed" } } }).rpc, req)).toBeNull();
    expect(await ledgerReserve(rpcOf({ autospy_rollout_reserve: { data: null, error: { message: "x" } } }).rpc, req)).toBeNull();
    expect(await ledgerReserve(rpcOf({ autospy_rollout_reserve: { data: { granted: true, replay: true, state: "settled", reserved_microusd: 1000000 } } }).rpc, req)).toBeNull();
    expect(await ledgerReserve(rpcOf({ autospy_rollout_reserve: { data: { granted: true, replay: true, state: "reserved", reserved_microusd: 1000000 } } }).rpc, req)).toBeNull();
  });

  it("dispatches only on an explicit true and settles at the reserved amount", async () => {
    const t = { requestId: "r", microusd: 1000000 };
    expect(await ledgerDispatch(rpcOf({ autospy_rollout_dispatch: { data: false } }).rpc, t)).toBe(false);
    expect(await ledgerDispatch(rpcOf({ autospy_rollout_dispatch: { data: true } }).rpc, t)).toBe(true);
    const s = rpcOf({});
    await ledgerSettle(s.rpc, t, "answered");
    await ledgerSettle(s.rpc, t, "no_answer");
    expect(s.calls.map((c) => [c.args.p_outcome, c.args.p_charged_microusd])).toEqual([["answered", 1000000], ["no_answer", null]]);
    await expect(ledgerSettle(async () => { throw new Error("down"); }, t, "answered")).resolves.toBeUndefined();
  });
});
