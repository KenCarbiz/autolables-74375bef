import { describe, it, expect, vi, afterEach } from "vitest";
import { checkCallPolicy, decideCallPolicy, readCallPolicy, REPEAT_GRACE_MS, type CallPolicyConfig, type ScopeFacts } from "../../../functions/_shared/marketcheck/callPolicy";
import { admitProviderCall } from "../../../functions/_shared/providerBudget";

const NOW = Date.parse("2026-11-12T20:00:00Z");
const VIN = "1HGCM82633A004352";
const cfg = (over: Partial<CallPolicyConfig> = {}): CallPolicyConfig => ({ mode: "primary_only", monthlyLimit: 3000, vinTtlHours: 168, scheduledRefresh: false, autospyMonthlyLimit: 0, ...over });
const facts = (over: Partial<ScopeFacts> = {}): ScopeFacts => ({ listing: { archived: false, storeId: null }, storeIsPrimary: null, lastBillableAtMs: null, monthBillable: 10, ...over });
const input = (over: Record<string, unknown> = {}) => ({ config: cfg(), essential: false, tenantId: "t1", vin: VIN, product: "inventory_search", nowMs: NOW, ...over });

describe("readCallPolicy", () => {
  it("defaults to off with a 3000 monthly limit and a 7-day VIN window", () => {
    expect(readCallPolicy(() => undefined)).toEqual({ mode: "off", monthlyLimit: 3000, vinTtlHours: 168, scheduledRefresh: false, autospyMonthlyLimit: 0 });
  });
  it("reads the modes and rejects junk", () => {
    expect(readCallPolicy((k) => ({ MARKETCHECK_MODE: " PRIMARY_ONLY " } as Record<string, string>)[k]).mode).toBe("primary_only");
    expect(readCallPolicy((k) => ({ MARKETCHECK_MODE: "on" } as Record<string, string>)[k]).mode).toBe("off");
    const env: Record<string, string> = { MARKETCHECK_MONTHLY_LIMIT: "-4", MARKETCHECK_VIN_TTL_HOURS: "24", MARKETCHECK_SCHEDULED_REFRESH: "true" };
    expect(readCallPolicy((k) => env[k])).toMatchObject({ monthlyLimit: 3000, vinTtlHours: 24, scheduledRefresh: true });
  });
});

describe("AutoSpy competitor allowance", () => {
  const spy = (over: Record<string, unknown> = {}) => input({ tenantId: null, vin: null, product: "dealership_inventory", autospyCompetitor: true, ...over });
  it("reads its own monthly limit, zero by default, never above the account ceiling", () => {
    expect(readCallPolicy((k) => ({ AUTOSPY_MARKETCHECK_MONTHLY_LIMIT: "600" } as Record<string, string>)[k]).autospyMonthlyLimit).toBe(600);
    expect(readCallPolicy((k) => ({ AUTOSPY_MARKETCHECK_MONTHLY_LIMIT: "9000" } as Record<string, string>)[k]).autospyMonthlyLimit).toBe(3000);
    expect(readCallPolicy((k) => ({ AUTOSPY_MARKETCHECK_MONTHLY_LIMIT: "x" } as Record<string, string>)[k]).autospyMonthlyLimit).toBe(0);
  });
  it("is refused until the owner sets an allowance, and by the kill switch", () => {
    expect(decideCallPolicy(spy(), facts())).toEqual({ admitted: false, reason: "autospy_not_budgeted" });
    expect(decideCallPolicy(spy({ config: cfg({ mode: "off", autospyMonthlyLimit: 600 }) }), facts())).toMatchObject({ reason: "kill_switch" });
  });
  it("is admitted without a tenant VIN under the account ceiling, in primary_only and unrestricted", () => {
    expect(decideCallPolicy(spy({ config: cfg({ autospyMonthlyLimit: 600 }) }), facts({ monthBillable: 2999 }))).toEqual({ admitted: true });
    expect(decideCallPolicy(spy({ config: cfg({ mode: "unrestricted", autospyMonthlyLimit: 600 }) }), facts({ monthBillable: 2999 }))).toEqual({ admitted: true });
  });
  it("stops at the account ceiling, unrestricted included; its own allowance is taken at reservation", () => {
    expect(decideCallPolicy(spy({ config: cfg({ autospyMonthlyLimit: 600 }) }), facts({ monthBillable: 3000 }))).toMatchObject({ reason: "monthly_limit" });
    expect(decideCallPolicy(spy({ config: cfg({ mode: "unrestricted", autospyMonthlyLimit: 600 }) }), facts({ monthBillable: 3000 }))).toMatchObject({ reason: "monthly_limit" });
  });
  it("refuses when the account count cannot be read", () => {
    expect(decideCallPolicy(spy({ config: cfg({ autospyMonthlyLimit: 600 }) }), null)).toMatchObject({ reason: "policy_unavailable" });
  });
  it("reads the account count and only honours the flag for the AutoSpy caller", async () => {
    const db = { from: () => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "gte"]) q[m] = () => q;
      (q as { then: unknown }).then = (res: (v: unknown) => void) => res({ count: 3000, error: null });
      return q;
    } };
    const config = cfg({ mode: "unrestricted", autospyMonthlyLimit: 600 });
    expect(await checkCallPolicy(db, { caller: "autospy-collect", essential: true, tenantId: null, vin: null, product: "dealership_inventory", autospyCompetitor: true }, config, NOW)).toMatchObject({ reason: "monthly_limit" });
    expect(await checkCallPolicy(db, { caller: "enrich-sweep", essential: false, tenantId: null, vin: null, product: "dealership_inventory", autospyCompetitor: true }, config, NOW)).toEqual({ admitted: true });
  });
});

