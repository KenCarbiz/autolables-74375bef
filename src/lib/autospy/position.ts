import { AUTOSPY_SCHEMA, type AutospyScope, type Cents, type EvidenceState, type ISOTime, type MatchTier, type ObservationPrice, type PricePosition } from "./contracts.ts";
import { broaderDifference, isPrimaryTier, matchBuild, type BuildIdentity } from "./match.ts";

// One answer for "where does this new car sit against the selected dealers".
// The selected dealers are not the whole market, so nothing here says "best in
// market". VIN rank counts the subject once plus each eligible competitor VIN;
// dealer rank counts distinct rooftops by their lowest qualifying offer. Ties
// are reported: a tie shares the better position. Only fresh dealers' offers
// with no embedded conditional discount and a usable basis feed the actionable
// rank; the rest stay visible as evidence but are counted as excluded. Broader
// comparisons (same year and model, other trim or drivetrain) are listed apart
// and never ranked. When fees are not verified on every side the comparison falls
// back to advertised headline prices and says so; the two bases never mix.

export interface SubjectInput extends AutospyScope {
  listingInstanceId: string;
  vin: string;
  build: BuildIdentity;
  price: ObservationPrice;
}

export interface CompetitorEvidence {
  evidenceId: string;
  rooftopId: string;
  listingInstanceId: string;
  vin: string;
  build: BuildIdentity;
  price: ObservationPrice;
  observedAt: ISOTime | null;
}

export interface PositionInput {
  subject: SubjectInput;
  competitors: CompetitorEvidence[];
  selectedDealerIds: string[];
  freshDealerIds: string[];
  calculatedAt: ISOTime;
}

export type PositionBasis = PricePosition["basis"];

export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

const TIER_ORDER: Record<MatchTier, number> = { exact_build: 0, same_required_specs: 1, similar_equipment: 2, insufficient: 3 };

/** One row per VIN: the latest observation wins; a VIN claimed by two rooftops is dropped as conflicted. */
export function dedupeCompetitorVins(rows: CompetitorEvidence[]): { kept: CompetitorEvidence[]; conflicted: string[] } {
  const byVin = new Map<string, CompetitorEvidence[]>();
  for (const r of rows) {
    const vin = r.vin.trim().toUpperCase();
    if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) continue;
    byVin.set(vin, [...(byVin.get(vin) ?? []), { ...r, vin }]);
  }
  const kept: CompetitorEvidence[] = [];
  const conflicted: string[] = [];
  for (const [vin, list] of byVin) {
    if (new Set(list.map((r) => r.rooftopId)).size > 1) {
      conflicted.push(vin);
      continue;
    }
    kept.push(list.reduce((a, b) => (Date.parse(b.observedAt ?? "") > Date.parse(a.observedAt ?? "") ? b : a)));
  }
  return { kept, conflicted };
}

