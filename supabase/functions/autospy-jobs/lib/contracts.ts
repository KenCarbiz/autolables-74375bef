// GENERATED — do not edit.
// Mirror of src/lib/autospy/contracts.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
export const AUTOSPY_SCHEMA = "autospy/1" as const;
export type AutospySchema = typeof AUTOSPY_SCHEMA;
export type ISOTime = string;
export type Cents = number;
export type AutospyPlan = "autospy" | "autospy_premium";
export type EvidenceState = "ready" | "baseline_pending" | "no_new_observation" | "partial" | "stale" | "no_comparables" | "ambiguous_price" | "missing_build" | "provider_unavailable" | "license_unavailable";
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
    liveChevroletReadEnabled?: boolean;
    morningReportsV2Enabled?: boolean;
    morningNotificationsV2Enabled?: boolean;
    liveReadOems?: string[];
    morningReportsV2Oems?: string[];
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
    subject: AutospyScope & {
        listingInstanceId: string;
        vin: string;
        condition: "new";
    };
    state: EvidenceState;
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
    evidenceQuality?: "current_verified" | "current_headline" | "partial" | "stale" | "none";
    broaderComparisons?: Array<{
        evidenceId: string;
        rooftopId: string;
        cents: Cents | null;
        difference: string;
    }>;
    excludedFromRankCount?: number;
    sourceWindow: {
        from: ISOTime | null;
        to: ISOTime | null;
    };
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
    observedWindow: {
        from: ISOTime;
        to: ISOTime;
    };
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
    dealerCoverage?: Array<{
        dealerId: string;
        status: string;
        latestObservationAt: ISOTime | null;
        reason: string | null;
    }>;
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
