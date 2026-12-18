import { describe, expect, it } from "vitest";
import type { ObservationPrice } from "./contracts";
import { attachImpacts, collectWatchlist } from "./collect";
import { detectChange, type Observation } from "./diff";
import { filterDirectory, outsideCurrentSearch, validRadius, isValidZip, watchIneligibility, type DirectoryDealer } from "./directory";
import { matchBuild, type BuildIdentity } from "./match";
import { dollarsToCents, validCents } from "./money";
import { normalizeObservationPrice } from "./normalize";
import { computePosition, type CompetitorEvidence } from "./position";
import { parseInventoryRow, sanitizeSourceUrl, type AutospyTransport } from "./provider";
import { buildMorningReport, localDateIn, nextDelivery, reportCoverage, zonedInstant, type ReportSettings } from "./report";
import { validateSettings } from "./settings";

const build = (over: Partial<BuildIdentity> = {}): BuildIdentity => ({
  year: 2027, make: "INFINITI", model: "QX60", trim: "SPORT", drivetrain: "AWD", powertrain: "gas", body: "SUV", options: null, ...over,
});
const verified = (c: number, over: Partial<Parameters<typeof normalizeObservationPrice>[0]> = {}) =>
  normalizeObservationPrice({ advertisedCents: c, scenario: "cash", priceIncludesFees: true, mandatoryFeesCents: 0, conditionalDiscountsEmbeddedCents: 0, ...over });
const headline = (c: number): ObservationPrice =>
  normalizeObservationPrice({ advertisedCents: c, scenario: "cash", priceIncludesFees: null, mandatoryFeesCents: null, conditionalDiscountsEmbeddedCents: null });
const obs = (id: string, at: string | null, price: ObservationPrice, over: Partial<Observation> = {}): Observation => ({
  id, provider: "marketcheck", competitorRooftopId: "dA", listingInstanceId: "L1", vin: "5N1AL1F94VC000001", observedAt: at, fetchedAt: at ?? "2026-12-09T11:00:00Z", price, ...over,
});

describe("money", () => {
  it("treats zero, negative, fractional and absurd as unknown", () => {
    expect(validCents(0)).toBeNull();
    expect(validCents(-5)).toBeNull();
    expect(validCents(1.5)).toBeNull();
    expect(validCents(3_000_000_00)).toBeNull();
    expect(dollarsToCents("$65,900")).toBe(6_590_000);
    expect(dollarsToCents("")).toBeNull();
  });
});

describe("comparable normalization (acceptance 9)", () => {
  it("adds fees outside the headline and conditional discounts already deducted, once each", () => {
    const p = normalizeObservationPrice({ advertisedCents: 6_390_000, scenario: "cash", priceIncludesFees: false, mandatoryFeesCents: 100_000, conditionalDiscountsEmbeddedCents: 200_000 });
    expect(p).toMatchObject({ basis: "verified", comparableTotalCents: 6_690_000, governmentFeesIncluded: false });
  });
  it("does not double count fees already in the headline", () => {
    expect(normalizeObservationPrice({ advertisedCents: 6_500_000, scenario: "cash", priceIncludesFees: true, mandatoryFeesCents: 100_000, conditionalDiscountsEmbeddedCents: 0 }).comparableTotalCents).toBe(6_500_000);
  });
  it("leaves the total unverified when fee inclusion or discounts are unknown", () => {
    expect(headline(6_500_000)).toMatchObject({ basis: "ambiguous", comparableTotalCents: null, advertisedCents: 6_500_000 });
  });
  it("never turns a lease or finance figure into a vehicle price", () => {
    expect(normalizeObservationPrice({ advertisedCents: 49_900, scenario: "lease", priceIncludesFees: true, mandatoryFeesCents: 0, conditionalDiscountsEmbeddedCents: 0 }).basis).toBe("ambiguous");
  });
  it("marks a missing price invalid", () => {
    expect(normalizeObservationPrice({ advertisedCents: null, scenario: "cash", priceIncludesFees: true, mandatoryFeesCents: 0, conditionalDiscountsEmbeddedCents: 0 }).basis).toBe("invalid");
  });
});

