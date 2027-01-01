// @vitest-environment node
import { describe, expect, it } from "vitest";
import { canonicalInventoryParams, cycleCollectionSelected, cycleCollectionWindowOpen, cycleRequested, ledgerDispatch, ledgerEnforced, productionLedgerReady, ledgerRequestId, ledgerReserve, ledgerSettle, type LedgerRpc } from "../../functions/autospy-jobs/rolloutLedger.ts";

function rpcOf(replies: Record<string, { data: unknown; error?: unknown }>) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const rpc: LedgerRpc = async (name, args) => { calls.push({ name, args }); const r = replies[name]; return { data: r?.data ?? null, error: r?.error ?? null }; };
  return { rpc, calls };
}
const req = { day: "2026-12-31", params: { rows: "1500", start: "0", mc_rooftop_id: "9002,9001" }, tenantId: "T1", rooftopId: "R1", path: "/v2/dealerships/inventory", runId: "d1" };
const idFor = (r = req) => ledgerRequestId(r.day, r.tenantId, r.rooftopId, r.path, r.params);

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

  it("uses a full canonical hash, independent of invocation and parameter order", async () => {
    const a = await idFor();
    expect(a).toBe(await idFor({ ...req, runId: "scheduled-other", params: { start: "0", mc_rooftop_id: "9001,9002", rows: "1500" } }));
    expect(await ledgerRequestId(req.day, req.tenantId, req.rooftopId, req.path, { ...req.params, API_KEY: "secret" })).toBe(a);
    expect(a).toMatch(/^autospy:page:v1:[0-9a-f]{64}$/);
    expect(await idFor({ ...req, day: "2027-01-01" })).not.toBe(a);
    expect(await idFor({ ...req, rooftopId: "R2" })).not.toBe(a);
    expect(await idFor({ ...req, tenantId: "T2" })).not.toBe(a);
    const long = "y".repeat(500);
    expect(await ledgerRequestId(req.day, req.tenantId, req.rooftopId, req.path, { q: long, start: "0" })).not.toBe(
      await ledgerRequestId(req.day, req.tenantId, req.rooftopId, req.path, { q: long, start: "1500" }));
    expect(canonicalInventoryParams({ ...req.params, api_key: "secret" })).toEqual({ mc_rooftop_id: "9001,9002", rows: "1500", start: "0" });
  });

  it("reserves as a production syndication page and returns the reserved amount", async () => {
    const { rpc, calls } = rpcOf({ autospy_rollout_reserve_approved: { data: { granted: true, replay: false, state: "reserved", reserved_microusd: 1000000 } } });
    expect(await ledgerReserve(rpc, req)).toEqual({ requestId: await idFor(), microusd: 1000000 });
    expect(calls[0].name).toBe("autospy_rollout_reserve_approved");
    expect(calls[0].args).toMatchObject({ p_caller: "autospy-collect", p_environment: "production", p_product: "autospy", p_category: "syndication", p_units: 1, p_rooftop_id: "R1" });
  });

  it("refuses a refusal, an error, or a replay of a request already sent", async () => {
    expect(await ledgerReserve(rpcOf({ autospy_rollout_reserve_approved: { data: { granted: false, reason: "release_closed" } } }).rpc, req)).toBeNull();
    expect(await ledgerReserve(rpcOf({ autospy_rollout_reserve_approved: { data: null, error: { message: "x" } } }).rpc, req)).toBeNull();
    expect(await ledgerReserve(rpcOf({ autospy_rollout_reserve_approved: { data: { granted: true, replay: true, state: "settled", reserved_microusd: 1000000 } } }).rpc, req)).toBeNull();
    expect(await ledgerReserve(rpcOf({ autospy_rollout_reserve_approved: { data: { granted: true, replay: true, state: "reserved", reserved_microusd: 1000000 } } }).rpc, req)).toBeNull();
  });

  it("refuses an absent approved RPC, an underfunded reservation, or a non-inventory endpoint", async () => {
    const legacy = rpcOf({ autospy_rollout_reserve: { data: { granted: true, replay: false, state: "reserved", reserved_microusd: 1000000 } } });
    expect(await ledgerReserve(legacy.rpc, req)).toBeNull();
    expect(legacy.calls.map(c => c.name)).toEqual(["autospy_rollout_reserve_approved"]);
    const grant = rpcOf({ autospy_rollout_reserve_approved: { data: { granted: true, replay: false, state: "reserved", reserved_microusd: 1000000 } } });
    expect(await ledgerReserve(grant.rpc, { ...req, estimateMicrousd: 1100000 })).toBeNull();
    expect(grant.calls[0].args.p_estimate_microusd).toBe(1100000);
    expect(await ledgerReserve(grant.rpc, { ...req, path: "/v2/unknown" })).toBeNull();
    expect(await ledgerReserve(grant.rpc, { ...req, estimateMicrousd: -1 })).toBeNull();
    expect(grant.calls).toHaveLength(1);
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

describe("exclusive AutoSpy cycle selection", () => {
  const flags: Record<string,string> = { AUTOSPY_CYCLE_ENABLED:"true",AUTOSPY_RELEASE_ENABLED:"true",
    AUTOSPY_CYCLE_PROVIDER_CERTIFIED:"true",AUTOSPY_CYCLE_PAID_CALLS_ENABLED:"true" };
  it("is held by default and requires explicit cycle certification", () => {
    expect(cycleRequested(() => undefined)).toBe(false);
    expect(cycleCollectionSelected(() => undefined)).toBe(false);
    for (const key of Object.keys(flags)) expect(cycleCollectionSelected(k => k === key ? undefined : flags[k])).toBe(false);
    expect(cycleCollectionSelected(k => flags[k])).toBe(true);
  });
  it("blocks ambiguous legacy switches", () => {
    for (const key of ["AUTOSPY_COLLECTION_ENABLED","AUTOSPY_V2_COLLECTION_ENABLED"])
      expect(cycleCollectionSelected(k => k === key ? "true" : flags[k])).toBe(false);
  });
});

describe("Hartford paid collection window", () => {
  it.each(["2027-01-01","2027-07-01"])("holds preflight and opens at 11:30 UTC on %s", day => {
    expect(cycleCollectionWindowOpen(new Date(day+"T08:30:00Z"),day)).toBe(false);
    expect(cycleCollectionWindowOpen(new Date(day+"T09:30:00Z"),day)).toBe(false);
    expect(cycleCollectionWindowOpen(new Date(day+"T11:29:59Z"),day)).toBe(false);
    expect(cycleCollectionWindowOpen(new Date(day+"T11:30:00Z"),day)).toBe(true);
  });
  it("refuses mismatched business days and invalid input", () => {
    expect(cycleCollectionWindowOpen(new Date("2027-01-02T01:00:00Z"),"2027-01-01")).toBe(false);
    expect(cycleCollectionWindowOpen(new Date("2027-01-01T12:00:00Z"),"2027-01-02")).toBe(false);
    expect(cycleCollectionWindowOpen(new Date("invalid"),"2027-01-01")).toBe(false);
    expect(cycleCollectionWindowOpen(new Date(),"bad")).toBe(false);
  });
});
