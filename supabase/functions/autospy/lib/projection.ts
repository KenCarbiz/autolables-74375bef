// GENERATED — do not edit.
// Mirror of src/lib/autospy/projection.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { PricePosition } from "./contracts.ts";
export interface ProjectionVehicle {
    vin: string;
    state: string;
    basis: PricePosition["basis"];
    ownCents: number | null;
    lowCents: number | null;
    lowDealerName: string | null;
    gapCents: number | null;
    vinRank: {
        position: number;
        of: number;
        tied: number;
    } | null;
    dealerPosition: {
        position: number;
        of: number;
    } | null;
    evidenceQuality: NonNullable<PricePosition["evidenceQuality"]>;
    latestDrop: {
        competitorName: string | null;
        previousCents: number;
        currentCents: number;
        observedAt: string;
    } | null;
}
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
