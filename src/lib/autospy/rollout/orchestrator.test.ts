import { describe, expect, it } from "vitest";
import { customerSafeView, dailySchedule, memoryCycleStore, reportReadiness, rpcCycleStore, runDailyCycle, type CycleDeps } from "./orchestrator.ts";
import { executeCollection, planCollection } from "./collection.ts";
import { computeMarketPosition, POSITION_POLICY_V1 } from "./marketPosition.ts";
import { VinRegistry } from "./vinRegistry.ts";
import { HealthController, decideFailover, retainForOutage } from "./failover.ts";
import { mockSecondaryAdapter } from "./adapter.ts";
import { fleet, mockInventoryTransport } from "./testTransport.ts";
import { AT, RUN_DAY, adapter, guard, watchlist } from "./testHarness.ts";
import type { NormalizedObservation } from "./types.ts";
import { projectForChannel } from "./sharedProjection.ts";

const sftp = (): NormalizedObservation[] => fleet("900000", 20, { price: 55000 }).map((l, i) => ({
  provider: "sftp_feed", providerListingId: `FEED-${i}`, rooftopId: "RT-0", providerRooftopId: "900000", vin: l.vin, condition: "new", available: true, stock: `S${i}`,
  modelYear: 2027, make: "INFINITI", model: "QX60", trim: "LUXE", drivetrain: "AWD", powertrain: null, body: null, msrpCents: 6_000_000, advertisedCents: 5_500_000 + i,
  mandatoryFeesOutsideCents: 0, dealerAddOnsOutsideCents: 0, conditionalIncentivesEmbeddedCents: 0, destinationIncluded: true, observedAt: AT, fetchedAt: AT, sourceUrl: null,
  fieldSources: { identity: "dealer_feed" }, duplicateCount: 0, duplicateConflict: false,
}));
const WATCH = new Set(["RT-1", "RT-2", "RT-3", "RT-4", "RT-5"]);
const listings = () => [...fleet("900000", 20, { price: 55000 }), ...[1, 2, 3, 4, 5].flatMap((i) => fleet(String(900000 + i), 20, { price: 55000 + i * 100 }))];

function deps(over: { sftpOwn?: NormalizedObservation[]; publishFails?: () => boolean; transport?: ReturnType<typeof mockInventoryTransport>; store?: ReturnType<typeof memoryCycleStore>; worker?: string; g?: ReturnType<typeof guard> } = {}) {
  const t = over.transport ?? mockInventoryTransport(listings());
  const g = over.g ?? guard();
  const store = over.store ?? memoryCycleStore();
  const reg = new VinRegistry({ retentionDays: 365, reuseScope: ["autospy"] });
  const published: string[] = [];
  const d: CycleDeps = {
    store, worker: over.worker ?? "w1", nowMs: Date.parse(AT), rooftopId: "RT-0", businessDate: RUN_DAY, timezone: "America/New_York", asOf: AT, policy: POSITION_POLICY_V1,
    async preflight() {
      const plan = planCollection({ runDay: RUN_DAY, environment: "local", watchlists: [over.sftpOwn ? watchlist(5, { ownInventory: { mode: "sftp", feedHealthy: true } }) : watchlist(5)], adapter: adapter(), expectedListings: { "RT-0": 20, "RT-1": 20, "RT-2": 20, "RT-3": 20, "RT-4": 20, "RT-5": 20 }, alreadyCollected: new Set(), contractRevision: "c1", budgetRevision: "b1", maxPagesPerRun: 2 });
      return { ok: plan.status === "ready", reasons: plan.reasons, plan, ownFeedFresh: true };
    },
    collect: (plan) => executeCollection({ plan, adapter: adapter(), transport: t, guard: g, caller: "autospy-collect", product: "autospy", tenantId: "T1", environment: "local", at: AT, completedPlans: new Set(), chargeRooftopId: "RT-0" }),
    async enrich(receipt) {
      for (const o of receipt.observations) reg.admit({ vin: o.vin, source: o.rooftopId === "RT-0" ? "oem_window_sticker" : "oem_inventory_configuration", decoderRevision: null, observedAt: AT, fields: { modelYear: 2027, make: "INFINITI", model: "QX60", trim: "LUXE", drivetrain: "AWD", packageCodes: ["P1"], totalMsrpCents: 6_000_000 } }, AT);
      return { reused: 0, queued: 0, decoded: receipt.observations.length };
    },
    position(receipt) {
      const own = over.sftpOwn ?? receipt.observations.filter((o) => o.rooftopId === "RT-0");
      for (const o of own) reg.admit({ vin: o.vin, source: "oem_window_sticker", decoderRevision: null, observedAt: AT, fields: { modelYear: 2027, make: "INFINITI", model: "QX60", trim: "LUXE", drivetrain: "AWD", packageCodes: ["P1"], totalMsrpCents: 6_000_000 } }, AT);
      const comp = receipt.observations.filter((o) => o.rooftopId !== "RT-0");
      return computeMarketPosition({ asOf: AT, own: own.map((o) => ({ observation: { ...o, mandatoryFeesOutsideCents: 0, conditionalIncentivesEmbeddedCents: 0, destinationIncluded: true }, config: reg.get(o.vin, "autospy", AT), ageDays: 10 })), competitors: comp.map((o) => ({ observation: { ...o, mandatoryFeesOutsideCents: 0, conditionalIncentivesEmbeddedCents: 0, destinationIncluded: true }, config: reg.get(o.vin, "autospy", AT) })), watchlistRooftopIds: WATCH, sisterRooftopIds: new Set(), crossRooftopVins: new Set(receipt.dedupe?.crossRooftopVins ?? []), coverage: receipt.coverage, policy: POSITION_POLICY_V1 });
    },
    async publish(s) { if (over.publishFails?.()) throw new Error("publish_unavailable"); published.push(s.snapshotId); },
    async report() {},
  };
  return { d, t, g, store, published };
}