describe("matching (acceptance 10)", () => {
  it("requires year, make, model and trim to agree", () => {
    expect(matchBuild(build(), build({ trim: "LUXE" }))).toEqual({ comparable: false, reason: "trim_differs" });
    expect(matchBuild(build(), build({ year: 2026 })).comparable).toBe(false);
  });
  it("never calls an unknown field a confirmed match", () => {
    expect(matchBuild(build(), build({ trim: null }))).toMatchObject({ tier: "insufficient" });
    expect(matchBuild(build(), build({ drivetrain: null }))).toMatchObject({ tier: "similar_equipment" });
  });
  it("needs verified options on both sides for exact build", () => {
    expect(matchBuild(build(), build())).toMatchObject({ tier: "same_required_specs" });
    expect(matchBuild(build({ options: ["P01", "TOW"] }), build({ options: ["tow", "p01"] }))).toMatchObject({ tier: "exact_build" });
    expect(matchBuild(build({ options: ["P01"] }), build({ options: null }))).toMatchObject({ tier: "same_required_specs" });
  });
  it("normalizes drivetrain spellings", () => {
    expect(matchBuild(build({ drivetrain: "All-Wheel Drive" }), build({ drivetrain: "AWD" })).comparable).toBe(true);
    expect(matchBuild(build({ drivetrain: "FWD" }), build({ drivetrain: "AWD" })).comparable).toBe(false);
  });
});

describe("change detection (acceptance 11)", () => {
  const a = obs("o1", "2026-12-08T11:00:00Z", verified(6_600_000));
  it("treats the first observation as a baseline, never a drop", () => {
    expect(detectChange(null, a)).toEqual({ kind: "baseline", reason: "first_observation" });
  });
  it("ignores a refetch whose source time did not advance", () => {
    expect(detectChange(a, obs("o2", "2026-12-08T11:00:00Z", verified(6_500_000))).kind).toBe("no_new_observation");
    expect(detectChange(a, obs("o2", null, verified(6_500_000))).kind).toBe("no_new_observation");
  });
  it("reports a clean decrease with its interval and a stable id", () => {
    const b = obs("o2", "2026-12-09T11:00:00Z", verified(6_520_000));
    const r = detectChange(a, b);
    expect(r).toMatchObject({ kind: "change", event: { classification: "price_decrease", decreaseCents: 80_000, metric: "verified_comparable_total", observedWindow: { from: a.observedAt, to: b.observedAt } } });
    expect(detectChange(a, b)).toEqual(r);
  });
  it("keeps two distinct drops on one VIN distinct", () => {
    const b = obs("o2", "2026-12-09T11:00:00Z", verified(6_520_000));
    const c = obs("o3", "2026-12-10T11:00:00Z", verified(6_400_000));
    const e1 = detectChange(a, b);
    const e2 = detectChange(b, c);
    expect(e1.kind === "change" && e2.kind === "change" && e1.event.id !== e2.event.id).toBe(true);
  });
  it("never reads blank or zero to a price as a decrease", () => {
    const blank = obs("o0", "2026-12-07T11:00:00Z", normalizeObservationPrice({ advertisedCents: 0, scenario: "cash", priceIncludesFees: true, mandatoryFeesCents: 0, conditionalDiscountsEmbeddedCents: 0 }));
    expect(detectChange(blank, a).kind).toBe("not_comparable");
  });
  it("flags a fee or discount change as a changed offer, not a clean drop", () => {
    const b = obs("o2", "2026-12-09T11:00:00Z", verified(6_300_000, { conditionalDiscountsEmbeddedCents: 200_000 }));
    expect(detectChange(a, b)).toMatchObject({ kind: "change", event: { classification: "changed_offer" } });
  });
  it("rebaselines on a source switch or a relisted instance", () => {
    expect(detectChange(a, obs("o2", "2026-12-09T11:00:00Z", verified(1), { provider: "site" })).kind).toBe("baseline");
    expect(detectChange(a, obs("o2", "2026-12-09T11:00:00Z", verified(1), { listingInstanceId: "L2" })).kind).toBe("baseline");
  });
});

