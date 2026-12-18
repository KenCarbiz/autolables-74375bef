import type { Cents, ObservationPrice, PriceScenario } from "./contracts.ts";
import { validCents } from "./money.ts";

// New-vehicle comparable price, basis nvc-1. Separate from the market engine's
// vehicle-only normalization on purpose: this one answers "what would a cash
// buyer pay before government fees" for a NEW car, so known mandatory dealer
// charges outside the headline are added, and conditional discounts the dealer
// already took off the headline (rebates a buyer may not qualify for) are added
// back. Tax, title and registration are never included. Anything not known
// leaves the comparable total null: an unverified total is never a verified one.
export const COMPARABLE_BASIS_VERSION = "nvc-1";

export interface PriceFacts {
  advertisedCents: Cents | null;
  scenario: PriceScenario;
  /** True when the headline already contains the mandatory dealer charges; null when not stated. */
  priceIncludesFees: boolean | null;
  /** Known mandatory dealer charges (doc fee and the like); null when not stated. */
  mandatoryFeesCents: Cents | null;
  /** Conditional discounts already taken off the headline; 0 when the offer states none, null when unknown. */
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
  if (f.scenario !== "cash") reasons.push(f.scenario === "unknown" ? "price_scenario_unknown" : "not_a_cash_price");
  if (f.priceIncludesFees == null) reasons.push("fee_inclusion_unknown");
  const outside = f.priceIncludesFees === true ? 0 : f.priceIncludesFees === false ? f.mandatoryFeesCents : null;
  if (f.priceIncludesFees === false && f.mandatoryFeesCents == null) reasons.push("mandatory_fees_unknown");
  if (f.conditionalDiscountsEmbeddedCents == null) reasons.push("conditional_discounts_unknown");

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