describe("daily orchestration", () => {
  it("collects once, enriches, positions, publishes one snapshot, and all internal comparisons make zero extra requests", async () => {
    const { d, t, published } = deps();
    const r = await runDailyCycle(d, new Set(["RT-0", ...WATCH]));
    expect(r.status).toBe("published");
    expect(t.calls).toHaveLength(1);
    expect(published).toHaveLength(1);
    expect(r.snapshot!.quality).toBe("complete");
    expect(r.snapshot!.vins).toHaveLength(20);
    expect(r.snapshot!.vins.every((v) => v.qualifyingVehicles === 100)).toBe(true);
    expect(r.snapshot!.collection.pagesDispatched).toBe(1);
  });

  it("a failed publication resumes from stored evidence without repeating the paid collection", async () => {
    let fail = true;
    const { d, t, g } = deps({ publishFails: () => fail });
    const first = await runDailyCycle(d, new Set(["RT-0", ...WATCH]));
    expect(first).toMatchObject({ status: "halted", haltedAt: "publish" });
    fail = false;
    const second = await runDailyCycle(d, new Set(["RT-0", ...WATCH]));
    expect(second.status).toBe("published");
    expect(second.executed).toEqual(["publish", "report"]);
    expect(t.calls).toHaveLength(1);
    expect(g.ledger.filter((e) => e.state === "settled")).toHaveLength(1);
  });

  it("concurrent and repeated scheduler calls do not dispatch again", async () => {
    const store = memoryCycleStore();
    const t = mockInventoryTransport(listings());
    const g = guard();
    expect(store.claim("cycle:RT-0:2027-01-12", "other-worker", Date.parse(AT), 60_000)).toBe(true);
    const busy = await runDailyCycle(deps({ store, transport: t, g }).d, WATCH);
    expect(busy.status).toBe("busy");
    store.release("cycle:RT-0:2027-01-12", "other-worker");
    await runDailyCycle(deps({ store, transport: t, g }).d, new Set(["RT-0", ...WATCH]));
    const again = await runDailyCycle(deps({ store, transport: t, g }).d, new Set(["RT-0", ...WATCH]));
    expect(again.status).toBe("already_published");
    expect(t.calls).toHaveLength(1);
  });

  it("a provider outage publishes a stale snapshot with own SFTP inventory and no competitive claim", async () => {
    const t = mockInventoryTransport(listings(), { failOnCall: 1, status: 503 });
    const { d } = deps({ transport: t, sftpOwn: sftp() });
    const r = await runDailyCycle(d, new Set(["RT-0", ...WATCH]));
    expect(r.snapshot!.quality).toBe("stale");
    expect(r.snapshot!.vins).toHaveLength(20);
    expect(r.snapshot!.vins.every((v) => v.priceColor === "blue" && v.qualifyingVehicles === 0)).toBe(true);
    expect(t.calls).toHaveLength(1);
  });
});