describe("decideCallPolicy", () => {
  it("off refuses everything, the feed included; unrestricted admits", () => {
    expect(decideCallPolicy(input({ config: cfg({ mode: "off" }), essential: true }), facts())).toEqual({ admitted: false, reason: "kill_switch" });
    expect(decideCallPolicy(input({ config: cfg({ mode: "unrestricted" }), tenantId: null }), null)).toEqual({ admitted: true });
  });
  it("admits the tenant's own unarchived listing", () => {
    expect(decideCallPolicy(input(), facts())).toEqual({ admitted: true });
  });
  it("refuses a call with no tenant, or with facts it could not read", () => {
    expect(decideCallPolicy(input({ tenantId: null }), facts())).toMatchObject({ reason: "no_tenant" });
    expect(decideCallPolicy(input(), null)).toMatchObject({ reason: "policy_unavailable" });
  });
  it("refuses a VIN outside the tenant's inventory except the intake decode", () => {
    expect(decideCallPolicy(input(), facts({ listing: null }))).toMatchObject({ reason: "not_tenant_inventory" });
    expect(decideCallPolicy(input({ product: "neovin" }), facts({ listing: null }))).toEqual({ admitted: true });
  });
  it("refuses archived listings and stores that are not the primary inventory store", () => {
    expect(decideCallPolicy(input(), facts({ listing: { archived: true, storeId: null } }))).toMatchObject({ reason: "archived" });
    expect(decideCallPolicy(input(), facts({ listing: { archived: false, storeId: "s2" }, storeIsPrimary: false }))).toMatchObject({ reason: "not_primary_store" });
    expect(decideCallPolicy(input(), facts({ listing: { archived: false, storeId: "s1" }, storeIsPrimary: true }))).toEqual({ admitted: true });
  });
  it("allows one billable call per VIN and product inside the window, but not a visit's own follow-ups", () => {
    expect(decideCallPolicy(input(), facts({ lastBillableAtMs: NOW - 3 * 3600_000 }))).toMatchObject({ reason: "vin_repeat_window" });
    expect(decideCallPolicy(input(), facts({ lastBillableAtMs: NOW - REPEAT_GRACE_MS + 1000 }))).toEqual({ admitted: true });
    expect(decideCallPolicy(input(), facts({ lastBillableAtMs: NOW - 169 * 3600_000 }))).toEqual({ admitted: true });
  });
  it("stops non-essential calls at the monthly limit and lets the feed through", () => {
    expect(decideCallPolicy(input(), facts({ monthBillable: 3000 }))).toMatchObject({ reason: "monthly_limit" });
    expect(decideCallPolicy(input({ vin: null, essential: true }), facts({ monthBillable: 3000 }))).toEqual({ admitted: true });
  });
  it("a repeat a person confirmed passes the VIN window and no other rule", () => {
    const bought = { lastBillableAtMs: NOW - 3 * 3600_000 };
    expect(decideCallPolicy(input({ repeatConfirmed: false }), facts(bought))).toMatchObject({ reason: "vin_repeat_window" });
    expect(decideCallPolicy(input({ repeatConfirmed: true }), facts(bought))).toEqual({ admitted: true });
    expect(decideCallPolicy(input({ repeatConfirmed: true }), facts({ ...bought, monthBillable: 3000 }))).toMatchObject({ reason: "monthly_limit" });
    expect(decideCallPolicy(input({ repeatConfirmed: true, config: cfg({ mode: "off" }) }), facts(bought))).toMatchObject({ reason: "kill_switch" });
    expect(decideCallPolicy(input({ repeatConfirmed: true }), facts({ ...bought, listing: { archived: true, storeId: null } }))).toMatchObject({ reason: "archived" });
    expect(decideCallPolicy(input({ repeatConfirmed: true }), facts({ ...bought, listing: { archived: false, storeId: "s2" }, storeIsPrimary: false }))).toMatchObject({ reason: "not_primary_store" });
    expect(decideCallPolicy(input({ repeatConfirmed: true }), facts({ ...bought, listing: null }))).toMatchObject({ reason: "not_tenant_inventory" });
    expect(decideCallPolicy(input({ repeatConfirmed: true, tenantId: null }), facts(bought))).toMatchObject({ reason: "no_tenant" });
    expect(decideCallPolicy(input({ repeatConfirmed: true }), null)).toMatchObject({ reason: "policy_unavailable" });
  });
});

