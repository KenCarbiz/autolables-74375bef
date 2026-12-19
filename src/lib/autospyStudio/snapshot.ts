import { computePosition, fnv1a, type CompetitorEvidence } from "@/lib/autospy/position.ts";
import { matchBuild, isPrimaryTier } from "@/lib/autospy/match.ts";
import type { ObservationPrice } from "@/lib/autospy/contracts.ts";
import { STUDIO_SCHEMA } from "../../../supabase/functions/autospy-studio/policy.ts";
import type {
  ComparisonRow, CoverageCell, CoverageMatrix, OutputChoice, StudioCompetitor, StudioDealer, StudioOffer, StudioSnapshot, StudioVehicle, VinComparison,
} from "./types";

export const MIN_COMPETITORS = 5;
export const MAX_COMPETITORS = 10;
export const MIN_VINS = 5;
export const MAX_VINS = 10;

const headline = (cents: number): ObservationPrice => ({
  currency: "USD",
  advertisedCents: cents,
  comparableTotalCents: null,
  scenario: "unknown",
  mandatoryChargesOutsideHeadlineCents: null,
  conditionalDiscountsEmbeddedCents: null,
  basis: "ambiguous",
  basisVersion: "studio-headline/1",
  reasons: ["fees_unverified"],
  governmentFeesIncluded: false,
});

const NO_MATCH_TEXT: Record<string, string> = {
  drivetrain_differs: "Drivetrain differs",
  trim_differs: "Trim differs",
  model_differs: "Different model",
  powertrain_differs: "Engine differs",
  body_differs: "Body style differs",
  year_differs: "Model year differs",
};
export const noMatchText = (reason: string | null) => (reason ? NO_MATCH_TEXT[reason] ?? "No comparable build" : "No listing observed");

const MATCH_TEXT: Record<string, string> = {
  options_unverified: "Year, model, trim, drivetrain, engine and body match; options not verified",
  options_differ: "Required specs match; options differ",
};
export const matchReasonText = (reasons: string[], tier: string | null): string[] =>
  tier === "exact_build" ? ["Exact build: every verified option matches"] : reasons.map((r) => MATCH_TEXT[r] ?? r.replace(/_/g, " "));

export function compareVin(vehicle: StudioVehicle, dealer: Pick<StudioDealer, "id" | "name">, rivals: StudioCompetitor[], offers: StudioOffer[], calculatedAt: string): VinComparison {
  const rivalIds = rivals.map((r) => r.id);
  const fresh = rivals.filter((r) => r.feed === "observed").map((r) => r.id);
  const mine = offers.filter((x) => rivalIds.includes(x.rooftopId) && x.vin.slice(0, 11) === vehicle.vin.slice(0, 11));
  const evidence: CompetitorEvidence[] = mine.map((x) => ({
    evidenceId: x.evidenceId, rooftopId: x.rooftopId, listingInstanceId: x.evidenceId, vin: x.vin, build: x.build, price: headline(x.advertisedCents), observedAt: x.observedAt,
  }));
  const pos = computePosition({
    subject: { tenantId: "studio", rooftopId: dealer.id, oem: vehicle.build.make ?? "", listingInstanceId: vehicle.vin, vin: vehicle.vin, build: vehicle.build, price: headline(vehicle.priceCents) },
    competitors: evidence,
    selectedDealerIds: rivalIds,
    freshDealerIds: fresh,
    calculatedAt,
  });

  const rows: ComparisonRow[] = [];
  const subjectRow: ComparisonRow = {
    rooftopId: dealer.id, name: dealer.name, isSubject: true, distanceMiles: 0, cents: vehicle.priceCents, gapCents: 0, rank: null,
    matched: true, matchTier: null, matchReasons: [], noMatchReason: null, evidence: null,
  };
  for (const r of rivals) {
    const offer = mine.filter((x) => x.rooftopId === r.id).sort((a, z) => a.advertisedCents - z.advertisedCents);
    const best = offer.map((x) => ({ x, m: matchBuild(vehicle.build, x.build) })).find((y) => y.m.comparable && isPrimaryTier(y.m.tier));
    const fallback = offer[0] ?? null;
    if (best && r.feed === "observed") {
      const tier = best.m.comparable ? best.m.tier : null;
      rows.push({
        rooftopId: r.id, name: r.name, isSubject: false, distanceMiles: r.distanceMiles, cents: best.x.advertisedCents,
        gapCents: best.x.advertisedCents - vehicle.priceCents, rank: null, matched: true, matchTier: tier,
        matchReasons: best.m.comparable ? matchReasonText(best.m.reasons, tier) : [], noMatchReason: null, evidence: best.x,
      });
    } else {
      const m = fallback ? matchBuild(vehicle.build, fallback.build) : null;
      rows.push({
        rooftopId: r.id, name: r.name, isSubject: false, distanceMiles: r.distanceMiles, cents: fallback?.advertisedCents ?? null,
        gapCents: null, rank: null, matched: false, matchTier: null, matchReasons: [],
        noMatchReason: r.feed !== "observed" ? (r.feed === "stale" ? "Inventory not refreshed" : "No inventory feed") : fallback ? noMatchText(m && !m.comparable ? m.reason : null) : "No listing observed",
        evidence: fallback,
      });
    }
  }
  const ranked = [subjectRow, ...rows.filter((x) => x.matched)].sort((a, z) => (a.cents as number) - (z.cents as number) || Number(z.isSubject) - Number(a.isSubject));
  ranked.forEach((row) => { row.rank = 1 + ranked.filter((o) => (o.cents as number) < (row.cents as number)).length; });
  const unranked = rows.filter((x) => !x.matched).sort((a, z) => (a.distanceMiles ?? 0) - (z.distanceMiles ?? 0));

  const matchedRivals = ranked.filter((x) => !x.isSubject);
  const lowest = matchedRivals.reduce<ComparisonRow | null>((a, z) => (!a || (z.cents as number) < (a.cents as number) ? z : a), null);
  const drops = matchedRivals
    .filter((x) => x.evidence?.lastChange && x.evidence.lastChange.toCents < x.evidence.lastChange.fromCents)
    .sort((a, z) => Date.parse(z.evidence!.lastChange!.at) - Date.parse(a.evidence!.lastChange!.at));
  const top = drops[0];

  return {
    vin: vehicle.vin,
    label: vehicle.label,
    subjectCents: vehicle.priceCents,
    rank: pos.rank?.position ?? null,
    denominator: pos.rank?.denominatorIncludesSubject ?? 1,
    watchedRivals: rivals.length,
    matchedRivals: matchedRivals.length,
    lowestRivalCents: lowest?.cents ?? null,
    lowestRivalName: lowest?.name ?? null,
    gapToLowestCents: lowest ? vehicle.priceCents - (lowest.cents as number) : null,
    basis: pos.basis,
    state: pos.state,
    rows: [...ranked, ...unranked],
    headlineChange: top ? { rivalName: top.name, change: top.evidence!.lastChange!, belowSubjectCents: vehicle.priceCents - top.evidence!.lastChange!.toCents } : null,
  };
}

