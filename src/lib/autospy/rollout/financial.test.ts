import { describe, expect, it } from "vitest";
import { forecastMonth, notifierFor, thresholdAmounts, type ReserveRequest } from "./spendGuard.ts";
import { hostAllowed, redact, resolveProviderEndpoint } from "./environment.ts";
import { subscriptionEconomics, STANDARD_FIXTURE } from "./economics.ts";
import { readQuotaHeaders } from "../../../../supabase/functions/_shared/marketcheck/responseSemantics.ts";
import { AT, guard } from "./testHarness.ts";

let seq = 0;
const req = (over: Partial<ReserveRequest> = {}): ReserveRequest => ({
  requestId: `r-${++seq}`, caller: "autospy-collect", environment: "local", product: "autospy", tenantId: "T1", rooftopId: "RT-0",
  endpoint: "/v2/dealerships/inventory", category: "syndication", runId: "run-1", units: 1, priority: "scheduled", at: AT, ...over,
});

describe("zero dispatch when configuration is missing or closed", () => {
  it("unknown rate, missing budget, closed release and emergency stop all refuse", () => {
    expect(guard().reserve(req({ endpoint: "/v2/unknown" }))).toEqual({ granted: false, reason: "unknown_rate" });
    expect(guard({ ceilings: { product: {} } }).reserve(req())).toEqual({ granted: false, reason: "product_ceiling_unconfigured" });
    expect(guard({ ceilings: { category: {} } }).reserve(req())).toEqual({ granted: false, reason: "category_ceiling_unconfigured" });
    expect(guard({ controls: { releaseEnabled: false } }).reserve(req())).toEqual({ granted: false, reason: "release_closed" });
    expect(guard({ controls: { emergencyStop: true } }).reserve(req())).toEqual({ granted: false, reason: "emergency_stop" });
    expect(guard().reserve(req({ caller: "browser" }))).toEqual({ granted: false, reason: "caller_not_authorized" });
    expect(guard().reserve(req({ rooftopId: "OTHER" }))).toEqual({ granted: false, reason: "not_entitled" });
  });

  it("emergency shutdown between reservation and dispatch blocks the dispatch; in-flight stays accounted", () => {
    const g = guard();
    const a = g.reserve(req({ requestId: "inflight" }));
    expect(a.granted && g.dispatch("inflight")).toBe(true);
    const b = g.reserve(req({ requestId: "queued", category: "recurring_enrichment", endpoint: "/v2/decode/car/neovin/specs" }));
    expect(b.granted).toBe(true);
    g.stop(AT);
    expect(g.dispatch("queued")).toBe(false);
    expect(g.reserve(req()).granted).toBe(false);
    expect(g.ledger.find((e) => e.requestId === "inflight")!.state).toBe("dispatched");
    expect(g.usage(AT).reservedMicrousd).toBe(1_000_000);
    expect([...g.alerts.values()].some((x) => x.kind === "emergency_shutdown")).toBe(true);
  });

  it("production traffic from a development caller is refused and alerted", () => {
    const g = guard({ controls: { environment: "production" } });
    expect(g.reserve(req({ environment: "local" }))).toEqual({ granted: false, reason: "environment_mismatch" });
    expect([...g.alerts.values()][0].kind).toBe("environment_mismatch");
  });
});