export function computePosition(input: PositionInput): PricePosition {
  const { subject } = input;
  const selected = new Set(input.selectedDealerIds.filter((d) => d !== subject.rooftopId));
  const fresh = input.freshDealerIds.filter((d) => selected.has(d));
  const reasons: string[] = [];

  const scoped = input.competitors.filter((c) => selected.has(c.rooftopId) && c.vin.toUpperCase() !== subject.vin.toUpperCase());
  const { kept, conflicted } = dedupeCompetitorVins(scoped);
  if (conflicted.length) reasons.push(`conflicted_vins:${conflicted.length}`);

  const freshSet = new Set(fresh);
  const matched = kept
    .map((c) => ({ c, m: matchBuild(subject.build, c.build) }))
    .filter((x): x is { c: CompetitorEvidence; m: { comparable: true; tier: MatchTier; reasons: string[] } } => x.m.comparable);
  const primaryAll = matched.filter((x) => isPrimaryTier(x.m.tier));
  const rankable = (c: CompetitorEvidence) =>
    freshSet.has(c.rooftopId) && c.price.basis !== "invalid" && !((c.price.conditionalDiscountsEmbeddedCents ?? 0) > 0);
  const primary = primaryAll.filter((x) => rankable(x.c));
  const excludedFromRankCount = primaryAll.length - primary.length;
  if (excludedFromRankCount) reasons.push(`excluded_from_rank:${excludedFromRankCount}`);
  const similarOnly = primary.length === 0 && matched.some((x) => x.m.tier === "similar_equipment");

  const allVerified = subject.price.basis === "verified" && primary.length > 0 && primary.every((x) => x.c.price.basis === "verified");
  const basis: PositionBasis = allVerified ? "verified_comparable_total" : "advertised_headline";
  if (!allVerified) reasons.push("advertised_basis_fees_unverified");
  const valueOf = (p: ObservationPrice): Cents | null =>
    basis === "verified_comparable_total" ? p.comparableTotalCents : p.scenario === subject.price.scenario || p.scenario === "unknown" || subject.price.scenario === "unknown" ? p.advertisedCents : null;

  const own = valueOf(subject.price);
  const priced = primary
    .map((x) => ({ ...x, v: valueOf(x.c.price) }))
    .filter((x): x is typeof x & { v: Cents } => x.v != null);
  const broaderComparisons = kept
    .map((c) => ({ c, d: broaderDifference(subject.build, c.build) }))
    .filter((x): x is { c: CompetitorEvidence; d: string } => x.d != null)
    .map(({ c, d }) => ({ evidenceId: c.evidenceId, rooftopId: c.rooftopId, cents: c.price.advertisedCents, difference: d }))
    .sort((a, b) => a.evidenceId.localeCompare(b.evidenceId));

  let state: EvidenceState = "ready";
  if (selected.size === 0 || input.competitors.length === 0) state = "baseline_pending";
  else if (fresh.length === 0) state = "stale";
  else if (own == null) state = "ambiguous_price";
  else if (priced.length === 0) state = "no_comparables";
  else if (fresh.length < selected.size) state = "partial";
  else if (basis === "advertised_headline") state = "ambiguous_price";
  if (similarOnly) reasons.push("similar_equipment_only");
  if (fresh.length < selected.size) reasons.push(`fresh_dealers:${fresh.length}_of_${selected.size}`);

  const lowest = priced.length ? priced.reduce((a, b) => (b.v < a.v || (b.v === a.v && TIER_ORDER[b.m.tier] < TIER_ORDER[a.m.tier]) ? b : a)) : null;
  const canRank = own != null && priced.length > 0 && state !== "stale";

  const rank = canRank
    ? {
        kind: "vin" as const,
        position: 1 + priced.filter((x) => x.v < (own as number)).length,
        denominatorIncludesSubject: priced.length + 1,
        tiedCount: priced.filter((x) => x.v === own).length,
      }
    : null;

  let dealerRank: PricePosition["dealerRank"] = null;
  if (canRank) {
    const mins = new Map<string, number>();
    for (const x of priced) mins.set(x.c.rooftopId, Math.min(mins.get(x.c.rooftopId) ?? Infinity, x.v));
    const values = [...mins.values()];
    dealerRank = {
      position: 1 + values.filter((v) => v < (own as number)).length,
      denominatorIncludesSubjectDealer: values.length + 1,
      tiedCount: values.filter((v) => v === own).length,
    };
  }

  const evidenceQuality: NonNullable<PricePosition["evidenceQuality"]> =
    priced.length === 0 ? (state === "stale" ? "stale" : "none")
      : state === "stale" ? "stale"
      : fresh.length < selected.size ? "partial"
      : basis === "verified_comparable_total" ? "current_verified" : "current_headline";

  const observed = priced.map((x) => x.c.observedAt).filter((t): t is string => !!t).sort();
  const evidenceRefs = priced.map((x) => x.c.evidenceId).sort();
  const matchTier: MatchTier = lowest ? lowest.m.tier : similarOnly ? "similar_equipment" : "insufficient";

  return {
    schemaVersion: AUTOSPY_SCHEMA,
    resultVersion: fnv1a([subject.listingInstanceId, basis, own ?? "", ...evidenceRefs, ...fresh.sort()].join("|")),
    subject: { tenantId: subject.tenantId, rooftopId: subject.rooftopId, oem: subject.oem, listingInstanceId: subject.listingInstanceId, vin: subject.vin, condition: "new" },
    state,
    basis,
    ownComparableCents: own,
    lowestCompetitorComparableCents: lowest ? lowest.v : null,
    lowestCompetitorRooftopId: lowest ? lowest.c.rooftopId : null,
    gapCents: own != null && lowest ? own - lowest.v : null,
    rank,
    dealerRank,
    matchTier,
    selectedDealerCount: selected.size,
    freshDealerCount: fresh.length,
    eligibleCompetitorVinCount: priced.length,
    evidenceQuality,
    broaderComparisons,
    excludedFromRankCount,
    sourceWindow: { from: observed[0] ?? null, to: observed[observed.length - 1] ?? null },
    calculatedAt: input.calculatedAt,
    evidenceRefs,
    reasons,
  };
}