export function coverageMatrix(comparisons: VinComparison[], rivals: StudioCompetitor[]): CoverageMatrix {
  return {
    rivals: rivals.map((r) => ({ id: r.id, name: r.name })),
    rows: comparisons.map((cmp) => ({
      vin: cmp.vin,
      label: cmp.label,
      cells: rivals.map((r): CoverageCell => {
        const row = cmp.rows.find((x) => x.rooftopId === r.id);
        if (!row) return "not_observed";
        if (row.matched) return "matched";
        return row.evidence && r.feed === "observed" ? "no_match" : "not_observed";
      }),
    })),
  };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function deepFreeze<T>(v: T): T {
  if (v && typeof v === "object" && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v as Record<string, unknown>)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}

export interface SnapshotInput {
  dealer: StudioDealer;
  competitors: StudioCompetitor[];
  vehicles: StudioVehicle[];
  offers: StudioOffer[];
  outputs: OutputChoice;
  createdAt: string;
  sample: boolean;
}

export type SnapshotProblem = "rooftop_unconfirmed" | "oem_unconfirmed" | "competitor_count" | "vin_count" | "mixed_oem" | "no_output";

export function snapshotProblems(input: Omit<SnapshotInput, "offers" | "createdAt" | "sample">): SnapshotProblem[] {
  const p: SnapshotProblem[] = [];
  if (!input.dealer.rooftopConfirmed) p.push("rooftop_unconfirmed");
  if (!input.dealer.oemConfirmed) p.push("oem_unconfirmed");
  if (input.competitors.length < MIN_COMPETITORS || input.competitors.length > MAX_COMPETITORS) p.push("competitor_count");
  if (input.vehicles.length < MIN_VINS || input.vehicles.length > MAX_VINS) p.push("vin_count");
  const oem = input.dealer.oem.toLowerCase();
  if (input.competitors.some((c) => c.oem.toLowerCase() !== oem) || input.vehicles.some((v) => (v.build.make ?? "").toLowerCase() !== oem)) p.push("mixed_oem");
  const o = input.outputs;
  if (!o.site && !o.png.executive && !o.png.vin && !o.png.morning) p.push("no_output");
  return p;
}

/** One immutable snapshot. Previews and every export read this object and nothing else. */
export function buildSnapshot(input: SnapshotInput): StudioSnapshot {
  const problems = snapshotProblems(input);
  if (problems.length) throw new Error(`snapshot_blocked:${problems.join(",")}`);
  const { contact: _contact, rooftopConfirmed: _r, oemConfirmed: _o, ...dealer } = input.dealer;
  const comparisons = input.vehicles.map((v) => compareVin(v, dealer, input.competitors, input.offers, input.createdAt));
  const drops = comparisons.flatMap((cmp) => cmp.rows
    .filter((r) => r.matched && !r.isSubject && r.evidence?.lastChange && r.evidence.lastChange.toCents < r.evidence.lastChange.fromCents && Date.parse(input.createdAt) - Date.parse(r.evidence.lastChange.at) < 86_400_000)
    .map((r) => ({ rivalName: r.name, label: cmp.label, change: r.evidence!.lastChange! })));
  const observed = input.competitors.filter((c) => c.feed === "observed").length;
  const body = {
    schema: STUDIO_SCHEMA,
    createdAt: input.createdAt,
    sample: input.sample,
    dealer,
    competitors: input.competitors,
    vehicles: input.vehicles,
    comparisons,
    coverage: coverageMatrix(comparisons, input.competitors),
    outputs: input.outputs,
    morning: {
      date: input.createdAt.slice(0, 10),
      drops,
      coverageNote: observed === input.competitors.length
        ? `${observed} of ${input.competitors.length} watched dealers observed`
        : `Partial coverage: ${observed} of ${input.competitors.length} watched dealers observed. Not an all-clear.`,
    },
  };
  const fingerprint = fnv1a(canonical(body)) + fnv1a(canonical(body).split("").reverse().join(""));
  return deepFreeze({ ...body, id: `snap-${fingerprint.slice(0, 12)}`, fingerprint } as StudioSnapshot);
}
