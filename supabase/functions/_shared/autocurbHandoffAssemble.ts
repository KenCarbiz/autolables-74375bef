// Assembles the autocurb-handoff-1.1.0 parts from one vehicle_listings row.
// Pure: no I/O. Anything AutoLabels does not store for a section is emitted in
// that section's documented unknown / NOT_VERIFIED / absent state with a
// Freshness of "unknown" or "stale"; nothing is estimated or defaulted to a
// clean value. Sections that are always unknown today are listed in
// AUTOCURB_HANDOFF_CONTRACT.md section 7.
import {
  NO_RECON_ESTIMATE, summarizeVinHistory,
  type AutocurbHandoffParts, type MdsSummary, type SalesStatsSummary, type TrendSummary,
} from "./factorySticker/lib/intelligence/autocurbContract.ts";
import { resolveFreshness, type Freshness, type MarketValueV3, type ValuationSignal } from "./factorySticker/lib/intelligence/contracts.ts";
import {
  identityFromRow, marketContextFromRow, recallSummaryFromRow, type ListingRowLike,
} from "./factorySticker/lib/intelligence/readModels/listingFacts.ts";

export interface HandoffListingRow extends ListingRowLike {
  tenant_id?: string | null;
  feed_source?: string | null;
  market_value?: number | string | null;
  market_checked_at?: string | null;
  market_meta?: unknown;
}

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag => (v && typeof v === "object" && !Array.isArray(v) ? (v as Bag) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};
const iso = (v: unknown): string | null => {
  const s = str(v);
  return s && Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : null;
};

const HISTORY_TTL_DAYS = 30;
const VALUATION_TTL_DAYS = 7;

export function assembleHandoffParts(row: HandoffListingRow, nowMs: number): AutocurbHandoffParts {
  const vin = String(row.vin ?? "").trim().toUpperCase();
  const identity = identityFromRow(row, nowMs);
  const unknown: Freshness = resolveFreshness({ checkedAt: null, ttlDays: null, nowMs });

  const history = bag(row.history_payload);
  const vinHistory = summarizeVinHistory(history.entries, {
    checkedAt: iso(history.checked_at) ?? iso(history.fetched_at), ttlDays: HISTORY_TTL_DAYS, nowMs,
  });

  const mileage = num(row.mileage);
  const mileageAuthorityKnown = mileage != null;
  const marketCtx = marketContextFromRow(row, nowMs);
  const meta = bag(row.market_meta);
  const sold = bag(meta.sold_stats);
  const soldScope = str(sold.scope);
  const soldUsable = num(sold.count) != null && soldScope !== "make_state";

  const mds: MdsSummary = {
    days: marketCtx.mdsDays, tier: marketCtx.mdsScope, geography: null,
    sampleSize: null, checkedAt: marketCtx.mdsCheckedAt,
  };
  const salesStats: SalesStatsSummary = {
    inferredSoldCount: soldUsable ? num(sold.count) : null,
    medianLastAdvertisedPrice: soldUsable ? num(sold.price_median) : null,
    medianDaysToSell: soldUsable ? num(sold.dom_median) : null,
    tier: null, geography: soldUsable ? soldScope : null, periodDays: null,
    checkedAt: soldUsable ? iso(sold.checked_at) : null, wording: "inferred_sold",
  };
  const trend: TrendSummary = {
    direction: marketCtx.trend, basis: marketCtx.trendBasis, months: null, checkedAt: null,
  };

  const providerEstimate = num(row.market_value);
  const signals: ValuationSignal[] = providerEstimate != null && providerEstimate > 0
    ? [{ key: "provider_estimate", estimate: providerEstimate, weight: null, used: false,
        reason: "Stored provider estimate; not an AutoLabels Market Value V3 conclusion." }]
    : [];
  const valuationChecked = iso(row.market_checked_at);
  const valuationFreshness = resolveFreshness({ checkedAt: valuationChecked, ttlDays: VALUATION_TTL_DAYS, nowMs });
  const marketValue: MarketValueV3 = {
    algorithmVersion: "none", estimatedValue: null, rangeLow: null, rangeHigh: null, rangeMethod: "none",
    confidence: "unavailable", confidenceReasons: ["autolabels_market_value_v3_not_computed_for_handoff"],
    qualifiedCompCount: 0, effectiveSampleSize: 0, matchingTier: null, identityLevel: identity.matchLevel,
    geography: { zip: null, radiusMiles: null, scope: "unknown" }, signals,
    providerAgreement: "none", disagreementPct: null, investigationFlagged: false,
    checkedAt: valuationChecked, freshness: valuationFreshness, publishable: false,
  };

  const recall = recallSummaryFromRow(row, nowMs);

  return {
    vin,
    identity,
    mileage: {
      current: mileage, observedAt: null, source: mileageAuthorityKnown ? str(row.feed_source) ?? "listing" : null,
      authority: mileageAuthorityKnown ? "provider_listing" : "unknown",
      chronologyConsistent: vinHistory.mileageConflict === null ? null : !vinHistory.mileageConflict,
    },
    titleOdometer: {
      state: "NOT_VERIFIED", titleBrandsReported: [], junkSalvageTotalLossReported: [], odometerStatus: "not_checked",
      readings: [], reportDate: null, checkedAt: null,
      publicStatement: "No title or odometer record has been checked for this vehicle.",
      entitlementBlocked: false, providerFailed: false, reasons: ["no_title_report_stored"], freshness: unknown,
    },
    vinHistory,
    condition: {
      state: "unknown", source: "none", inspectionDate: null, tires32nds: [], brakesMm: [], openItems: null,
      completedRecon: null, findings: [], reasons: ["no_inspection_stored"], freshness: unknown,
    },
    provenance: {
      designation: "unknown", soldHere: null, servicedHere: null, serviceVisits: null, serviceShare: null,
      yearsKnown: null, autofilmInspections: null, directTrade: null, facts: [], source: "none", freshness: unknown,
    },
    marketValue,
    mds,
    salesStats,
    trend,
    recall,
    providerTimestamps: {
      syndication: null, neovin: identity.freshness.checkedAt, history: vinHistory.freshness.checkedAt,
      mds: marketCtx.mdsCheckedAt, salesStats: salesStats.checkedAt, soldSummary: null,
      recall: recall.checkedAt, valuation: valuationChecked, title: null,
    },
    reconEstimate: NO_RECON_ESTIMATE(unknown),
  };
}