describe("customer-safe MarketProof projection", () => {
  it("reads the same snapshot and carries no cost, proposal, colour, assignment, note or tenant data", async () => {
    const { d } = deps();
    const r = await runDailyCycle(d, new Set(["RT-0", ...WATCH]));
    const vin = r.snapshot!.vins[0].vin;
    const view = customerSafeView(r.snapshot!, vin, (id) => `Dealer ${id.slice(-1)}`)!;
    expect(view.snapshotId).toBe(r.snapshot!.snapshotId);
    expect(view.comparisons).toHaveLength(100);
    const text = JSON.stringify(view);
    for (const k of ["proposal", "Color", "gross", "cost", "tenant", "assignment", "note", "rooftopId", "api_key", "exclusions"]) expect(text).not.toContain(k);
    expect(view.claim.kind).toBe("lowest");
  });

  it("an incomplete snapshot makes no market claim", async () => {
    const { d } = deps({ transport: mockInventoryTransport(listings(), { failOnCall: 1 }), sftpOwn: sftp() });
    const r = await runDailyCycle(d, new Set(["RT-0", ...WATCH]));
    const s = r.snapshot!;
    expect(customerSafeView(s, s.vins[0].vin, () => "x")!.claim).toEqual({ kind: "unavailable", amountCents: null });
  });
});

describe("failover framework (mocked; no secondary provider purchased)", () => {
  it("circuit opens after repeated failures, half-opens for one probe after cooldown, auth failure opens at once", () => {
    const h = new HealthController({ failureThreshold: 2, cooldownMs: 60_000, maxRetries: 1 });
    h.record("marketcheck", "timeout", AT);
    expect(h.canDispatch("marketcheck", AT).ok).toBe(true);
    h.record("marketcheck", "provider_unavailable", AT);
    expect(h.canDispatch("marketcheck", AT)).toEqual({ ok: false, reason: "circuit_open" });
    const later = new Date(Date.parse(AT) + 61_000).toISOString();
    expect(h.canDispatch("marketcheck", later)).toEqual({ ok: true, probe: true });
    expect(h.canDispatch("marketcheck", later).ok).toBe(false);
    h.record("mock_secondary", "authentication_failure", AT);
    expect(h.canDispatch("mock_secondary", later).ok).toBe(false);
    expect(h.shouldRetry("budget_refused", 0)).toBe(false);
    expect(h.shouldRetry("timeout", 0)).toBe(true);
    expect(h.shouldRetry("timeout", 1)).toBe(false);
  });

  it("fallback fills only the missing rooftops, needs an enabled allowance, and cannot bypass a refusal", () => {
    const sec = mockSecondaryAdapter({ pageMicrousd: 500_000 });
    const coverage = { "RT-1": "complete", "RT-2": "incomplete", "RT-3": "incomplete" } as const;
    const any = () => true;
    expect(decideFailover({ coverage, primaryRefusal: null, candidates: [{ adapter: sec, enabled: true, allowanceMicrousd: 0 }], rooftopsSupported: any })).toMatchObject({ kind: "refused", reason: "fallback_allowance" });
    expect(decideFailover({ coverage, primaryRefusal: null, candidates: [{ adapter: sec, enabled: false, allowanceMicrousd: 9_000_000 }], rooftopsSupported: any })).toMatchObject({ kind: "refused", reason: "no_enabled_fallback" });
    expect(decideFailover({ coverage, primaryRefusal: "budget_refused", candidates: [{ adapter: sec, enabled: true, allowanceMicrousd: 9_000_000 }], rooftopsSupported: any })).toMatchObject({ kind: "refused", reason: "primary_budget_refused_cannot_be_bypassed" });
    expect(decideFailover({ coverage, primaryRefusal: null, candidates: [{ adapter: sec, enabled: true, allowanceMicrousd: 9_000_000 }], rooftopsSupported: any })).toEqual({ kind: "fallback", provider: "mock_secondary", rooftops: ["RT-2", "RT-3"], maxExposureMicrousd: 500_000 });
    expect(decideFailover({ coverage: { "RT-1": "complete" }, primaryRefusal: null, candidates: [], rooftopsSupported: any })).toEqual({ kind: "none_needed" });
  });

  it("retained observations keep their original timestamps for uncovered rooftops only", () => {
    const o = (rooftopId: string, observedAt: string) => ({ rooftopId, observedAt, vin: "JN8AZ2NE0R9000001" }) as NormalizedObservation;
    const r = retainForOutage([o("RT-1", AT)], [o("RT-1", "2027-01-11T09:00:00Z"), o("RT-2", "2027-01-11T09:00:00Z")], { "RT-1": "complete", "RT-2": "incomplete" });
    expect(r.retainedRooftops).toEqual(["RT-2"]);
    expect(r.retained[0].observedAt).toBe("2027-01-11T09:00:00Z");
  });
});

