// Assembles the autocurb-handoff-1.1.0 parts from one vehicle_listings row.
// Pure: no I/O. Anything AutoLabels does not store for a section is emitted in
// that section's documented unknown / NOT_VERIFIED / absent state with a
// Freshness of "unknown" or "stale"; nothing is estimated or defaulted to a
// clean value. Sections that are always unknown today are listed in
// AUTOCURB_HANDOFF_CONTRACT.md section 7.
import {
  NO_RECON_ESTIMATE, summarizeVinHistory,
  type AutocurbHandoffParts, type ReconApprovalStatus, type ReconEstimateSummary, type MdsSummary, type SalesStatsSummary, type TrendSummary,
} from "../_shared/factorySticker/lib/intelligence/autocurbContract.ts";
import { resolveFreshness, type Freshness, type MarketValueV3, type ValuationSignal } from "../_shared/factorySticker/lib/intelligence/contracts.ts";
import {
  identityFromRow, marketContextFromRow, recallSummaryFromRow, type ListingRowLike,
} from "../_shared/factorySticker/lib/intelligence/readModels/listingFacts.ts";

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
const RECON_TTL_DAYS = 30;

export interface ReconEstimateRow {
  id: string;
  tenant_id: string;
  vin: string | null;
  vehicle_instance_id: string | null;
  vehicle_instance_link: string | null;
  status: string;
  origin: string | null;
  subtotal: number | string | null;
  approved_total: number | string | null;
  created_at: string;
  updated_at: string | null;
}

export interface ReconLineRow {
  estimate_id: string;
  approval_status: string | null;
  line_total: number | string | null;
  approved_amount: number | string | null;
  completed_at: string | null;
}

/** What the loader read for one vehicle: the active inventory instance and
 *  every estimate stamped to it. Estimates of earlier instances are never loaded. */
export interface ReconInput {
  instanceId: string | null;
  estimates: ReconEstimateRow[];
  lines: ReconLineRow[];
}

const APPROVAL: Record<string, ReconApprovalStatus> = {
  submitted: "submitted", partially_approved: "partially_approved", approved: "approved", declined: "declined", completed: "completed",
};
// A quarantined estimate could belong to an earlier custody episode; it is
// never shown to AutoCurb as this vehicle's recon.
const TRUSTED_LINKS = new Set(["stamped", "backfill", "relinked"]);
const cents = (v: unknown): number | null => {
  const n = num(v);
  return n == null ? null : Math.round(n * 100);
};

export function reconSummaryFromEstimates(input: ReconInput | null | undefined, tenantId: string, vin: string, nowMs: number, trim: string | null): ReconEstimateSummary {
  const unknown = resolveFreshness({ checkedAt: null, ttlDays: null, nowMs });
  if (!input || !input.instanceId) return NO_RECON_ESTIMATE(unknown);
  const onInstance = input.estimates
    .filter((e) => e.tenant_id === tenantId && String(e.vin ?? "").toUpperCase() === vin
      && e.vehicle_instance_id === input.instanceId && TRUSTED_LINKS.has(String(e.vehicle_instance_link ?? ""))
      && APPROVAL[e.status] && iso(e.created_at))
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id));
  const current = onInstance[onInstance.length - 1];
  if (!current) return NO_RECON_ESTIMATE(unknown);
  const previous = onInstance.length > 1 ? onInstance[onInstance.length - 2] : null;
  const approvalStatus = APPROVAL[current.status];
  const lines = input.lines.filter((l) => l.estimate_id === current.id);
  const count = (...s: string[]) => lines.filter((l) => s.includes(String(l.approval_status ?? ""))).length;
  const lineCounts = lines.length
    ? { total: lines.length, approved: count("approved", "auto_approved"), deferred: count("deferred"), declined: count("declined") }
    : null;
  const decided = approvalStatus !== "submitted";
  const state: ReconEstimateSummary["state"] =
    approvalStatus === "completed" ? "completed" : approvalStatus === "approved" || approvalStatus === "partially_approved" ? "approved" : "estimated";
  const estimatedCents = cents(current.subtotal);
  const approvedCents = approvalStatus === "declined" ? 0 : decided ? cents(current.approved_total) : null;
  const completedLines = lines.filter((l) => l.completed_at);
  const completedCents = state === "completed"
    ? completedLines.reduce((sum, l) => sum + (cents(l.approved_amount) ?? cents(l.line_total) ?? 0), 0)
    : null;
  const assumptions: string[] = [];
  if (current.origin === "ingest") assumptions.push("Seeded automatically when the vehicle arrived; not yet written by service");
  if (!lines.length) assumptions.push("No estimate lines recorded");
  else if (count("pending") > 0) assumptions.push(`${count("pending")} line(s) still awaiting a decision`);
  if (approvalStatus === "declined") assumptions.push("The whole estimate was declined");
  const confidence: ReconEstimateSummary["confidence"] =
    estimatedCents == null ? null : !lines.length || current.origin === "ingest" ? "low" : decided ? "high" : "medium";
  return {
    state, source: "get_ready_estimate", estimatedCents, approvedCents, completedCents,
    estimatedAt: iso(current.created_at), mileageAtEstimate: null, trim, confidence, assumptions, lines: lineCounts,
    freshness: resolveFreshness({ checkedAt: iso(current.updated_at) ?? iso(current.created_at), ttlDays: RECON_TTL_DAYS, nowMs }),
    estimateId: current.id, vehicleInstanceId: input.instanceId, approvalStatus, origin: current.origin ?? null,
    revision: {
      number: onInstance.length, priorCount: onInstance.length - 1,
      previousEstimatedCents: previous ? cents(previous.subtotal) : null,
      previousApprovedCents: previous && previous.status !== "submitted" ? (previous.status === "declined" ? 0 : cents(previous.approved_total)) : null,
      previousEstimatedAt: previous ? iso(previous.created_at) : null,
    },
  };
}
const VALUATION_TTL_DAYS = 7;

export function assembleHandoffParts(row: HandoffListingRow, nowMs: number, recon?: ReconInput | null): AutocurbHandoffParts {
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
    reconEstimate: reconSummaryFromEstimates(recon, String(row.tenant_id ?? ""), String(row.vin ?? "").toUpperCase(), nowMs, str(row.trim)),
  };
}

