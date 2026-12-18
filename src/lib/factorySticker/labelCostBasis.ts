// Original-label fuel cost basis. A reproduction window sticker prints the
// annual fuel cost and 5-year comparison the way the original label did: at
// the fuel prices, mileage and average-vehicle figures EPA published for that
// model year, not fueleconomy.gov's current estimate (which EPA reprices every
// year). Only model years whose EPA guidance letter was read are listed; any
// other year prints the current estimate, dated and labelled as such.

export type LabelFuel = "regular" | "midgrade" | "premium" | "diesel" | "e85";

export interface LabelCostYear {
  /** Dollars per gallon by fuel grade, as listed in the EPA letter. */
  prices: Partial<Record<LabelFuel, number>>;
  averageMpg: number;
  averageFiveYearCost: number;
  source: string;
}

export const LABEL_ANNUAL_MILES = 15000;

export const LABEL_COST_YEARS: Readonly<Record<number, LabelCostYear>> = {
  2022: {
    prices: { regular: 2.35, midgrade: 2.7, premium: 2.95, diesel: 2.55, e85: 1.95 },
    averageMpg: 27, averageFiveYearCost: 6500,
    source: "EPA CD-2020-20 (Dec 28, 2020)",
  },
  2023: {
    prices: { regular: 2.95, midgrade: 3.4, premium: 3.65, diesel: 3.2, e85: 2.6 },
    averageMpg: 28, averageFiveYearCost: 8000,
    source: "EPA CD-2022-01 (Jan 3, 2022)",
  },
  2025: {
    prices: { regular: 3.5, midgrade: 4.0, premium: 4.25, diesel: 4.1, e85: 3.05 },
    averageMpg: 28, averageFiveYearCost: 9500,
    source: "EPA CD-2023-10 (Dec 21, 2023)",
  },
  2026: {
    prices: { regular: 3.3, midgrade: 3.8, premium: 4.15, diesel: 3.6, e85: 2.85 },
    averageMpg: 29, averageFiveYearCost: 8500,
    source: "EPA IACD-2025-03 (Apr 7, 2025)",
  },
  // Premium only, read off ten INFINITI MY2027 informational label copies
  // (13 Dec 2026: "29 MPG ... $8,000 ... $3.95 per gallon"); the other grades
  // wait for the MY2027 EPA letter itself.
  2027: {
    prices: { premium: 3.95 },
    averageMpg: 29, averageFiveYearCost: 8000,
    source: "MY2027 INFINITI label copies (premium); EPA MY2027 letter not yet read",
  },
};

/** The label fuel of an EPA record (fuelType "Premium", fuelType1 "Premium Gasoline", "Diesel"...). Null for electric, plug-in, CNG, hydrogen or unknown. */
export function labelFuelOf(fuelType: string | null | undefined): LabelFuel | null {
  const t = String(fuelType ?? "").toLowerCase().trim();
  if (!t || /electric|cng|natural gas|hydrogen| or /.test(t)) return null;
  if (/premium/.test(t)) return "premium";
  if (/midgrade/.test(t)) return "midgrade";
  if (/diesel/.test(t)) return "diesel";
  if (/^e85|ethanol/.test(t)) return "e85";
  if (/regular|gasoline/.test(t)) return "regular";
  return null;
}

/** EPA label rounding: nearest $50, an exact half rounding to the even multiple (ASTM). */
export function round50(dollars: number): number {
  const q = dollars / 50;
  const f = Math.floor(q);
  const frac = q - f;
  const r = Math.abs(frac - 0.5) < 1e-9 ? (f % 2 === 0 ? f : f + 1) : Math.round(q);
  return r * 50;
}

export type FuelCostBasis =
  | {
    kind: "original_label";
    modelYear: number;
    fuel: LabelFuel;
    pricePerGallon: number;
    averageMpg: number;
    averageFiveYearCost: number;
    annualMiles: number;
    source: string;
  }
  | { kind: "current_estimate"; asOf: string | null };

export interface LabelCost {
  annualFuelCost: number;
  /** Positive = saves vs the average new vehicle over 5 years; negative = spends more. */
  fiveYearCostDifference: number;
  basis: Extract<FuelCostBasis, { kind: "original_label" }>;
}

/**
 * The original label's annual cost and 5-year comparison for a single-fuel
 * gasoline, diesel or E85 vehicle, or null when the model year's EPA letter is
 * not on file or the vehicle is electric, plug-in or otherwise not priced per
 * gallon. Combined MPG is the EPA record's whole-number combined figure.
 */
export function originalLabelCost(modelYear: number | null, combinedMpg: number | null, fuelType: string | null): LabelCost | null {
  if (!modelYear || !combinedMpg || combinedMpg <= 0) return null;
  const year = LABEL_COST_YEARS[modelYear];
  const fuel = labelFuelOf(fuelType);
  const price = year && fuel ? year.prices[fuel] : undefined;
  if (!year || !fuel || price === undefined) return null;
  // The label's 5-year figure is five times the printed (rounded) annual cost:
  // 2027 QX60 24 MPG prints $2,450 and "spend $4,250" (8,000 - 5 x 2,450),
  // where the unrounded annual would give $4,350.
  const annual = round50((LABEL_ANNUAL_MILES / combinedMpg) * price);
  return {
    annualFuelCost: annual,
    fiveYearCostDifference: round50(year.averageFiveYearCost - 5 * annual),
    basis: {
      kind: "original_label", modelYear, fuel, pricePerGallon: price,
      averageMpg: year.averageMpg, averageFiveYearCost: year.averageFiveYearCost,
      annualMiles: LABEL_ANNUAL_MILES, source: year.source,
    },
  };
}

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const price2 = (n: number) => `$${n.toFixed(2)}`;

/** The cost sentence printed under the fuel economy box, matching the basis the figures above it use. */
export function fuelCostNote(basis: FuelCostBasis | null | undefined): string {
  if (basis?.kind === "original_label") {
    return `The average new vehicle gets ${basis.averageMpg} MPG and costs ${usd(basis.averageFiveYearCost)} to fuel over 5 years. Cost estimates are based on ${basis.annualMiles.toLocaleString("en-US")} miles per year at ${price2(basis.pricePerGallon)} per gallon.`;
  }
  const asOf = basis?.kind === "current_estimate" && basis.asOf ? new Date(basis.asOf) : null;
  const date = asOf && Number.isFinite(asOf.getTime())
    ? asOf.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    : null;
  return date
    ? `Cost estimates are current EPA estimates as of ${date}, not the figures printed on the original label.`
    : "Cost estimates are current EPA estimates, not the figures printed on the original label.";
}
