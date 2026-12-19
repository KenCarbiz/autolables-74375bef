import type { PricePosition } from "./contracts.ts";

// One stored position as AutoFilm's staff projection row (autospy-staff/1).
// Rank and gap appear only when the engine produced an actionable rank;
// evidence quality is carried separately and never inferred from the rank.
export interface ProjectionVehicle {
  vin: string;
  state: string;
  basis: PricePosition["basis"];
  ownCents: number | null;
  lowCents: number | null;
  lowDealerName: string | null;
  gapCents: number | null;
  vinRank: { position: number; of: number; tied: number } | null;
  dealerPosition: { position: number; of: number } | null;
  evidenceQuality: NonNullable<PricePosition["evidenceQuality"]>;
  latestDrop: { competitorName: string | null; previousCents: number; currentCents: number; observedAt: string } | null;
}

/** Maps one stored position to the projection row. Pure, so the shape is testable without Deno. */
export function projectVehicle(p: PricePosition, names: Record<string, string>, drop: ProjectionVehicle["latestDrop"]): ProjectionVehicle {
  return {
    vin: p.subject.vin,
    state: p.state,
    basis: p.basis,
    ownCents: p.ownComparableCents,
    lowCents: p.lowestCompetitorComparableCents,
    lowDealerName: p.lowestCompetitorRooftopId ? names[p.lowestCompetitorRooftopId] ?? null : null,
    gapCents: p.rank ? p.gapCents : null,
    vinRank: p.rank ? { position: p.rank.position, of: p.rank.denominatorIncludesSubject, tied: p.rank.tiedCount } : null,
    dealerPosition: p.dealerRank ? { position: p.dealerRank.position, of: p.dealerRank.denominatorIncludesSubjectDealer } : null,
    evidenceQuality: p.evidenceQuality ?? (p.rank ? (p.basis === "verified_comparable_total" ? "current_verified" : "current_headline") : p.state === "stale" ? "stale" : "none"),
    latestDrop: drop,
  };
}

