import { z } from "zod";
import type { AutospyScope } from "./contracts";
import type { LiveDashboardData } from "./liveChevroletDashboardCandidate";
import { RUNTIME_OEMS, runtimeOem } from "./oemRuntime";

const id = z.string().min(1).max(300);
const text = z.string().max(500);
const timestamp = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const cents = z.number().int().min(1).max(1_000_000_000);
const coverageState = z.enum(["complete", "partial", "setup_incomplete"]);
const offer = z.object({
  vin: text,
  rooftopId: id,
  evidenceId: id,
  observedAt: timestamp.nullable(),
  advertisedCents: cents,
  offerTermsVerified: z.boolean(),
});
const dealerRank = z.object({
  position: z.number().int().min(1),
  denominatorIncludesSubjectDealer: z.number().int().min(1).max(11),
  tiedCount: count,
});
const vinRank = z.object({
  position: z.number().int().min(1),
  denominatorIncludesSubject: z.number().int().min(1).max(30_001),
  tiedCount: count,
});

// Validate the wire response before storing it in React state. Type-only
// imports keep the server projection out of the browser bundle. This decoder
// does not calculate or repair a price, rank or coverage claim.
const responseSchema: z.ZodType<LiveDashboardData> = z.object({
  schema: z.literal("autospy-live-dashboard-candidate/1"),
  scope: z.object({ tenantId: id, rooftopId: id, oem: z.enum(RUNTIME_OEMS) }),
  asOf: timestamp,
  validUntil: timestamp,
  strategicRecommendations: z.literal("not_authorized"),
  unclassifiedOwnInventory: count,
  dealerNames: z.record(id, text),
  totals: z.object({
    inventory: count,
    ranked: count,
    aboveLowest: count,
    atLowest: count,
    belowLowest: count,
    insufficientEvidence: count,
    rankedPercent: z.number().min(0).max(100).nullable(),
    fullSelectedCoverageRanked: count,
  }),
  coverage: z.object({
    state: coverageState,
    selectedDealers: count,
    freshDealers: count,
    selectedDealerIds: z.array(id).max(10),
    freshDealerIds: z.array(id).max(10),
    excludedDuplicateOrAmbiguousVins: count,
    excludedStaleUnavailableOrUnadmitted: count,
  }),
  rows: z.array(z.object({
    listingInstanceId: id,
    stockNumber: text.nullable(),
    vin: text,
    year: z.number().int().nullable(),
    model: text.nullable(),
    trim: text.nullable(),
    ownAdvertisedCents: cents.nullable(),
    priceObservedAt: timestamp.nullable(),
    subjectPriceCurrent: z.boolean(),
    position: z.enum(["above_lowest", "at_lowest", "below_lowest", "insufficient_evidence"]),
    headline: z.object({
      basis: z.literal("advertised_headline"),
      coverage: coverageState,
      rankScope: z.enum(["qualified_selected_dealers", "observed_subset"]),
      ownCents: cents.nullable(),
      lowestCompetitor: offer.nullable(),
      highestCompetitorCents: cents.nullable(),
      medianCompetitorCents: cents.nullable(),
      gapToLowestCents: z.number().int().min(-1_000_000_000).max(1_000_000_000).nullable(),
      vinRank: vinRank.nullable(),
      dealerRank: dealerRank.nullable(),
      comparableVinCount: count,
      contributingDealerCount: count,
      offers: z.array(offer).max(30_000),
    }),
    reasons: z.array(text).max(30),
  })).max(2_000),
});

export function isLiveChevroletDashboardCurrent(data: LiveDashboardData, scope: AutospyScope, at: number): boolean {
  const start = Date.parse(data.asOf), end = Date.parse(data.validUntil);
  return Number.isFinite(at) && runtimeOem(scope.oem) !== null && data.scope.tenantId === scope.tenantId &&
    data.scope.rooftopId === scope.rooftopId && data.scope.oem === scope.oem && start <= at && end > at &&
    end > start && end - start <= 15_000;
}

export function decodeLiveChevroletDashboard(value: unknown, scope: AutospyScope, at: number): LiveDashboardData | null {
  const result = responseSchema.safeParse(value);
  return result.success && isLiveChevroletDashboardCurrent(result.data, scope, at) ? result.data : null;
}