type Answer = { data?: unknown; error?: unknown; count?: number | null };
function fakeDb(tables: Record<string, Answer | ((filters: string[]) => Answer)>) {
  const from = vi.fn((table: string) => {
    const filters: string[] = [];
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "gte", "lte", "order", "limit"]) {
      q[m] = (...args: unknown[]) => { filters.push(`${m}:${JSON.stringify(args)}`); return q; };
    }
    q.then = (res: (v: Answer) => unknown, rej: (e: unknown) => unknown) => {
      const t = tables[table];
      const a = typeof t === "function" ? t(filters) : t ?? { data: [], error: null };
      return Promise.resolve(a).then(res, rej);
    };
    return q;
  });
  return { from };
}

describe("checkCallPolicy against the database", () => {
  const events = (filters: string[]): Answer =>
    filters.some((f) => f.startsWith("select:") && f.includes("head"))
      ? { count: 42, error: null }
      : { data: [], error: null };

  it("admits a primary-store listing and reads its store", async () => {
    const db = fakeDb({
      provider_call_events: events,
      vehicle_listings: { data: [{ archived_at: null, owning_store_id: "s1" }], error: null },
      dealer_stores: { data: [{ is_primary_inventory_store: true }], error: null },
    });
    const r = await checkCallPolicy(db, { caller: "t", essential: false, tenantId: "t1", vin: VIN.toLowerCase(), product: "inventory_search" }, cfg(), NOW);
    expect(r).toEqual({ admitted: true });
    expect(db.from).toHaveBeenCalledWith("dealer_stores");
  });

  it("asks its independent reads together, not one after another", async () => {
    // Each read answers only once all three have been asked. Read one at a time, the first would
    // wait forever for the others and this test would time out.
    let asked = 0;
    let release: () => void = () => {};
    const allAsked = new Promise<void>((r) => { release = r; });
    const gated = (a: Answer) => () => { asked += 1; if (asked >= 3) release(); return allAsked.then(() => a) as unknown as Answer; };
    const eventsGate = (() => { const count = gated({ count: 42, error: null }); const rows = gated({ data: [], error: null });
      return (filters: string[]) => (filters.some((f) => f.startsWith("select:") && f.includes("head")) ? count() : rows()); })();
    const db = fakeDb({ provider_call_events: eventsGate, vehicle_listings: gated({ data: [], error: null }) });
    const r = await checkCallPolicy(db, { caller: "t", essential: false, tenantId: "t1", vin: VIN, product: "inventory_search" }, cfg(), NOW);
    expect(asked).toBe(3);
    expect(r).toMatchObject({ admitted: false });
  }, 2000);

  it("refuses when the month count or the last-call read fails, whichever answers first", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const listing = { data: [{ archived_at: null, owning_store_id: "s1" }], error: null };
    const store = { data: [{ is_primary_inventory_store: true }], error: null };
    const badCount = (filters: string[]): Answer => filters.some((f) => f.startsWith("select:") && f.includes("head")) ? { count: null, error: { message: "boom" } } : { data: [], error: null };
    const badLast = (filters: string[]): Answer => filters.some((f) => f.startsWith("select:") && f.includes("head")) ? { count: 42, error: null } : { data: null, error: { message: "boom" } };
    for (const provider_call_events of [badCount, badLast]) {
      const r = await checkCallPolicy(fakeDb({ provider_call_events, vehicle_listings: listing, dealer_stores: store }), { caller: "t", essential: false, tenantId: "t1", vin: VIN, product: "inventory_search" }, cfg(), NOW);
      expect(r).toMatchObject({ admitted: false, reason: "policy_unavailable" });
    }
    warn.mockRestore();
  });

  it("refuses when any read fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = fakeDb({ provider_call_events: events, vehicle_listings: { data: null, error: { message: "boom" } } });
    const r = await checkCallPolicy(db, { caller: "t", essential: false, tenantId: "t1", vin: VIN, product: "inventory_search" }, cfg(), NOW);
    expect(r).toMatchObject({ admitted: false, reason: "policy_unavailable" });
    warn.mockRestore();
  });

  it("refuses when the client cannot read tables", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await checkCallPolicy({}, { caller: "t", essential: false, tenantId: "t1", vin: VIN, product: "inventory_search" }, cfg(), NOW);
    expect(r).toMatchObject({ reason: "policy_unavailable" });
    warn.mockRestore();
  });
});