describe("position, gap and rank (acceptance 13)", () => {
  const subject = { tenantId: "t", rooftopId: "home", oem: "INFINITI", listingInstanceId: "own1", vin: "5N1AL1F94VC330815", build: build(), price: verified(6_677_500) };
  const comp = (id: string, roof: string, vin: string, cents: number, p?: ObservationPrice): CompetitorEvidence =>
    ({ evidenceId: id, rooftopId: roof, listingInstanceId: id, vin, build: build(), price: p ?? verified(cents), observedAt: "2026-12-09T11:00:00Z" });
  const base = { selectedDealerIds: ["dA", "dB", "dC"], freshDealerIds: ["dA", "dB", "dC"], calculatedAt: "2026-12-09T12:00:00Z" };
  it("computes gap as own minus lowest, positive when ours is higher", () => {
    const p = computePosition({ ...base, subject, competitors: [comp("e1", "dA", "5N1AL1F94VC000001", 6_590_000), comp("e2", "dB", "5N1AL1F94VC000002", 6_610_000)] });
    expect(p).toMatchObject({ state: "ready", basis: "verified_comparable_total", gapCents: 87_500, lowestCompetitorRooftopId: "dA" });
    expect(p.rank).toEqual({ kind: "vin", position: 3, denominatorIncludesSubject: 3, tiedCount: 0 });
  });
  it("reports ties and counts dealers by their lowest offer", () => {
    const p = computePosition({ ...base, subject, competitors: [
      comp("e1", "dA", "5N1AL1F94VC000001", 6_677_500), comp("e2", "dA", "5N1AL1F94VC000002", 6_500_000), comp("e3", "dB", "5N1AL1F94VC000003", 6_900_000),
    ] });
    expect(p.rank).toEqual({ kind: "vin", position: 2, denominatorIncludesSubject: 4, tiedCount: 1 });
    expect(p.dealerRank).toEqual({ position: 2, denominatorIncludesSubjectDealer: 3, tiedCount: 0 });
  });
  it("drops a VIN claimed by two rooftops and dedupes syndicated copies", () => {
    const p = computePosition({ ...base, subject, competitors: [
      comp("e1", "dA", "5N1AL1F94VC000001", 6_590_000), comp("e1b", "dB", "5N1AL1F94VC000001", 6_590_000), comp("e2", "dC", "5N1AL1F94VC000002", 6_700_000),
    ] });
    expect(p.eligibleCompetitorVinCount).toBe(1);
    expect(p.reasons).toContain("conflicted_vins:1");
  });
  it("never ranks a stale set and says partial when a dealer is not fresh", () => {
    const c = [comp("e1", "dA", "5N1AL1F94VC000001", 6_590_000)];
    expect(computePosition({ ...base, freshDealerIds: [], subject, competitors: c })).toMatchObject({ state: "stale", rank: null });
    expect(computePosition({ ...base, freshDealerIds: ["dA"], subject, competitors: c }).state).toBe("partial");
  });
  it("falls back to labeled advertised prices when fees are not verified everywhere", () => {
    const p = computePosition({ ...base, subject, competitors: [comp("e1", "dA", "5N1AL1F94VC000001", 0, headline(6_590_000))] });
    expect(p).toMatchObject({ basis: "advertised_headline", state: "ambiguous_price", gapCents: 87_500 });
    expect(p.reasons).toContain("advertised_basis_fees_unverified");
  });
  it("ranks only fresh dealers and unconditional offers, and counts the rest as excluded", () => {
    const cond = { ...verified(6_000_000), conditionalDiscountsEmbeddedCents: 100_000 };
    const p = computePosition({ ...base, freshDealerIds: ["dA", "dB"], subject, competitors: [
      comp("e1", "dA", "5N1AL1F94VC000001", 6_590_000), comp("e2", "dB", "5N1AL1F94VC000002", 0, cond), comp("e3", "dC", "5N1AL1F94VC000003", 5_000_000),
    ] });
    expect(p.rank).toEqual({ kind: "vin", position: 2, denominatorIncludesSubject: 2, tiedCount: 0 });
    expect(p.excludedFromRankCount).toBe(2);
    expect(p.lowestCompetitorComparableCents).toBe(6_590_000);
    expect(p.evidenceQuality).toBe("partial");
  });
  it("lists a different trim or drivetrain as a broader comparison, never in the rank", () => {
    const luxe = { ...comp("e9", "dA", "5N1AL1F94VC000009", 6_000_000), build: build({ trim: "LUXE" }) };
    const fwd = { ...comp("e8", "dB", "5N1AL1F94VC000008", 6_000_000), build: build({ drivetrain: "FWD" }) };
    const qx50 = { ...comp("e7", "dB", "5N1AL1F94VC000007", 4_000_000), build: build({ model: "QX50" }) };
    const p = computePosition({ ...base, subject, competitors: [luxe, fwd, qx50, comp("e1", "dA", "5N1AL1F94VC000001", 6_590_000)] });
    expect(p.eligibleCompetitorVinCount).toBe(1);
    expect(p.rank?.denominatorIncludesSubject).toBe(2);
    expect(p.broaderComparisons).toEqual([
      { evidenceId: "e8", rooftopId: "dB", cents: 6_000_000, difference: "different drivetrain" },
      { evidenceId: "e9", rooftopId: "dA", cents: 6_000_000, difference: "different trim" },
    ]);
    expect(p.evidenceQuality).toBe("current_verified");
  });
  it("excludes the home rooftop and unselected dealers", () => {
    const p = computePosition({ ...base, subject, competitors: [comp("e1", "home", "5N1AL1F94VC000001", 1_000_000), comp("e2", "dZ", "5N1AL1F94VC000002", 1_000_000)] });
    expect(p.state).toBe("no_comparables");
  });
});

