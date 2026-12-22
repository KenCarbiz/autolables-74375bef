import {
  approvedTemplateRoute, buildRenderLayout, fuelClassOf, templateBlocker,
  type ApprovedTemplateRoute, type FactoryStickerRenderData, type FactoryStickerTheme, type FuelClass,
} from "@/lib/factorySticker/render/contract.ts";
import type { LayoutModel } from "@/lib/factorySticker/render/layout.ts";
import type { VinIntelligenceReport } from "./contract";

// The make on the record selects its own theme (resolveRenderTheme), so the
// theme row carries no manufacturer and no manual template override.
const AUTOMATIC_THEME: FactoryStickerTheme = {
  oemThemeId: "oem-neutral",
  oemThemeVersion: "1",
  canonicalOemId: null,
  templateFamilyId: "factory-sticker-standard",
  templateVersion: "1.0.0",
  logoAssetId: null,
  logoAssetVersion: null,
  templateOverrideKey: null,
};

export interface FactRow {
  label: string;
  /** Null means the source did not provide it; the screen says so and prints no number. */
  value: string | null;
}

export interface StickerFacts {
  fuelClass: FuelClass | null;
  economy: FactRow[];
  /** Why there are no economy rows at all, when that is the case. */
  economyNote: string | null;
  safety: FactRow[];
  safetyNote: string | null;
  /** Plain statements of what the record lacks. Empty means nothing is missing. */
  gaps: string[];
}

export type PreparedSticker =
  | { kind: "ready"; model: LayoutModel; route: ApprovedTemplateRoute; facts: StickerFacts; buildMs: number }
  | { kind: "unsupported_template"; missing: string[]; facts: StickerFacts }
  | { kind: "needs_review"; detail: string; route: ApprovedTemplateRoute; facts: StickerFacts };

export const FUEL_LABEL: Record<FuelClass, string> = {
  gasoline: "Gasoline",
  diesel: "Diesel",
  hybrid: "Hybrid",
  phev: "Plug-in hybrid",
  ev: "Electric",
};

export function fuelClassFor(data: FactoryStickerRenderData): FuelClass | null {
  const stated = data.epa?.fuelType ?? data.neovin?.fuelType ?? null;
  const text = String(stated ?? "");
  // EPA names a plug-in hybrid "Gasoline and Electricity".
  if (/electric/i.test(text) && /gas|premium|regular|unleaded|e85|petrol|diesel/i.test(text) && !/hybrid/i.test(text)) return "phev";
  const cls = fuelClassOf(stated);
  return data.neovin?.hybridDecode && (cls === "gasoline" || cls === null) ? "hybrid" : cls;
}

const num = (n: number | null | undefined): number | null => (typeof n === "number" && Number.isFinite(n) ? n : null);
const first = (...values: Array<number | null | undefined>): number | null => {
  for (const v of values) { const n = num(v); if (n !== null) return n; }
  return null;
};
const unit = (n: number | null, suffix: string): string | null => (n === null ? null : `${n.toLocaleString("en-US")} ${suffix}`);
const dollars = (n: number | null): string | null => (n === null ? null : `$${Math.abs(n).toLocaleString("en-US")}`);
const outOfTen = (n: number | null): string | null => (n === null ? null : `${n} of 10`);

function economyRows(data: FactoryStickerRenderData, fuel: FuelClass | null): FactRow[] {
  const e = data.epa;
  if (!e) return [];
  const fiveYear = num(e.fiveYearCostDifference);
  const shared: FactRow[] = [
    { label: "Annual fuel cost", value: dollars(num(e.annualFuelCost)) },
    {
      label: "Five-year fuel cost against the average new vehicle",
      value: fiveYear === null ? null : fiveYear >= 0 ? `Saves ${dollars(fiveYear)}` : `Spends ${dollars(fiveYear)} more`,
    },
    { label: "Tailpipe CO2", value: unit(num(e.co2TailpipeGpm), "grams per mile") },
    { label: "Greenhouse gas rating", value: outOfTen(num(e.ghgScore)) },
    { label: "Smog rating", value: outOfTen(num(e.smogScore)) },
  ];
  if (fuel === "ev") {
    return [
      { label: "Combined", value: unit(first(e.combinedMpge, e.combined), "MPGe") },
      { label: "City", value: unit(num(e.city), "MPGe") },
      { label: "Highway", value: unit(num(e.highway), "MPGe") },
      { label: "Electric range", value: unit(first(e.electricRangeMiles, e.rangeMiles), "miles") },
      { label: "Energy use", value: unit(num(e.kwhPer100Miles), "kWh per 100 miles") },
      { label: "Charge time", value: unit(num(e.chargeTimeHours), "hours") },
      ...shared,
    ];
  }
  if (fuel === "phev") {
    return [
      { label: "Electricity and gasoline", value: unit(first(e.combinedMpge, e.combined), "MPGe") },
      { label: "Gasoline only", value: unit(num(e.gasCombinedMpg), "MPG") },
      { label: "Electric range", value: unit(first(e.electricRangeMiles, e.rangeMiles), "miles") },
      { label: "Total range", value: unit(num(e.totalRangeMiles), "miles") },
      { label: "Energy use", value: unit(num(e.kwhPer100Miles), "kWh per 100 miles") },
      ...shared,
    ];
  }
  return [
    { label: "Combined", value: unit(num(e.combined), "MPG") },
    { label: "City", value: unit(num(e.city), "MPG") },
    { label: "Highway", value: unit(num(e.highway), "MPG") },
    { label: "Fuel use", value: unit(num(e.gallonsPer100Miles), "gallons per 100 miles") },
    ...shared,
  ];
}