describe("hard ceilings", () => {
  it("concurrent attempts on the final dollar cannot overrun", () => {
    const g = guard({ ceilings: { category: { recurring_enrichment: 1_000_000 }, maxConcurrentReservedMicrousd: 50_000_000 } });
    const results = Array.from({ length: 20 }, () => g.reserve(req({ endpoint: "/v2/decode/car/neovin/specs", category: "recurring_enrichment" })));
    expect(results.filter((r) => r.granted)).toHaveLength(12);
    expect(g.usage(AT).monthMicrousd).toBe(960_000);
    expect(results.filter((r) => !r.granted).every((r) => !r.granted && r.reason === "category_ceiling")).toBe(true);
  });

  it("product, rooftop, account, run, endpoint and page ceilings each refuse", () => {
    expect(guard({ ceilings: { product: { autospy: 500_000 } } }).reserve(req())).toMatchObject({ reason: "product_ceiling" });
    expect(guard({ ceilings: { rooftop: { "RT-0": 500_000 } } }).reserve(req())).toMatchObject({ reason: "rooftop_ceiling" });
    expect(guard({ ceilings: { accountMonthlyMicrousd: 500_000 } }).reserve(req())).toMatchObject({ reason: "account_monthly_ceiling" });
    expect(guard({ ceilings: { accountDailyMicrousd: 500_000 } }).reserve(req())).toMatchObject({ reason: "account_daily_ceiling" });
    expect(guard({ ceilings: { runMicrousd: 500_000 } }).reserve(req())).toMatchObject({ reason: "run_ceiling" });
    expect(guard({ ceilings: { endpoint: { "/v2/dealerships/inventory": 500_000 } } }).reserve(req())).toMatchObject({ reason: "endpoint_ceiling" });
    expect(guard({ ceilings: { accountMonthlyCalls: 0 } }).reserve(req())).toMatchObject({ reason: "account_call_ceiling" });
    const g = guard();
    expect(g.reserve(req({ runId: "a" })).granted && g.reserve(req({ runId: "b" })).granted).toBe(true);
    expect(g.reserve(req({ runId: "c" }))).toMatchObject({ reason: "page_ceiling" });
  });

  it("an underestimated charge is reserved conservatively; a larger charge raises variance", () => {
    const g = guard();
    const r = g.reserve(req({ requestId: "under", estimateMicrousd: 1 }));
    expect(r.granted && r.entry.reservedMicrousd).toBe(1_000_000);
    g.dispatch("under");
    g.settle("under", { kind: "answered", chargedMicrousd: 1_200_000 }, AT);
    expect([...g.alerts.values()].some((a) => a.kind === "invoice_variance")).toBe(true);
  });

  it("a timeout keeps the exposure as billing-uncertain until an evidenced reconciliation", () => {
    const g = guard();
    g.reserve(req({ requestId: "t" })); g.dispatch("t");
    expect(g.settle("t", { kind: "no_answer" }, AT)).toBe("billing_uncertain");
    expect(g.usage(AT).uncertainMicrousd).toBe(1_000_000);
    expect(g.reconcile("t", 0, "")).toBe(false);
    expect(g.reconcile("t", 1_000_000, "INV-2027-01")).toBe(true);
    expect(g.usage(AT).uncertainMicrousd).toBe(0);
  });

  it("a duplicate retry replays the reservation and creates no new charge", () => {
    const g = guard();
    g.reserve(req({ requestId: "same" }));
    const again = g.reserve(req({ requestId: "same" }));
    expect(again).toMatchObject({ granted: true, replay: true });
    expect(g.ledger.filter((e) => e.requestId === "same")).toHaveLength(1);
    expect([...g.alerts.values()].some((a) => a.kind === "duplicate_request")).toBe(true);
  });

  it("startup and recurring enrichment are separate ledgers, both under the account ceiling", () => {
    const g = guard({ ceilings: { maxConcurrentReservedMicrousd: 500_000_000, accountDailyMicrousd: 500_000_000 } });
    expect(g.reserve(req({ endpoint: "/v2/batch/neovin/decode/jobs", category: "startup_enrichment", units: 750 }))).toMatchObject({ granted: true });
    expect(g.reserve(req({ endpoint: "/v2/batch/neovin/decode/jobs", category: "startup_enrichment", units: 300 }))).toMatchObject({ reason: "category_ceiling" });
    expect(g.reserve(req({ endpoint: "/v2/batch/neovin/decode/jobs", category: "recurring_enrichment", units: 300, runId: "job-2" }))).toMatchObject({ granted: true });
    expect(g.usage(AT).monthMicrousd).toBe(84_000_000);
  });
});