describe("collection coverage (acceptance 12)", () => {
  const row = (vin: string, price: number, seen: string) => ({ id: `L-${vin}`, vin, inventory_type: "new", price, last_seen_at: seen, price_includes_fees: true, fees: 0, build: { year: 2027, make: "INFINITI", model: "QX60", trim: "SPORT", drivetrain: "AWD", body_type: "SUV", fuel_type: "gas" } });
  const transport = (by: Record<string, { status: number; body?: unknown }>): AutospyTransport => ({
    get: async (_p, params) => {
      const r = by[params.mc_rooftop_id];
      if (!r) throw new Error("timeout");
      return { status: r.status, body: r.body ?? {} };
    },
  });
  it("isolates dealers: one 429, one timeout, one partial page, one fresh", async () => {
    const prevObs = new Map([["L-5N1AL1F94VC000001", parseInventoryRow(row("5N1AL1F94VC000001", 66000, "2026-12-08T11:00:00Z"), "dA", "x")!.observation]]);
    const runs = await collectWatchlist(
      [
        { rooftopId: "dA", providerDealerId: "A", state: "active" },
        { rooftopId: "dB", providerDealerId: "B", state: "active" },
        { rooftopId: "dC", providerDealerId: "C", state: "active" },
        { rooftopId: "dD", providerDealerId: "D", state: "active" },
        { rooftopId: "dE", providerDealerId: "E", state: "paused" },
      ],
      {
        transport: transport({
          A: { status: 200, body: { num_found: 1, listings: [row("5N1AL1F94VC000001", 65200, "2026-12-09T11:00:00Z")] } },
          B: { status: 429 },
          D: { status: 200, body: { num_found: 40, listings: [row("5N1AL1F94VC000004", 65000, "2026-12-09T11:00:00Z")] } },
        }),
        admit: async () => true,
        previous: async (id) => (id === "dA" ? prevObs : new Map()),
        now: new Date("2026-12-09T11:30:00Z"),
      },
    );
    expect(runs.dA).toMatchObject({ status: "fresh" });
    expect(runs.dA.events[0]).toMatchObject({ classification: "price_decrease", decreaseCents: 80_000 });
    expect(runs.dB).toMatchObject({ status: "failed", reason: "rate_limited" });
    expect(runs.dC.status).toBe("failed");
    expect(runs.dD).toMatchObject({ status: "failed", reason: "incomplete_pagination" });
    expect(runs.dE.status).toBe("paused");
    const cov = reportCoverage(["dA", "dB", "dC", "dD", "dE"], Object.fromEntries(Object.entries(runs).map(([k, v]) => [k, v.status])));
    expect(cov.coverage).toBe("partial");
  });
  it("refuses spend before the call when the budget says no", async () => {
    let called = false;
    const runs = await collectWatchlist([{ rooftopId: "dA", providerDealerId: "A", state: "active" }], {
      transport: { get: async () => { called = true; return { status: 200, body: {} }; } },
      admit: async () => false, previous: async () => new Map(), now: new Date(),
    });
    expect(called).toBe(false);
    expect(runs.dA.reason).toBe("budget_refused");
  });
  it("sets only a baseline for a newly added dealer", async () => {
    const runs = await collectWatchlist([{ rooftopId: "dA", providerDealerId: "A", state: "pending" }], {
      transport: transport({ A: { status: 200, body: { num_found: 1, listings: [row("5N1AL1F94VC000001", 65200, "2026-12-09T11:00:00Z")] } } }),
      admit: async () => true, previous: async () => new Map(), now: new Date(),
    });
    expect(runs.dA).toMatchObject({ status: "baseline_pending", events: [] });
  });
  it("skips used, VIN-less and malformed rows", () => {
    expect(parseInventoryRow({ ...row("5N1AL1F94VC000001", 1, "x"), inventory_type: "used" }, "dA", "2026-12-09T00:00:00Z")).toBeNull();
    expect(parseInventoryRow({ ...row("BAD", 1, "x") }, "dA", "2026-12-09T00:00:00Z")).toBeNull();
  });
  it("strips keys from source URLs and refuses plain http", () => {
    expect(sanitizeSourceUrl("https://dealer.example/vdp?id=1&api_key=SECRET")).toBe("https://dealer.example/vdp?id=1");
    expect(sanitizeSourceUrl("http://dealer.example/vdp")).toBeNull();
  });
});

