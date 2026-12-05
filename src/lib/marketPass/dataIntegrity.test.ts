import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { derivePassport } from "@/lib/passportV2Data";
import { buildSalePriceCard } from "@/lib/priceModel";
import { buildMarketPassAssessment } from "@/lib/intelligence/marketPass/assessment";
import { toPublicContract } from "@/lib/intelligence/marketPass/publicContract";
import { NOW as A_NOW, newRow, settings, usedRow } from "@/lib/intelligence/marketPass/__fixtures__/rows";
import {
  buildMarketPassPageView, marketFactsBesideAssessment, marketFreshness, MARKET_FACTS_TTL_DAYS,
  priceComparisonView, savingsBasisView, toPublicListing,
} from "./pageView";
import { NOW, pageViewFixtures } from "./__fixtures__/pageViewRows";

const DAY = 86_400_000;
const assessed = (comparisonPrice: number, deltaDollars: number): Parameters<typeof priceComparisonView>[0] => ({
  state: "assessed", comparisonPrice, deltaDollars, benchmarkLabel: "AutoLabels market value estimate", benchmarkIsEstimate: true, basis: "market_value_estimate" as const,
});

describe("one price comparison that reconciles", () => {
  it("$34,890 against $35,720 is $830 (2.3%) below, not $1,240 or 3.4%", () => {
    const c = priceComparisonView(assessed(34890, 34890 - 35720), { amount: null, label: null });
    expect(c).not.toBeNull();
    expect(c!.benchmark.amount).toBe(35720);
    expect(c!.difference.amount).toBe(830);
    expect(c!.percentDisplay).toBe("2.3%");
    expect(c!.direction).toBe("below");
    expect(c!.line).toBe("Vehicle price, $34,890, is $830 (2.3%) below the AutoLabels market value estimate of $35,720.");
    expect(c!.line).not.toMatch(/1,240|3\.4%/);
  });

  it("price - benchmark is the signed delta and the percent comes from the printed figures, for every case", () => {
    for (let price = 18000; price <= 92000; price += 3713) {
      for (const delta of [-4120, -830, -1, 0, 1, 249, 2600]) {
        const c = priceComparisonView(assessed(price, delta), { amount: 895, label: "Dealer Doc Fee" })!;
        const sign = c.direction === "below" ? -1 : c.direction === "above" ? 1 : 0;
        expect(c.price.amount - c.benchmark.amount).toBe(sign * c.difference.amount);
        expect(c.percent).toBe(Math.round((c.difference.amount / c.benchmark.amount) * 1000) / 10);
      }
    }
  });

  it("names the fee basis of the compared price", () => {
    const c = priceComparisonView(assessed(42981, -1200), { amount: 895, label: "Dealer Doc Fee" })!;
    expect(c.priceLabel).toBe("Vehicle price before the $895 dealer doc fee");
    expect(c.line.startsWith("Vehicle price before the $895 dealer doc fee, $42,981, is $1,200 (2.7%) below")).toBe(true);
  });

  it("prints nothing unless Price Fairness is assessed", () => {
    for (const state of ["qualified", "unavailable", "withheld"]) {
      expect(priceComparisonView({ ...assessed(30000, -500), state: state as never }, { amount: null, label: null })).toBeNull();
    }
    expect(priceComparisonView({ ...assessed(30000, -500), comparisonPrice: null }, { amount: null, label: null })).toBeNull();
  });

  it("end to end, the compared price is the breakdown's Vehicle Selling Price and the delta is the assessment's", () => {
    const row = usedRow();
    const a = buildMarketPassAssessment({ row, settings: settings(), nowMs: A_NOW });
    expect(a.priceFairness.state).toBe("assessed");
    const view = buildMarketPassPageView(row as never, { nowMs: A_NOW, assessment: toPublicContract(a) });
    const c = view.assessment?.priceFairness.comparison;
    expect(c).toBeTruthy();
    expect(c!.price.amount).toBe(a.priceFairness.comparisonPrice);
    expect(c!.price.amount - c!.benchmark.amount).toBe(a.priceFairness.deltaDollars);
    const p = view.actionCenter?.price;
    if (p?.mode === "breakdown") expect(p.vehicleSellingPrice.amount).toBe(c!.price.amount);
  });
});