describe("a confirmed repeat purchase (Instant VIN)", () => {
  const prev = process.env.MARKETCHECK_MODE;
  afterEach(() => { process.env.MARKETCHECK_MODE = prev; });
  // A VIN that is not in inventory, bought three hours ago, 42 billable calls this month.
  const boughtThreeHoursAgo = () => fakeDb({
    provider_call_events: (filters: string[]) => filters.some((f) => f.startsWith("select:") && f.includes("head"))
      ? { count: 42, error: null }
      : { data: [{ at: new Date(NOW - 3 * 3600_000).toISOString() }], error: null },
    vehicle_listings: { data: [], error: null },
  });
  const ask = (caller: string, repeatConfirmed?: boolean) =>
    checkCallPolicy(boughtThreeHoursAgo(), { caller, essential: false, tenantId: "t1", vin: VIN, product: "neovin", repeatConfirmed }, cfg(), NOW);

  it("passes the repeat window for instant-vin only, and only when confirmed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await ask("instant-vin")).toMatchObject({ admitted: false, reason: "vin_repeat_window" });
    expect(await ask("instant-vin", false)).toMatchObject({ admitted: false, reason: "vin_repeat_window" });
    expect(await ask("instant-vin", true)).toEqual({ admitted: true });
    expect(await ask("marketcheck-specs", true)).toMatchObject({ admitted: false, reason: "vin_repeat_window" });
    expect(await ask("enrich-sweep", true)).toMatchObject({ admitted: false, reason: "vin_repeat_window" });
    warn.mockRestore();
  });

  it("admitProviderCall hands the confirmation to the policy: refused before any gate without it, on to the next gate with it", async () => {
    process.env.MARKETCHECK_MODE = "primary_only";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    try {
      const url = `https://api.marketcheck.com/v2/decode/car/neovin/${VIN}/specs`;
      const client = () => { const rpc = vi.fn(async () => ({ data: { admitted: false, reason: "next_gate_reached" }, error: null })); return { rpc, db: { rpc, from: boughtThreeHoursAgo().from } }; };
      const plain = client();
      expect(await admitProviderCall(plain.db, { url, caller: "instant-vin", tenantId: "t1", vin: VIN })).toMatchObject({ admitted: false, reason: "call_policy", policyReason: "vin_repeat_window" });
      expect(plain.rpc).not.toHaveBeenCalled();
      const confirmed = client();
      expect(await admitProviderCall(confirmed.db, { url, caller: "instant-vin", tenantId: "t1", vin: VIN, repeatConfirmed: true })).toMatchObject({ admitted: false, reason: "store_policy", policyReason: "next_gate_reached" });
      expect(confirmed.rpc.mock.calls.map((c) => (c as unknown[])[0])).toEqual(["store_enrichment_admit"]);
      const other = client();
      expect(await admitProviderCall(other.db, { url, caller: "marketcheck-specs", tenantId: "t1", vin: VIN, repeatConfirmed: true })).toMatchObject({ admitted: false, reason: "call_policy", policyReason: "vin_repeat_window" });
      expect(other.rpc).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      warn.mockRestore();
    }
  });
});