describe("reports and time zones (acceptance 13, 14)", () => {
  const settings: ReportSettings = { thresholdCents: 25_000, scope: "all_rivals", includeDecreases: true, includeIncreases: false, includeChangedOffers: true, timezone: "America/New_York", deliveryLocalTime: "07:00" };
  const ev = (id: string, dec: number, own: string[], roof = "dA") => ({
    id, oldObservationId: "a", newObservationId: "b", competitorRooftopId: roof, competitorListingId: id, vin: "5N1AL1F94VC000001", metric: "verified_comparable_total" as const,
    currency: "USD" as const, oldCents: 100, newCents: 100 - dec, decreaseCents: dec, observedWindow: { from: "a", to: "b" }, classification: "price_decrease" as const, basisVersion: "nvc-1", affectedOwnListingIds: own,
  });
  it("counts unique events and the distinct union of affected own cars", () => {
    const r = buildMorningReport({ tenantId: "t", rooftopId: "s", oem: "INFINITI", generatedAt: new Date("2026-12-09T12:00:00Z"), settings,
      selectedDealerIds: ["dA", "dB"], dealerStatus: { dA: "fresh", dB: "fresh" },
      events: [ev("e1", 80_000, ["o1", "o2"]), ev("e1", 80_000, ["o1", "o2"]), ev("e2", 30_000, ["o2", "o3"]), ev("e3", 10_000, ["o4"]), ev("e4", 90_000, ["o9"], "dZ")] });
    expect(r.events.map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(r.distinctAffectedOwnListingIds).toEqual(["o1", "o2", "o3"]);
    expect(r.localDate).toBe("2026-12-09");
    expect(r.allClear).toBe(false);
  });
  it("never sends an all-clear from incomplete or stale coverage", () => {
    const partial = buildMorningReport({ tenantId: "t", rooftopId: "s", oem: "I", generatedAt: new Date(), settings, selectedDealerIds: ["dA", "dB"], dealerStatus: { dA: "fresh", dB: "failed" }, events: [] });
    expect(partial).toMatchObject({ coverage: "partial", allClear: false, failedDealerIds: ["dB"] });
    const none = buildMorningReport({ tenantId: "t", rooftopId: "s", oem: "I", generatedAt: new Date(), settings, selectedDealerIds: ["dA"], dealerStatus: { dA: "no_new_observation" }, events: [] });
    expect(none).toMatchObject({ coverage: "no_new_data", allClear: false });
    const clear = buildMorningReport({ tenantId: "t", rooftopId: "s", oem: "I", generatedAt: new Date(), settings, selectedDealerIds: ["dA"], dealerStatus: { dA: "fresh" }, events: [] });
    expect(clear.allClear).toBe(true);
    const pending = buildMorningReport({ tenantId: "t", rooftopId: "s", oem: "I", generatedAt: new Date(), settings, selectedDealerIds: ["dA", "dB"], dealerStatus: { dA: "fresh", dB: "baseline_pending" }, events: [] });
    expect(pending).toMatchObject({ coverage: "partial", allClear: false });
    const missing = buildMorningReport({ tenantId: "t", rooftopId: "s", oem: "I", generatedAt: new Date(), settings, selectedDealerIds: ["dA", "dB"], dealerStatus: { dA: "fresh" }, events: [] });
    expect(missing).toMatchObject({ coverage: "partial", allClear: false, failedDealerIds: ["dB"] });
  });
  it("carries per-competitor latest observation and status for the coverage table", () => {
    const r = buildMorningReport({ tenantId: "t", rooftopId: "s", oem: "I", generatedAt: new Date(), settings, selectedDealerIds: ["dA", "dC"],
      dealerStatus: { dA: "fresh", dC: "stale" }, events: [], latestObservationAt: { dA: "2026-12-09T11:00:00Z", dC: "2026-12-07T11:00:00Z" }, dealerReason: { dC: "http_429" } });
    expect(r.dealerCoverage).toEqual([
      { dealerId: "dA", status: "fresh", latestObservationAt: "2026-12-09T11:00:00Z", reason: null },
      { dealerId: "dC", status: "stale", latestObservationAt: "2026-12-07T11:00:00Z", reason: "http_429" },
    ]);
    expect(r.allClear).toBe(false);
  });
  it("applies the own-match scope as a separate view", () => {
    const r = buildMorningReport({ tenantId: "t", rooftopId: "s", oem: "I", generatedAt: new Date(), settings: { ...settings, scope: "own_match" },
      selectedDealerIds: ["dA"], dealerStatus: { dA: "fresh" }, events: [ev("e1", 80_000, []), ev("e2", 80_000, ["o1"])] });
    expect(r.events.map((e) => e.id)).toEqual(["e2"]);
  });
  it("keys the report to the dealer's local date, not UTC", () => {
    expect(localDateIn(new Date("2026-12-10T03:00:00Z"), "America/New_York")).toBe("2026-12-09");
    expect(localDateIn(new Date("2026-12-10T03:00:00Z"), "UTC")).toBe("2026-12-10");
  });
  it("lands 7 AM correctly across DST, winter and summer", () => {
    expect(zonedInstant("2026-12-09", "07:00", "America/New_York").toISOString()).toBe("2026-12-09T12:00:00.000Z");
    expect(zonedInstant("2026-07-09", "07:00", "America/New_York").toISOString()).toBe("2026-07-09T11:00:00.000Z");
    expect(zonedInstant("2027-03-14", "02:30", "America/New_York").toISOString()).toBe("2027-03-14T07:30:00.000Z");
    expect(nextDelivery(new Date("2027-03-13T12:30:00Z"), "07:00", "America/New_York").toISOString()).toBe("2027-03-14T11:00:00.000Z");
    expect(nextDelivery(new Date("2026-11-01T05:00:00Z"), "07:00", "America/New_York").toISOString()).toBe("2026-11-01T12:00:00.000Z");
  });
});

describe("attachImpacts", () => {
  it("matches own new listings on primary tiers only", () => {
    const e = { id: "e", oldObservationId: "a", newObservationId: "b", competitorRooftopId: "dA", competitorListingId: "L", vin: "V", metric: "advertised" as const, currency: "USD" as const, oldCents: 2, newCents: 1, decreaseCents: 1, observedWindow: { from: "a", to: "b" }, classification: "price_decrease" as const, basisVersion: "nvc-1", affectedOwnListingIds: [] };
    const out = attachImpacts([e], new Map([["V", build()]]), [
      { listingInstanceId: "own1", build: build() }, { listingInstanceId: "own2", build: build({ trim: "LUXE" }) }, { listingInstanceId: "own3", build: build({ drivetrain: null }) },
    ]);
    expect(out[0].affectedOwnListingIds).toEqual(["own1"]);
  });
});

describe("discovery (acceptance 7)", () => {
  const d = (id: string, lat: number, over: Partial<DirectoryDealer> = {}): DirectoryDealer => ({ id, name: id, address: null, city: null, state: null, zip: null, domain: null, franchises: ["INFINITI"], groupId: null, location: { lat, lng: -72.68 }, coverage: "available", ...over });
  const f = { origin: { lat: 41.76, lng: -72.68 }, radiusMiles: 25, oem: "infiniti", homeRooftopId: "home", homeGroupId: "g1", hideOwnGroup: true, sameBrandOnly: true, sort: "distance" as const };
  it("filters by radius, brand, self and own group, deduped and sorted", () => {
    const r = filterDirectory([d("near", 41.9), d("near", 41.9), d("far", 43.5), d("home", 41.76), d("nissan", 41.8, { franchises: ["NISSAN"] }), d("sister", 41.8, { groupId: "g1" })], f);
    expect(r.map((x) => x.id)).toEqual(["near"]);
  });
  it("keeps selections that fall outside a narrowed search", () => {
    expect(outsideCurrentSearch(["near", "far"], filterDirectory([d("near", 41.9)], f))).toEqual(["far"]);
  });
  it("validates ZIP and radius bounds", () => {
    expect(isValidZip("06103")).toBe(true);
    expect(isValidZip("6103")).toBe(false);
    expect(validRadius(50)).toBe(50);
    expect(validRadius(0)).toBeNull();
    expect(validRadius(200)).toBe(200);
    expect(validRadius(201)).toBe(201);
    expect(validRadius(500)).toBe(500);
    expect(validRadius("500")).toBe(500);
    expect(validRadius(501)).toBeNull();
    expect(validRadius(500.1)).toBeNull();
    expect(validRadius("5e2")).toBeNull();
    expect(validRadius(Infinity)).toBeNull();
  });
  it("discovers distant same-OEM rural dealers without exceeding the requested radius", () => {
    const rows = [d("near", 41.9), d("rural", 47.9), d("outside", 49.2), d("wrong", 47.9, { franchises: ["NISSAN"] })];
    expect(filterDirectory(rows, { ...f, radiusMiles: 200 }).map(x => x.id)).toEqual(["near"]);
    expect(filterDirectory(rows, { ...f, radiusMiles: 500 }).map(x => x.id)).toEqual(["near", "rural"]);
  });
});

describe("settings", () => {
  it("accepts defaults and refuses SMS, bad zones and bad thresholds", () => {
    expect(validateSettings({}).ok).toBe(true);
    expect(validateSettings({ channels: ["sms"] })).toEqual({ ok: false, errors: ["channel_unsupported"] });
    expect(validateSettings({ timezone: "Mars/Base" })).toEqual({ ok: false, errors: ["timezone_invalid"] });
    expect(validateSettings({ thresholdCents: 12.5 })).toEqual({ ok: false, errors: ["threshold_invalid"] });
  });
});

describe("watch eligibility on save", () => {
  const home = { rooftopId: "home", groupId: "g1", oem: "INFINITI" };
  const d = (over: Partial<{ id: string; franchises: string[]; groupId: string | null; coverage: "available" | "pending" | "unavailable" }>) => ({ id: "x", franchises: ["INFINITI"], groupId: null, coverage: "available" as const, ...over });
  it("refuses the store itself and its own group", () => {
    expect(watchIneligibility(d({ id: "home" }), home, false)).toBe("own_rooftop");
    expect(watchIneligibility(d({ groupId: "g1" }), home, false)).toBe("own_group");
  });
  it("matches the franchise record, never a name substring", () => {
    expect(watchIneligibility(d({ franchises: ["NISSAN"] }), home, false)).toBe("wrong_oem");
    expect(watchIneligibility(d({ franchises: ["infiniti"] }), home, false)).toBeNull();
  });
  it("refuses a newly added unsupported dealer but keeps an existing one", () => {
    expect(watchIneligibility(d({ coverage: "unavailable" }), home, false)).toBe("unsupported");
    expect(watchIneligibility(d({ coverage: "unavailable" }), home, true)).toBeNull();
    expect(watchIneligibility(d({ coverage: "pending" }), home, false)).toBeNull();
  });
});
