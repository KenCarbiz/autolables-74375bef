// GENERATED — do not edit.
// Mirror of src/lib/autospy/normalize.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { Cents, ObservationPrice, PriceScenario } from "./contracts.ts";
import { validCents } from "./money.ts";
export const COMPARABLE_BASIS_VERSION = "nvc-1";
export interface PriceFacts {
    advertisedCents: Cents | null;
    scenario: PriceScenario;
    priceIncludesFees: boolean | null;
    mandatoryFeesCents: Cents | null;
    conditionalDiscountsEmbeddedCents: Cents | null;
}
export function normalizeObservationPrice(f: PriceFacts): ObservationPrice {
    const reasons: string[] = [];
    const advertised = validCents(f.advertisedCents);
    const base = {
        currency: "USD" as const,
        advertisedCents: advertised,
        scenario: f.scenario,
        basisVersion: COMPARABLE_BASIS_VERSION,
        governmentFeesIncluded: false as const,
    };
    if (advertised == null) {
        return { ...base, comparableTotalCents: null, mandatoryChargesOutsideHeadlineCents: null, conditionalDiscountsEmbeddedCents: null, basis: "invalid", reasons: ["no_valid_advertised_price"] };
    }
    if (f.scenario !== "cash")
        reasons.push(f.scenario === "unknown" ? "price_scenario_unknown" : "not_a_cash_price");
    if (f.priceIncludesFees == null)
        reasons.push("fee_inclusion_unknown");
    const outside = f.priceIncludesFees === true ? 0 : f.priceIncludesFees === false ? f.mandatoryFeesCents : null;
    if (f.priceIncludesFees === false && f.mandatoryFeesCents == null)
        reasons.push("mandatory_fees_unknown");
    if (f.conditionalDiscountsEmbeddedCents == null)
        reasons.push("conditional_discounts_unknown");
    if (reasons.length > 0 || outside == null || f.conditionalDiscountsEmbeddedCents == null) {
        return { ...base, comparableTotalCents: null, mandatoryChargesOutsideHeadlineCents: outside ?? null, conditionalDiscountsEmbeddedCents: f.conditionalDiscountsEmbeddedCents, basis: "ambiguous", reasons };
    }
    return {
        ...base,
        comparableTotalCents: advertised + outside + f.conditionalDiscountsEmbeddedCents,
        mandatoryChargesOutsideHeadlineCents: outside,
        conditionalDiscountsEmbeddedCents: f.conditionalDiscountsEmbeddedCents,
        basis: "verified",
        reasons: [],
    };
}