describe("admitProviderCall honors the switch", () => {
  const prev = process.env.MARKETCHECK_MODE;
  afterEach(() => { process.env.MARKETCHECK_MODE = prev; });

  it("with the mode unset, no MarketCheck call reaches the budget gates and the log carries no key", async () => {
    delete process.env.MARKETCHECK_MODE;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    const r = await admitProviderCall({ rpc }, { url: `https://api.marketcheck.com/v2/dealerships/inventory?api_key=SECRET-1`, caller: "marketcheck-sync", essential: true, tenantId: "t1" });
    expect(r).toMatchObject({ admitted: false, reason: "call_policy", policyReason: "kill_switch" });
    expect(rpc).not.toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/SECRET-1|api_key/);
    warn.mockRestore();
  });

  it("other providers are untouched by the MarketCheck switch", async () => {
    delete process.env.MARKETCHECK_MODE;
    const rpc = vi.fn(async (fn: string) => fn === "provider_call_admit_v2"
      ? { data: [{ admitted: true, event_id: 3, reason: "admitted" }], error: null }
      : { data: null, error: null });
    const r = await admitProviderCall({ rpc }, { url: "https://api.firecrawl.dev/v2/scrape", caller: "crawl", provider: "firecrawl", product: "scrape" });
    expect(r.admitted).toBe(true);
  });
});

import { catalogProductForUrl } from "../../../functions/_shared/marketcheck/catalogKeys";
describe("catalog product keys (2026-12-01)", () => {
  it("maps the documented options-packages path before the NeoVIN prefix", () => {
    expect(catalogProductForUrl("https://api.marketcheck.com/v2/decode/car/neovin/1N4AZ1CP0LC000001/options-packages")).toBe("available_options_packages");
    expect(catalogProductForUrl("https://api.marketcheck.com/v2/decode/car/neovin/1N4AZ1CP0LC000001/specs")).toBe("neovin");
    expect(catalogProductForUrl("https://api.marketcheck.com/v2/predict/car/us/marketcheck_price/comparables/decode")).toBe("price_premium_plus");
  });
});

describe("unpriced MarketCheck endpoints", () => {
  it("refuses an endpoint with no planning price before any gate or quota is touched", async () => {
    const rpc = vi.fn();
    const r = await admitProviderCall({ rpc } as never, { url: "https://api.marketcheck.com/v2/sold-vehicles/summary?x=1", caller: "test" } as never);
    expect(r.admitted).toBe(false);
    expect(r.reason).toBe("unpriced_product");
    expect(rpc).not.toHaveBeenCalled();
  });
});
