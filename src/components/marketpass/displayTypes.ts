import type { MarketPassPublicContract, PublicIndicator } from "@/lib/intelligence/marketPass/contracts";

export type MarketPassIndicator = PublicIndicator & {
  name: "Price Fairness" | "Vehicle Confidence";
};

export type MarketPassView = Omit<MarketPassPublicContract, "priceFairness" | "vehicleConfidence"> & {
  priceFairness: MarketPassPublicContract["priceFairness"] & MarketPassIndicator & {
    comparablesDescription: string | null;
  };
  vehicleConfidence: MarketPassPublicContract["vehicleConfidence"] & MarketPassIndicator;
};

/** AutoFilm's display names for the already projected public assessment. */
export function toAutoFilmDisplay(assessment: MarketPassPublicContract | null | undefined): MarketPassView | null {
  if (!assessment) return null;
  return {
    ...assessment,
    priceFairness: {
      ...assessment.priceFairness,
      name: "Price Fairness",
      comparablesDescription: assessment.priceFairness.comparables?.description ?? null,
    },
    vehicleConfidence: { ...assessment.vehicleConfidence, name: "Vehicle Confidence" },
  };
}