const stars = (n: number | null | undefined): string | null => {
  const v = num(n);
  return v === null ? null : `${v} of 5 stars`;
};

function safetyRows(data: FactoryStickerRenderData): FactRow[] {
  const s = data.safety;
  if (!s) return [];
  return [
    { label: "Overall", value: stars(s.overall) },
    { label: "Frontal crash, driver", value: stars(s.frontalDriver ?? s.frontal) },
    { label: "Frontal crash, passenger", value: stars(s.frontalPassenger ?? s.frontal) },
    { label: "Side crash, front seat", value: stars(s.sideFront ?? s.side) },
    { label: "Side crash, rear seat", value: stars(s.sideRear ?? s.side) },
    { label: "Rollover", value: stars(s.rollover) },
  ];
}

export function stickerFacts(data: FactoryStickerRenderData): StickerFacts {
  const fuelClass = fuelClassFor(data);
  const economy = economyRows(data, fuelClass);
  const safety = safetyRows(data);
  const gaps: string[] = [];

  const economyNote = data.epa ? null : "No EPA fuel economy record came back for this vehicle.";
  const safetyNote = data.nhtsaNotRated
    ? "NHTSA lists this vehicle as not rated."
    : data.safety ? null : "No verified NHTSA crash-test ratings came back for this vehicle.";

  if (!fuelClass) gaps.push("The fuel type is not stated, so no fuel panel can be chosen.");
  if (economyNote) gaps.push(economyNote);
  const missingEconomy = economy.filter((r) => r.value === null).length;
  if (missingEconomy) gaps.push(`${missingEconomy} of ${economy.length} fuel economy and environment values were not provided.`);
  if (safetyNote) gaps.push(safetyNote);
  const missingSafety = safety.filter((r) => r.value === null).length;
  if (missingSafety) gaps.push(`${missingSafety} of ${safety.length} crash-test categories are not rated.`);
  if (num(data.pricing.totalMsrp) === null) gaps.push("The total MSRP was not provided.");

  return { fuelClass, economy, economyNote, safety, safetyNote, gaps };
}

/**
 * Chooses the owner-approved template for the report and lays the page out.
 * A vehicle no approved template serves is refused here, with the reason; it
 * is never drawn on the generic layout or on another make's design.
 */
export function prepareSticker(report: VinIntelligenceReport, now: () => number = () => performance.now()): PreparedSticker {
  const data = report.renderData;
  const facts = stickerFacts(data);
  // A typical-for-trim record is one of several possible builds; choosing it
  // would be an arbitrary pick, even where a template happens to match.
  const route = data.generic ? null : approvedTemplateRoute(data, AUTOMATIC_THEME);
  if (!route) return { kind: "unsupported_template", missing: templateBlocker(data).missing, facts };

  const started = now();
  const model = buildRenderLayout(data, AUTOMATIC_THEME);
  const buildMs = now() - started;
  if (!model.fit.ok) return { kind: "needs_review", detail: model.fit.detail, route, facts };
  if (route.masterRouted && !("figmaMaster" in model.fit && model.fit.figmaMaster)) {
    return { kind: "needs_review", detail: "The approved template could not hold this vehicle's content on one page.", route, facts };
  }
  return { kind: "ready", model, route, facts, buildMs };
}
