// MarketCheck call metering.
//
// These are PUBLIC LIST PRICES. The table was first captured 2026-08-01 from
// marketcheck.com/apis and revised 2026-10-27 from the owner's change order,
// which carried the then-current pricing page values (the build environment
// cannot reach marketcheck.com, so the revision is recorded as owner-supplied
// rather than read from the page). A customer's negotiated contract, plan
// minimums and entitlements govern actual billing, so everything here is an
// ESTIMATE for operator visibility — never a bill, never shown to a dealer,
// and never a constant a business rule may read directly: consumers go
// through the provider registry's `effectiveCost`, which lets tenant
// configuration override any value here.

/**
 * Per-call planning price in USD, keyed by the product each endpoint bills
 * under. 2026-12-01 reconciliation against marketcheck.com/pricing.md
 * (generated 2026-11-17) and the owner's 2026-12-01 list: where the two
 * disagree the HIGHER figure is used, so an estimate never understates spend
 * until an account invoice settles the rate. See MC_PRICE_SOURCE.
 */
export const MC_CALL_PRICE_USD: Record<string, number> = {
  dealer_inventory_syndication: 1.0,
  inventory_search: 0.002,
  dealer_api: 0.0025,
  vin_history: 0.006,
  market_days_supply: 0.002,
  // Public page $0.0025 (Past Inventory Search); owner list $0.006.
  recent_inventory: 0.006,
  sales_stats: 0.002,
  // Public page lists one $0.07 rate for every MarketCheck Price tier; the
  // owner list gives Base $0.07, Premium $0.09, Premium Plus $0.13.
  price_prediction: 0.07,
  price_premium: 0.09,
  price_premium_plus: 0.13,
  neovin: 0.08,
  basic_vin_decode: 0.0015,
  auto_recalls: 0.07,
  cached_images: 0.001,
  oem_incentive: 0.2,
  marketmatch: 0.35,
  auction: 0.008,
  fsbo: 0.01,
  vindata_generate: 0.49,
  // Public page $0.002; owner list $0.02.
  available_options_packages: 0.02,
};

export const MC_PRICE_SOURCE =
  "planning estimates: marketcheck.com/pricing.md (generated 2026-11-17, read 2026-12-01) reconciled with the owner's 2026-12-01 list, higher figure kept; not account-verified";

/** A product with no planning price. Estimates name it and the gate refuses it. */
export const isUnpricedProduct = (product: string, prices: Record<string, number> = MC_CALL_PRICE_USD): boolean =>
  product === "unknown" || typeof prices[product] !== "number";

/**
 * Map a MarketCheck URL to the product it bills under. Path order matters:
 * the more specific prefixes are tested first.
 */
export function billingProductForUrl(url: string): string {
  const path = url.split("?")[0].replace(/^https?:\/\/[^/]+/, "");
  if (path.includes("/dealerships/inventory")) return "dealer_inventory_syndication";
  if (path.includes("/dealerships/") || path.includes("/dealers/") || path.includes("/dealer/")) return "dealer_api";
  if (path.includes("/history/car/")) return "vin_history";
  if (path.includes("/mds/car")) return "market_days_supply";
  if (path.includes("/search/car/recents")) return "recent_inventory";
  if (path.includes("/search/car/auction/")) return "auction";
  if (path.includes("/search/car/fsbo/")) return "fsbo";
  if (path.includes("/sales/car") || path.includes("/sold/car")) return "sales_stats";
  if (path.includes("/marketmatch/")) return "marketmatch";
  if (path.includes("/vindata/generate-report")) return "vindata_generate";
  if (path.includes("/predict/car/")) {
    if (path.includes("/comparables/decode")) return "price_premium_plus";
    if (path.includes("/comparables")) return "price_premium";
    return "price_prediction";
  }
  // Documented 2026-12: GET /v2/decode/car/neovin/{vin}/options-packages. It
  // sits under the NeoVIN prefix but is its own, cheaper product.
  if (path.includes("/options-packages") || (path.includes("/options/") && path.includes("packages"))) return "available_options_packages";
  if (path.includes("/decode/car/neovin/")) return "neovin";
  if (path.includes("/decode/car/")) return "basic_vin_decode";
  if (path.includes("/recall/car/") || path.includes("/autorecalls/")) return "auto_recalls";
  if (path.includes("/image/cache/car/")) return "cached_images";
  if (path.includes("/incentive/")) return "oem_incentive";
  if (path.includes("/search/car/")) return "inventory_search";
  return "unknown";
}

export interface CallMeter {
  /** Calls made, keyed by billing product. */
  calls: Record<string, number>;
  total: number;
}

export const newCallMeter = (): CallMeter => ({ calls: {}, total: 0 });

export function recordCall(meter: CallMeter, url: string): void {
  const product = billingProductForUrl(url);
  meter.calls[product] = (meter.calls[product] || 0) + 1;
  meter.total += 1;
}

export interface CostEstimate {
  calls: Record<string, number>;
  totalCalls: number;
  /** Estimated USD for this run, rounded to the cent. */
  estimatedUsd: number;
  /** Per-product USD breakdown, largest first. */
  breakdown: Array<{ product: string; calls: number; usd: number }>;
  /** Straight-line month at this run's rate — a planning figure, not a forecast. */
  projectedMonthlyUsd: number;
  priceSource: string;
  /** True when any call hit an endpoint we have no list price for. */
  hasUnpricedCalls: boolean;
  /** Products counted at $0 above because no price is known; never "free". */
  unpricedProducts: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Turn a run's meter into an estimate.
 * `runsPerMonth` projects a straight line — 30 for a nightly sync.
 * `prices` lets a caller substitute configured unit costs for the list table.
 */
export function estimateCost(
  meter: CallMeter,
  runsPerMonth = 30,
  prices: Record<string, number> = MC_CALL_PRICE_USD,
): CostEstimate {
  const breakdown = Object.entries(meter.calls)
    .map(([product, calls]) => ({
      product,
      calls,
      usd: round2(calls * (prices[product] ?? 0)),
    }))
    .sort((a, b) => b.usd - a.usd || b.calls - a.calls);

  const estimatedUsd = round2(breakdown.reduce((s, b) => s + b.usd, 0));
  return {
    calls: meter.calls,
    totalCalls: meter.total,
    estimatedUsd,
    breakdown,
    projectedMonthlyUsd: round2(estimatedUsd * runsPerMonth),
    priceSource: MC_PRICE_SOURCE,
    hasUnpricedCalls: Object.keys(meter.calls).some((p) => isUnpricedProduct(p, prices)),
    unpricedProducts: Object.keys(meter.calls).filter((p) => isUnpricedProduct(p, prices)).sort(),
  };
}