describe("alerts and forecasting", () => {
  it("50/75/90/100% of a $75 allowance", () => {
    expect(thresholdAmounts(75_000_000)).toEqual({ "50%": 37_500_000, "75%": 56_250_000, "90%": 67_500_000, "100%": 75_000_000 });
  });

  it("thresholds fire once each, discretionary work stops at 90%, the hard cutoff refuses exposure above the remainder", () => {
    const g = guard({ ceilings: { maxConcurrentReservedMicrousd: 500_000_000, accountDailyMicrousd: 500_000_000, category: { recurring_enrichment: 75_000_000, syndication: 75_000_000, startup_enrichment: 75_000_000 } } });
    const decode = (units: number, priority: ReserveRequest["priority"] = "scheduled") => g.reserve(req({ endpoint: "/v2/batch/neovin/decode/jobs", category: "recurring_enrichment", units, priority }));
    expect(decode(469).granted).toBe(true);
    expect(decode(235).granted).toBe(true);
    expect(decode(141).granted).toBe(true);
    const keys = [...g.alerts.keys()].filter((k) => k.startsWith("threshold:category:recurring_enrichment"));
    expect(keys.map((k) => k.split(":")[3])).toEqual(["0.5", "0.75", "0.9"]);
    expect(decode(1, "discretionary")).toMatchObject({ reason: "critical_threshold_discretionary" });
    // $67.60 settled or reserved: 93 more VINs ($7.44) would pass $75 and are refused outright.
    expect(decode(93)).toMatchObject({ reason: "category_ceiling" });
    expect(g.usage(AT).monthMicrousd).toBe(67_600_000);
    expect(decode(92).granted).toBe(true);
    expect(g.usage(AT).monthMicrousd).toBe(74_960_000);
  });

  it("the 100% alert fires when a ceiling is reached and the next request is refused", () => {
    const g = guard({ ceilings: { category: { syndication: 2_000_000 } } });
    expect(g.reserve(req({ runId: "a" })).granted && g.reserve(req({ runId: "b" })).granted).toBe(true);
    expect([...g.alerts.keys()]).toContain("threshold:category:syndication:1:2027-01");
    expect(g.reserve(req({ runId: "c", at: "2027-01-13T10:00:00.000Z" }))).toMatchObject({ reason: "category_ceiling" });
    expect(g.acknowledge("threshold:category:syndication:1:2027-01")).toBe(true);
  });

  it("projects month-end from the run rate", () => {
    const g = guard();
    g.reserve(req({ at: "2027-01-10T05:00:00.000Z" }));
    g.reserve(req({ at: "2027-01-11T05:00:00.000Z" }));
    const f = forecastMonth(g.ledger, "2027-01-11T06:00:00.000Z");
    expect(f.monthToDateMicrousd).toBe(2_000_000);
    expect(f.projectedMicrousd).toBe(Math.round((2_000_000 / 11) * 31));
  });

  it("notifications are simulated outside an approved production configuration", async () => {
    const outbox: { channel: string; key: string }[] = [];
    const real = { channel: "sms" as const, send: async () => { throw new Error("must not send"); } };
    const n = notifierFor("sms", "local", { recipients: ["x"], configured: true }, real, outbox);
    await n.send({ key: "k", kind: "threshold", severity: "info", scope: "a", message: "m", at: AT, acknowledged: false, occurrences: 1 });
    expect(outbox).toEqual([{ channel: "sms", key: "k" }]);
    expect(notifierFor("email", "production", { recipients: [], configured: true }, real, outbox)).not.toBe(real);
  });

  it("rate-limit headers never overwrite the monthly account quota (PR #189)", () => {
    const h = new Headers({ "x-ratelimit-limit": "5", "x-ratelimit-remaining": "4" });
    const q = readQuotaHeaders(h, new Date(AT));
    expect(q).toMatchObject({ limit: null, remaining: null, used: null });
  });
});

