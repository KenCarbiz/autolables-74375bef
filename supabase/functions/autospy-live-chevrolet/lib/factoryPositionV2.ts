// GENERATED — do not edit.
// Mirror of src/lib/autospy/factoryPositionV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { exactFactoryEvidence, msrpAdjustedHeadline, type BuildEvidence } from "./intelligenceV2.ts";
import { matchBuild } from "./match.ts";
import { computePosition, type PositionInput, type CompetitorEvidence } from "./position.ts";
import type { ObservationPrice } from "./contracts.ts";
export type FactoryInput = {
    position: PositionInput;
    subjectFactory: BuildEvidence | null;
    subjectMsrpCents: number | null;
    competitorFactory: ReadonlyMap<string, BuildEvidence>;
    competitorMsrpCents: ReadonlyMap<string, number>;
    maxObservationAgeMs: number;
};
const validMoney = (n: number | null): n is number => n !== null && Number.isSafeInteger(n) && n > 0;
const verifiedCash = (p: ObservationPrice) => p.currency === "USD" && p.scenario === "cash" && p.basis === "verified" &&
    p.conditionalDiscountsEmbeddedCents === 0 && validMoney(p.comparableTotalCents);
export function computeFactoryPosition(input: FactoryInput) {
    const p = input.position;
    const now = Date.parse(p.calculatedAt);
    if (!Number.isFinite(now) || !Number.isSafeInteger(input.maxObservationAgeMs) || input.maxObservationAgeMs <= 0)
        throw new Error("invalid_freshness");
    const selected = new Set(p.selectedDealerIds.filter(d => d !== p.subject.rooftopId));
    const fresh = new Set(p.freshDealerIds.filter(d => selected.has(d)));
    const scoped = p.competitors.filter(c => selected.has(c.rooftopId) && c.vin !== p.subject.vin);
    const counts = new Map<string, number>();
    for (const c of scoped)
        counts.set(c.vin, (counts.get(c.vin) ?? 0) + 1);
    const exact: CompetitorEvidence[] = [];
    const context: {
        evidenceId: string;
        rooftopId: string;
        vin: string;
        adjustedHeadlineCents: number;
        advertisedCents: number;
    }[] = [];
    const exclusions: {
        evidenceId: string;
        reason: string;
    }[] = [];
    for (const c of scoped) {
        const observed = Date.parse(c.observedAt ?? "");
        const exclude = (reason: string) => exclusions.push({ evidenceId: c.evidenceId, reason });
        if (counts.get(c.vin) !== 1) {
            exclude("duplicate_or_conflicting_vin");
            continue;
        }
        if (!fresh.has(c.rooftopId) || !Number.isFinite(observed) || observed > now || now - observed > input.maxObservationAgeMs) {
            exclude("stale_observation");
            continue;
        }
        const m = matchBuild(p.subject.build, c.build);
        if (!m.comparable || (m.tier !== "exact_build" && m.tier !== "same_required_specs")) {
            exclude("different_or_unknown_core_specs");
            continue;
        }
        const a = input.subjectFactory, b = input.competitorFactory.get(c.vin);
        if (a && b && a.vin === p.subject.vin && b.vin === c.vin && exactFactoryEvidence(a, b)) {
            if (verifiedCash(p.subject.price) && verifiedCash(c.price)) {
                exact.push({ ...c, build: { ...c.build, options: [...b.optionCodes!] } });
            }
            else
                exclude("unverified_cash_offer");
            continue;
        }
        exclude("factory_match_not_verified");
        const msrp = input.competitorMsrpCents.get(c.vin) ?? null;
        if (validMoney(input.subjectMsrpCents) && validMoney(msrp) && validMoney(c.price.advertisedCents) && c.price.scenario === "cash" && c.price.basis !== "invalid") {
            const adjusted = msrpAdjustedHeadline(c.price.advertisedCents, input.subjectMsrpCents, msrp);
            if (adjusted !== null)
                context.push({ evidenceId: c.evidenceId, rooftopId: c.rooftopId, vin: c.vin, adjustedHeadlineCents: adjusted, advertisedCents: c.price.advertisedCents });
        }
    }
    const result = computePosition({ ...p, selectedDealerIds: [...selected], freshDealerIds: [...fresh], subject: { ...p.subject, build: { ...p.subject.build, options: input.subjectFactory?.optionCodes ? [...input.subjectFactory.optionCodes] : null } }, competitors: exact });
    return { exactPosition: { ...result, matchTier: exact.length ? "exact_build" as const : result.matchTier }, adjustedContext: context, exclusions };
}