describe("cadence", () => {
  it("4:30 AM preflight and 7:00 AM target follow the rooftop's zone across daylight saving", () => {
    expect(dailySchedule("2027-01-12", "America/New_York")).toEqual({ preflightAt: "2027-01-12T09:30:00.000Z", reportTargetAt: "2027-01-12T12:00:00.000Z" });
    expect(dailySchedule("2027-07-12", "America/New_York")).toEqual({ preflightAt: "2027-07-12T08:30:00.000Z", reportTargetAt: "2027-07-12T11:00:00.000Z" });
    expect(dailySchedule("2027-03-14", "America/Los_Angeles").reportTargetAt).toBe("2027-03-14T14:00:00.000Z");
  });

  it("a report waits for fresh provider data and says it is late instead of buying stale inventory", () => {
    expect(reportReadiness(null, "2027-01-12", "America/New_York", "2027-01-12T12:30:00.000Z").state).toBe("late_waiting_for_provider");
    expect(reportReadiness("2027-01-12T06:00:00Z", "2027-01-12", "America/New_York", "2027-01-12T11:00:00.000Z").state).toBe("on_time");
  });

  it("runs on the durable RPC store and does not dispatch again after a restart", async () => {
    const mem = memoryCycleStore();
    const rpc = async (name: string, a: Record<string, unknown>) => {
      const map: Record<string, () => unknown> = {
        autospy_rollout_cycle_claim: () => mem.claim(a.p_cycle_id as string, a.p_worker as string, Date.parse(a.p_now as string), a.p_lease_ms as number),
        autospy_rollout_cycle_release: () => mem.release(a.p_cycle_id as string, a.p_worker as string),
        autospy_rollout_cycle_get_step: () => mem.getStep(a.p_cycle_id as string, a.p_step as never) ?? null,
        autospy_rollout_cycle_put_step: () => mem.putStep({ cycleId: a.p_cycle_id as string, step: a.p_step as never, status: a.p_status as never, output: a.p_output, error: a.p_error as string | null, attempts: a.p_attempts as number }),
        autospy_rollout_snapshot_put: () => mem.putSnapshot(a.p_body as never),
        autospy_rollout_snapshot_get: () => mem.getSnapshot(a.p_snapshot_id as string) ?? null,
      };
      return { data: JSON.parse(JSON.stringify(map[name]() ?? null)), error: null };
    };
    const t = mockInventoryTransport(listings());
    const g = guard();
    const store = rpcCycleStore(rpc);
    const first = await runDailyCycle({ ...deps({ transport: t, g }).d, store }, new Set(["RT-0", ...WATCH]));
    expect(first.status).toBe("published");
    const again = await runDailyCycle({ ...deps({ transport: t, g }).d, store: rpcCycleStore(rpc), worker: "restarted" }, new Set(["RT-0", ...WATCH]));
    expect(again.status).toBe("already_published");
    expect(t.calls).toHaveLength(1);
  });

  it("a store error stops the cycle instead of passing silently", async () => {
    const store = rpcCycleStore(async () => ({ data: null, error: { message: "permission denied" } }));
    await expect(runDailyCycle({ ...deps().d, store }, WATCH)).rejects.toThrow(/permission denied/);
  });

  it("every customer channel reads one snapshot and hides it unless licensed, complete and fresh", async () => {
    const { d } = deps();
    const r = await runDailyCycle(d, new Set(["RT-0", ...WATCH]));
    const s = r.snapshot!, vin = s.vins[0].vin, labelFor = (id: string) => `Dealer ${id.slice(-1)}`;
    const ok = { customerDisplay: "permitted" as const, now: s.asOf, labelFor };
    const room = projectForChannel(s, vin, "customer_room", ok), proof = projectForChannel(s, vin, "marketproof", ok), pass = projectForChannel(s, vin, "marketpass", ok);
    expect(room.show && proof.show && pass.show).toBe(true);
    if (room.show && "view" in room && proof.show && "view" in proof) expect(room.view).toEqual(proof.view);
    if (pass.show && "badge" in pass) expect(pass.badge.snapshotId).toBe(s.snapshotId);
    expect(projectForChannel(s, vin, "marketproof", { ...ok, customerDisplay: "unknown" })).toMatchObject({ show: false, reason: "display_not_licensed" });
    expect(projectForChannel(s, vin, "marketpass", { ...ok, now: new Date(Date.parse(s.asOf) + 37 * 3_600_000).toISOString() })).toMatchObject({ show: false, reason: "snapshot_too_old" });
    expect(projectForChannel({ ...s, quality: "partial" }, vin, "customer_room", ok)).toMatchObject({ show: false, reason: "snapshot_incomplete" });
  });
});