describe("savings basis before and after dealer fees", () => {
  const card = (msrp: number, total: number, fee: number) => buildSalePriceCard({
    vehicleType: "new", msrp, vehicleSellingPrice: total - fee, totalAdvertisedPrice: total, docFee: fee,
  });
  it("names both figures and the anchor provenance without changing the locked arithmetic", () => {
    const c = card(40000, 38895, 895);
    expect(c.customerSavings).toBe(1105);
    const verified = savingsBasisView(c, true, 40000)!;
    expect(verified.afterFees.amount).toBe(1105);
    expect(verified.beforeFees.amount).toBe(2000);
    expect(verified.afterFees.amount).toBe(c.customerSavings);
    expect(verified.anchorSource).toBe("verified_factory_build");
    expect(verified.line).toContain("$1,105 off MSRP after the $895 dealer doc fee is added ($2,000 before the fee)");
    const listed = savingsBasisView(c, true, 39500)!;
    expect(listed.anchorSource).toBe("listing_record");
    expect(listed.line).toContain("not verified against this vehicle's factory build");
  });
  it("shows no savings basis when the fee erases the discount", () => {
    expect(savingsBasisView(card(40000, 40000, 895), true, 40000)).toBeNull();
  });
});

describe("market facts are dated and never shown stale", () => {
  const base = pageViewFixtures().usedFee;
  const d = (daysOld: number | null) => ({
    ...derivePassport(toPublicListing(base) as never), marketLow: 30000, marketHigh: 36000, marketAvg: 33000, marketBasisWeak: false,
    marketCheckedAt: daysOld == null ? null : new Date(NOW - daysOld * DAY).toISOString(),
    marketMeta: { ...derivePassport(toPublicListing(base) as never).marketMeta, checkedAt: null, daysSupply: 48 },
  });
  it("shows the range, the provider estimate label and market days supply inside the TTL", () => {
    const mi = marketFactsBesideAssessment(d(3), true, "x", NOW);
    expect(mi.unavailable).toBe(false);
    expect(mi.freshness?.state).toBe("current");
    expect(mi.averageLabel).toBe("Provider price estimate for this VIN");
    expect(mi.marketDaysSupply).toEqual({ value: 48, caption: "market days supply for this model, same retrieval" });
  });
  it("withholds every figure past the TTL and says when the data was retrieved", () => {
    const mi = marketFactsBesideAssessment(d(MARKET_FACTS_TTL_DAYS + 1), true, "x", NOW);
    expect(mi).toMatchObject({ unavailable: true, range: null, sample: null, marketDaysSupply: null, daysListed: null });
    expect(mi.freshness?.state).toBe("stale");
    expect(mi.unavailableMessage).toMatch(/^The market data on record was retrieved [A-Z][a-z]{2} \d{1,2}, \d{4} and is out of date/);
  });
  it("withholds an undated range", () => {
    expect(marketFactsBesideAssessment(d(null), true, "x", NOW)).toMatchObject({ unavailable: true, range: null, freshness: { state: "unknown" } });
  });
  it("the legacy page path also refuses a stale position and comparison", () => {
    const row = { ...pageViewFixtures().used, market_checked_at: new Date(NOW - 90 * DAY).toISOString() };
    const v = buildMarketPassPageView(row, { nowMs: NOW });
    expect(v.marketIntelligence).toMatchObject({ unavailable: true, pricePosition: null, range: null, vsMarket: null });
    expect(v.marketIntelligence?.freshness?.state).toBe("stale");
    expect(v.marketComparison?.marketValue ?? null).toBeNull();
    expect(v.marketComparison?.diffText ?? null).toBeNull();
  });
  it("freshness boundary is the TTL", () => {
    expect(marketFreshness(new Date(NOW - MARKET_FACTS_TTL_DAYS * DAY).toISOString(), NOW).state).toBe("current");
    expect(marketFreshness(new Date(NOW - MARKET_FACTS_TTL_DAYS * DAY - 1).toISOString(), NOW).state).toBe("stale");
  });
});

describe("new vehicles are never rated against used-market value", () => {
  it("a new car's benchmark is the verified factory MSRP or nothing", () => {
    const a = buildMarketPassAssessment({ row: newRow(), settings: settings(), nowMs: A_NOW });
    expect(["factory_msrp", "none"]).toContain(a.priceFairness.basis);
    expect(a.priceFairness.basis).not.toBe("market_value_estimate");
  });
});

describe("no paid provider call on a page read", () => {
  const files = [
    "supabase/functions/public-listing-view/index.ts",
    "supabase/functions/public-listing-view/marketpassSources.ts",
    "supabase/functions/public-listing-view/marketpassInventory.ts",
    "supabase/functions/marketpass-assessment/index.ts",
  ];
  it.each(files)("%s imports no provider client or budget and calls no provider host", (f) => {
    const src = readFileSync(f, "utf8");
    expect(src).not.toMatch(/providerBudget|admitProviderCall|marketcheck(Client|Fetch)|mc(Fetch|Get)\(|neovin(Fetch|Client)|blackbook(Client|Fetch)/i);
    expect(src).not.toMatch(/https?:\/\/[^"'`]*(marketcheck|neovin|blackbook)/i);
  });
});
