// AutoSpy staff contract, schema autospy/1. AutoLabels computes every value
// here once, on the server; AutoLabels and AutoFilm render it and never
// recompute ranks, gaps, match tiers or freshness from legacy columns.
// Money is integer cents. A null is "not known", never zero.

export const AUTOSPY_SCHEMA = "autospy/1" as const;
export type AutospySchema = typeof AUTOSPY_SCHEMA;

export type ISOTime = string;
export type Cents = number;

export type AutospyPlan = "autospy" | "autospy_premium";

export type EvidenceState =
  | "ready"
  | "baseline_pending"
  | "no_new_observation"
  | "partial"
  | "stale"
  | "no_comparables"
  | "ambiguous_price"
  | "missing_build"
  | "provider_unavailable"
  | "license_unavailable";

export interface AutospyScope {
  tenantId: string;
  rooftopId: string;
  oem: string;
}

export interface StaffCapabilities {
  schemaVersion: AutospySchema;
  available: boolean;
  setupRequired: boolean;
  plan: AutospyPlan | null;
  oems: string[];
  canViewComparisons: boolean;
  canViewReports: boolean;
  canManageCompetitors: boolean;
  canManageRecipients: boolean;
  canRequestReview: boolean;
  canManageSubscription: boolean;
  canManageTerritory: boolean;
  /** Optional rollout capability; omitted until the independent live read is configured. */
  liveChevroletReadEnabled?: boolean;
  /** Optional independent rollout; the report endpoint also requires current explicit authority. */
  morningReportsV2Enabled?: boolean;
  /** Optional in-app inbox rollout; current recipient and delivery authority are checked on every operation. */
  morningNotificationsV2Enabled?: boolean;
  /** OEMs whose independent live read is configured (navigation only). */
  liveReadOems?: string[];
  /** OEMs whose morning reports are configured (navigation only). */
  morningReportsV2Oems?: string[];
  /** OEMs whose in-app morning inbox is configured (navigation only). */
  morningNotificationsV2Oems?: string[];
}

export const NO_CAPABILITIES: StaffCapabilities = Object.freeze({
  schemaVersion: AUTOSPY_SCHEMA,
  available: false,
  setupRequired: false,
  plan: null,
  oems: [],
  canViewComparisons: false,
  canViewReports: false,
  canManageCompetitors: false,
  canManageRecipients: false,
  canRequestReview: false,
  canManageSubscription: false,
  canManageTerritory: false,
}) as StaffCapabilities;

export type PriceScenario = "cash" | "finance" | "lease" | "unknown";

export interface ObservationPrice {
  currency: "USD";
  advertisedCents: Cents | null;
  comparableTotalCents: Cents | null;
  scenario: PriceScenario;
  mandatoryChargesOutsideHeadlineCents: Cents | null;
  conditionalDiscountsEmbeddedCents: Cents | null;
  basis: "verified" | "ambiguous" | "invalid";
  basisVersion: string;
  reasons: string[];
  governmentFeesIncluded: false;
}

export interface SourceEvidence {
  provider: string;
  dealerRooftopId: string;
  listingInstanceId: string;
  vin: string;
  sourceUrl: string | null;
  observedAt: ISOTime | null;
  fetchedAt: ISOTime;
  expiresAt: ISOTime | null;
  sourceVersion: string;
  price: ObservationPrice;
}

export type MatchTier = "exact_build" | "same_required_specs" | "similar_equipment" | "insufficient";

export interface VinRank {
  kind: "vin";
  position: number;
  denominatorIncludesSubject: number;
  tiedCount: number;
}

export interface DealerRank {
  position: number;
  denominatorIncludesSubjectDealer: number;
  tiedCount: number;
}

export interface PricePosition {
  schemaVersion: AutospySchema;
  resultVersion: string;
  subject: AutospyScope & { listingInstanceId: string; vin: string; condition: "new" };
  state: EvidenceState;
  /** verified_comparable_total when fees and discounts are verified on every side; otherwise advertised_headline, labeled as such. */
  basis: "verified_comparable_total" | "advertised_headline";
  ownComparableCents: Cents | null;
  lowestCompetitorComparableCents: Cents | null;
  lowestCompetitorRooftopId: string | null;
  gapCents: Cents | null;
  rank: VinRank | null;
  dealerRank: DealerRank | null;
  matchTier: MatchTier;
  selectedDealerCount: number;
  freshDealerCount: number;
  eligibleCompetitorVinCount: number;
  /** Evidence quality, independent of rank: current_verified, current_headline, partial, stale or none. */
  evidenceQuality?: "current_verified" | "current_headline" | "partial" | "stale" | "none";
  /** Same year, make and model that differ or are unknown on trim, drivetrain or equipment. Shown apart, never ranked. */
  broaderComparisons?: Array<{ evidenceId: string; rooftopId: string; cents: Cents | null; difference: string }>;
  /** Comparable VINs left out of the actionable rank: stale dealer, conditional or unsupported offer. */
  excludedFromRankCount?: number;
  sourceWindow: { from: ISOTime | null; to: ISOTime | null };
  calculatedAt: ISOTime;
  evidenceRefs: string[];
  reasons: string[];
}

export interface PriceChange {
  id: string;
  oldObservationId: string;
  newObservationId: string;
  competitorRooftopId: string;
  competitorListingId: string;
  vin: string;
  metric: "advertised" | "verified_comparable_total";
  currency: "USD";
  oldCents: Cents;
  newCents: Cents;
  decreaseCents: Cents;
  observedWindow: { from: ISOTime; to: ISOTime };
  classification: "price_decrease" | "price_increase" | "changed_offer";
  basisVersion: string;
  affectedOwnListingIds: string[];
}

export type ReportCoverage = "complete" | "partial" | "no_new_data" | "baseline_pending";

export interface MorningReport extends AutospyScope {
  schemaVersion: AutospySchema;
  id: string;
  version: string;
  localDate: string;
  timezone: string;
  deliveryRequestedLocalTime: string;
  generatedAt: ISOTime;
  coverage: ReportCoverage;
  selectedDealerIds: string[];
  freshDealerIds: string[];
  failedDealerIds: string[];
  staleDealerIds: string[];
  events: PriceChange[];
  distinctAffectedOwnListingIds: string[];
  /** Per selected competitor: run status and the latest source observation time, for the coverage table. */
  dealerCoverage?: Array<{ dealerId: string; status: string; latestObservationAt: ISOTime | null; reason: string | null }>;
}

export type TerritoryStatus = "preview" | "review_requested" | "hold" | "active" | "expired" | "conflict" | "unavailable";

export interface TerritorySummary {
  oem: string;
  territoryId: string;
  boundaryVersion: string;
  status: TerritoryStatus;
  effectiveAt: ISOTime | null;
  expiresAt: ISOTime | null;
  coveredRooftopIds: string[];
  coveredZips: string[];
}
