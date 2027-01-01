// GENERATED — do not edit.
// Mirror of src/lib/autospy/rollout/types.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
export type Cents = number;
export type Microusd = number;
export type Right = "permitted" | "limited" | "prohibited" | "unknown";
export type ISO = string;
export const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
export const isVin = (v: unknown): v is string => typeof v === "string" && VIN_RE.test(v);
export const isCount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
export const isIso = (s: unknown): s is ISO => typeof s === "string" && Number.isFinite(Date.parse(s));
export interface RooftopRef {
    rooftopId: string;
    tenantId: string;
    oem: string;
    provider: string;
    providerRooftopId: string | null;
    providerIdType: "mc_rooftop_id" | "dealer_id" | "location_id" | "website_id" | "provider_rooftop_id" | "unverified";
    idEvidenceRef: string | null;
    idVerifiedAt: ISO | null;
}
export type FieldSource = "oem_window_sticker" | "marketpass_factory_evidence" | "oem_inventory_configuration" | "neovin_installed" | "listing" | "dealer_feed";
export interface NormalizedObservation {
    provider: string;
    providerListingId: string;
    rooftopId: string;
    providerRooftopId: string;
    vin: string;
    condition: "new" | "used" | "certified" | "unknown";
    available: boolean;
    stock: string | null;
    modelYear: number | null;
    make: string | null;
    model: string | null;
    trim: string | null;
    drivetrain: string | null;
    powertrain: string | null;
    body: string | null;
    msrpCents: Cents | null;
    advertisedCents: Cents | null;
    mandatoryFeesOutsideCents: Cents | null;
    dealerAddOnsOutsideCents: Cents | null;
    conditionalIncentivesEmbeddedCents: Cents | null;
    destinationIncluded: boolean | null;
    observedAt: ISO | null;
    fetchedAt: ISO;
    sourceUrl: string | null;
    fieldSources: Record<string, FieldSource>;
    duplicateCount: number;
    duplicateConflict: boolean;
}
export type HealthState = "healthy" | "provider_unavailable" | "timeout" | "rate_limited" | "authentication_failure" | "stale_provider_data" | "partial_collection" | "budget_refused" | "licensing_restricted" | "administratively_disabled";
