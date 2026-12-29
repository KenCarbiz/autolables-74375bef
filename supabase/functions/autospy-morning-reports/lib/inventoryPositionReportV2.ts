// GENERATED — do not edit.
// Mirror of src/lib/autospy/inventoryPositionReportV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { AutospyScope, ObservationPrice } from "./contracts.ts";
import type { SubjectInput, CompetitorEvidence } from "./position.ts";
import { matchBuild } from "./match.ts";
import { exactFactoryEvidence, type BuildEvidence } from "./intelligenceV2.ts";
import { computeFactoryPosition } from "./factoryPositionV2.ts";
type SubjectRow = {
    subject: SubjectInput;
    stockNumber: string | null;
    priceObservedAt: string | null;
    factory: BuildEvidence | null;
    msrpCents: number | null;
};
type RivalRow = {
    evidence: CompetitorEvidence;
    factory: BuildEvidence | null;
    msrpCents: number | null;
    availability: "active" | "unavailable" | "unknown";
    expiresAt: string | null;
};
type DealerScope = {
    rooftopId: string;
    oem: string;
    status: "fresh" | "stale" | "failed" | "pending";
};
export type InventoryPositionInput = AutospyScope & {
    asOf: string;
    maxObservationAgeMs: number;
    subjects: readonly SubjectRow[];
    selectedDealers: readonly DealerScope[];
    competitors: readonly RivalRow[];
};
type PositionState = "above_lowest" | "at_lowest" | "below_lowest" | "insufficient_evidence";
const vinOK = (v: string) => /^[A-HJ-NPR-Z0-9]{17}$/.test(v);
const money = (v: number | null): v is number => v !== null && Number.isSafeInteger(v) && v > 0 && v <= 1000000000;
const validText = (v: string) => typeof v === "string" && v.trim().length > 0 && v === v.trim();
const time = (v: string | null) => v === null ? NaN : Date.parse(v);
const norm = (v: string | null | undefined) => v?.trim().toUpperCase() ?? "";
const headlineOK = (p: ObservationPrice) => p.currency === "USD" && p.scenario === "cash" && p.basis !== "invalid" && money(p.advertisedCents) &&
    (p.conditionalDiscountsEmbeddedCents === null || p.conditionalDiscountsEmbeddedCents === 0);