describe("sandbox first, never fall back", () => {
  it("local and CI resolve to mocks; sandbox needs a test credential; production needs authorization", () => {
    expect(resolveProviderEndpoint({ environment: "ci", provider: "marketcheck", credential: "anything" })).toEqual({ kind: "mock", environment: "ci" });
    expect(resolveProviderEndpoint({ environment: "sandbox", provider: "marketcheck", credential: "mc_test_abc", sandboxCallsRemaining: 5 })).toMatchObject({ kind: "remote", host: "api.sandbox.marketcheck.com" });
    expect(resolveProviderEndpoint({ environment: "sandbox", provider: "marketcheck", credential: "live-key", sandboxCallsRemaining: 5 })).toEqual({ kind: "refused", reason: "production_credential_in_sandbox" });
    expect(resolveProviderEndpoint({ environment: "sandbox", provider: "marketcheck", credential: "mc_test_abc", sandboxCallsRemaining: 0 })).toEqual({ kind: "refused", reason: "sandbox_allowance_exhausted" });
    expect(resolveProviderEndpoint({ environment: "production", provider: "marketcheck", credential: "mc_test_abc", productionAuthorized: true })).toEqual({ kind: "refused", reason: "test_credential_in_production" });
    expect(resolveProviderEndpoint({ environment: "production", provider: "marketcheck", credential: "live-key" })).toEqual({ kind: "refused", reason: "production_not_authorized" });
    expect(resolveProviderEndpoint({ environment: "staging", provider: "marketcheck", credential: "x" })).toEqual({ kind: "refused", reason: "unknown_environment" });
  });

  it("a sandbox decision never reaches the production host, and keys never reach a log line", () => {
    const d = resolveProviderEndpoint({ environment: "sandbox", provider: "marketcheck", credential: "mc_test_abc", sandboxCallsRemaining: 1 });
    expect(hostAllowed("https://api.sandbox.marketcheck.com/v2/dealerships/inventory", d)).toBe(true);
    expect(hostAllowed("https://api.marketcheck.com/v2/dealerships/inventory", d)).toBe(false);
    expect(hostAllowed("http://api.sandbox.marketcheck.com/v2", d)).toBe(false);
    expect(redact("GET https://h/x?api_key=mc_test_abc&vin=1 failed mc_test_abc", ["mc_test_abc"])).toBe("GET https://h/x?api_key=[redacted]&vin=1 failed [redacted]");
  });
});

describe("planning economics (estimates, not invoices)", () => {
  const e = subscriptionEconomics(STANDARD_FIXTURE);
  it("cold start $61, recurring month $54, first 30 days $114, the first page counted once", () => {
    expect(e.population).toBe(750);
    expect(e.pagesPerRun).toBe(1);
    expect(e.coldStart).toEqual({ enrichmentMicrousd: 60_000_000, syndicationMicrousd: 1_000_000, totalMicrousd: 61_000_000 });
    expect(e.recurringMonth).toEqual({ syndicationMicrousd: 30_000_000, enrichmentMicrousd: 24_000_000, totalMicrousd: 54_000_000 });
    expect(e.firstThirtyDays.totalMicrousd).toBe(114_000_000);
    expect(e.fixedMonthlyAccountMicrousd).toBeNull();
  });
  it("fits the proposed pilot: startup <= $75, recurring <= $75, combined <= $150", () => {
    expect(e.coldStart.enrichmentMicrousd).toBeLessThanOrEqual(75_000_000);
    expect(e.recurringMonth.totalMicrousd).toBeLessThanOrEqual(75_000_000);
    expect(e.firstThirtyDays.totalMicrousd).toBeLessThanOrEqual(150_000_000);
  });
});