const knownTerms = (p: ObservationPrice) => p.basis === "verified" && p.conditionalDiscountsEmbeddedCents === 0 && money(p.comparableTotalCents);
function median(values: number[]): number | null {
    if (!values.length)
        return null;
    const sorted = [...values].sort((a, b) => a - b), i = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[i] : Math.round((sorted[i - 1] + sorted[i]) / 2);
}
export function buildInventoryPositionReport(input: InventoryPositionInput) {
    const now = time(input.asOf);
    if (![input.tenantId, input.rooftopId, input.oem].every(validText) || !Number.isFinite(now) ||
        !Number.isSafeInteger(input.maxObservationAgeMs) || input.maxObservationAgeMs <= 0 || input.maxObservationAgeMs > 86400000)
        throw Error("invalid_report_scope_or_freshness");
    if (input.selectedDealers.length > 10)
        throw Error("competitor_limit_exceeded");
    const selected = new Map<string, DealerScope>();
    for (const d of input.selectedDealers) {
        if (!validText(d.rooftopId) || d.rooftopId === input.rooftopId || selected.has(d.rooftopId) || norm(d.oem) !== norm(input.oem) ||
            !["fresh", "stale", "failed", "pending"].includes(d.status))
            throw Error("invalid_selected_dealer_scope");
        selected.set(d.rooftopId, d);
    }
    const selectedIds = [...selected.keys()].sort();
    const freshIds = selectedIds.filter(id => selected.get(id)?.status === "fresh");
    const coverage = selectedIds.length < 5 ? "setup_incomplete" : freshIds.length === selectedIds.length ? "complete" : "partial";
    const current = (v: string | null) => { const t = time(v); return Number.isFinite(t) && t <= now && now - t <= input.maxObservationAgeMs; };
    const ids = new Set<string>(), ownVins = new Set<string>();
    for (const { subject: s } of input.subjects) {
        if (s.tenantId !== input.tenantId || s.rooftopId !== input.rooftopId || norm(s.oem) !== norm(input.oem) || !validText(s.listingInstanceId) || ids.has(s.listingInstanceId))
            throw Error("invalid_or_duplicate_subject_scope");
        ids.add(s.listingInstanceId);
        const vin = norm(s.vin);
        if (vinOK(vin)) {
            if (ownVins.has(vin))
                throw Error("duplicate_subject_vin");
            ownVins.add(vin);
        }
    }
    const scoped = input.competitors.filter(({ evidence: c }) => selected.has(c.rooftopId) && norm(c.build.make) === norm(input.oem) && vinOK(c.vin) && !ownVins.has(c.vin));
    const counts = new Map<string, number>(), evidenceCounts = new Map<string, number>();
    for (const { evidence: c } of scoped) {
        counts.set(c.vin, (counts.get(c.vin) ?? 0) + 1);
        evidenceCounts.set(c.evidenceId, (evidenceCounts.get(c.evidenceId) ?? 0) + 1);
    }
    const candidates = scoped.filter(({ evidence: c, availability, expiresAt }) => counts.get(c.vin) === 1 && evidenceCounts.get(c.evidenceId) === 1 &&
        validText(c.evidenceId) && validText(c.listingInstanceId) && selected.get(c.rooftopId)?.status === "fresh" &&
        availability === "active" && current(c.observedAt) && Number.isFinite(time(expiresAt)) && time(expiresAt) > now);
    const rows = input.subjects.map(({ subject: s, stockNumber, priceObservedAt, factory, msrpCents }) => {
        const identity = { listingInstanceId: s.listingInstanceId, vin: s.vin, stockNumber, year: s.build.year, model: s.build.model, trim: s.build.trim };
        const ownPrice = money(s.price.advertisedCents) ? s.price.advertisedCents : null;
        const subjectCurrent = current(priceObservedAt);
        const validSubject = vinOK(s.vin) && norm(s.build.make) === norm(input.oem) && subjectCurrent && headlineOK(s.price);
        const matched = validSubject ? candidates.filter(({ evidence: c }) => {
            const m = matchBuild(s.build, c.build);
            return m.comparable && ["exact_build", "same_required_specs"].includes(m.tier) && !!factory && factory.vin === s.vin;
        }) : [];
        const exact = matched.filter(({ evidence: c, factory: b }) => !!factory && !!b && b.vin === c.vin && exactFactoryEvidence(factory, b));
        const offers = exact.filter(({ evidence: c }) => headlineOK(c.price)).map(({ evidence: c }) => ({
            vin: c.vin,
            rooftopId: c.rooftopId,
            evidenceId: c.evidenceId,
            observedAt: c.observedAt,
            advertisedCents: c.price.advertisedCents!,
            offerTermsVerified: knownTerms(c.price)
        })).sort((a, b) => a.advertisedCents - b.advertisedCents || a.vin.localeCompare(b.vin));
        const comparable = offers.length > 0 && validSubject && ownPrice !== null;
        const own = comparable ? ownPrice! : null;
        const lowest = offers.length > 0 ? offers[0] : null;
        const mins = new Map<string, number>();
        for (const o of offers)
            mins.set(o.rooftopId, Math.min(mins.get(o.rooftopId) ?? Infinity, o.advertisedCents));
        const best = [...mins.values()];
        const gap = own !== null && lowest ? own - lowest.advertisedCents : null;
        const position: PositionState = gap === null ? "insufficient_evidence" : gap > 0 ? "above_lowest" : gap < 0 ? "below_lowest" : "at_lowest";
        const reasons: string[] = [];
        if (!validSubject)
            reasons.push(!subjectCurrent ? "subject_price_not_current" : "subject_identity_or_price_unavailable");
        else if (!factory || !factory.verified || !factory.optionsComplete)
            reasons.push("factory_identity_unverified");
        if (coverage !== "complete")
            reasons.push(coverage);
        if (validSubject && offers.length === 0)
            reasons.push("no_qualified_comparables");
        if (comparable && (!knownTerms(s.price) || offers.some(o => !o.offerTermsVerified)))
            reasons.push("headline_offer_terms_unverified");
        if (exact.some(({ evidence: c }) => !headlineOK(c.price)))
            reasons.push("excluded_price_basis_or_conditions");
        const verifiedFactory = validSubject ? computeFactoryPosition({
            position: { subject: s, competitors: exact.map(x => x.evidence), selectedDealerIds: selectedIds, freshDealerIds: freshIds, calculatedAt: input.asOf },
            subjectFactory: factory,
            subjectMsrpCents: msrpCents,
            competitorFactory: new Map(exact.flatMap(x => x.factory ? [[x.evidence.vin, x.factory] as const] : [])),
            competitorMsrpCents: new Map(exact.flatMap(x => money(x.msrpCents) ? [[x.evidence.vin, x.msrpCents] as const] : [])),
            maxObservationAgeMs: input.maxObservationAgeMs
        }).exactPosition : null;
        return { ...identity, priceObservedAt, ownAdvertisedCents: ownPrice, subjectPriceCurrent: subjectCurrent, position, headline: { basis: "advertised_headline" as const, coverage, rankScope: coverage === "complete" ? "qualified_selected_dealers" as const : "observed_subset" as const, ownCents: own, lowestCompetitor: lowest, highestCompetitorCents: offers.length ? offers[offers.length - 1].advertisedCents : null, medianCompetitorCents: median(offers.map(o => o.advertisedCents)), gapToLowestCents: gap, vinRank: own === null ? null : { position: 1 + offers.filter(o => o.advertisedCents < own).length, denominatorIncludesSubject: offers.length + 1, tiedCount: offers.filter(o => o.advertisedCents === own).length }, dealerRank: own === null ? null : { position: 1 + best.filter(v => v < own).length, denominatorIncludesSubjectDealer: best.length + 1, tiedCount: best.filter(v => v === own).length }, comparableVinCount: offers.length, contributingDealerCount: mins.size, offers }, verifiedFactory, reasons, strategicAssessment: "requires_independent_rooftop_policy" as const };
    });
    const count = (state: PositionState) => rows.filter(r => r.position === state).length;
    const ranked = rows.length - count("insufficient_evidence");
    return { schema: "autospy-inventory-position-candidate/1" as const, scope: { tenantId: input.tenantId, rooftopId: input.rooftopId, oem: input.oem }, asOf: input.asOf, coverage: { state: coverage, selectedDealers: selectedIds.length, freshDealers: freshIds.length, selectedDealerIds: selectedIds, freshDealerIds: freshIds, excludedDuplicateOrAmbiguousVins: [...counts.values()].filter(n => n > 1).length, excludedStaleUnavailableOrUnadmitted: scoped.length - candidates.length }, totals: { inventory: rows.length, ranked, aboveLowest: count("above_lowest"), atLowest: count("at_lowest"), belowLowest: count("below_lowest"), insufficientEvidence: count("insufficient_evidence"), rankedPercent: rows.length ? Math.round(1000 * ranked / rows.length) / 10 : null, fullSelectedCoverageRanked: coverage === "complete" ? ranked : 0 }, rows };
}
