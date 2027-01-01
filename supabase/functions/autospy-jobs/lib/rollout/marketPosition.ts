// GENERATED — do not edit.
// Mirror of src/lib/autospy/rollout/marketPosition.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { assessSufficiency, type FactoryConfiguration } from "./vinRegistry.ts";
import { stableHash } from "./collection.ts";
import type { Cents, NormalizedObservation } from "./types.ts";
export type MatchClass = "A_exact" | "B_similar" | "C_insufficient" | "D_not_comparable";
export interface MatchOutcome {
    cls: MatchClass;
    reasons: string[];
    basicComparable: boolean;
}
const up = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();
const codes = (c: FactoryConfiguration) => (c.optionCodes === null && c.packageCodes === null ? null : [...new Set([...(c.optionCodes ?? []), ...(c.packageCodes ?? [])].map(up))].sort());
export function configurationSignature(c: FactoryConfiguration): string | null {
    const k = codes(c);
    if (!c.make || !c.modelYear || !c.model || !c.trim || !c.drivetrain || k === null)
        return null;
    return [up(c.make), c.modelYear, up(c.model), up(c.trim), up(c.drivetrain), up(c.engine), up(c.body), k.join("+")].join("|");
}
const baseKey = (c: Pick<FactoryConfiguration, "make" | "modelYear" | "model">) => `${up(c.make)}|${c.modelYear ?? ""}|${up(c.model)}`;
export function classifyMatch(own: FactoryConfiguration, other: FactoryConfiguration): MatchOutcome {
    if (own.vin === other.vin)
        return { cls: "D_not_comparable", reasons: ["same_vin"], basicComparable: false };
    if (!own.make || !other.make || up(own.make) !== up(other.make))
        return { cls: "D_not_comparable", reasons: ["different_or_unknown_manufacturer"], basicComparable: false };
    if (own.modelYear === null || other.modelYear === null || own.modelYear !== other.modelYear)
        return { cls: "D_not_comparable", reasons: ["different_or_unknown_model_year"], basicComparable: false };
    if (!own.model || !other.model || up(own.model) !== up(other.model))
        return { cls: "D_not_comparable", reasons: ["different_or_unknown_model"], basicComparable: false };
    if (!own.trim || !other.trim)
        return { cls: "C_insufficient", reasons: ["trim_unknown"], basicComparable: false };
    if (up(own.trim) !== up(other.trim))
        return { cls: "D_not_comparable", reasons: ["different_trim"], basicComparable: false };
    const basic = assessSufficiency(own, "model_comparison").sufficient && assessSufficiency(other, "model_comparison").sufficient;
    if (!basic)
        return { cls: "C_insufficient", reasons: ["drivetrain_unknown"], basicComparable: false };
    const diffs: string[] = [];
    if (up(own.drivetrain) !== up(other.drivetrain))
        diffs.push("drivetrain_differs");
    if (own.engine && other.engine && up(own.engine) !== up(other.engine))
        diffs.push("powertrain_differs");
    if (own.body && other.body && up(own.body) !== up(other.body))
        diffs.push("body_differs");
    const a = codes(own), b = codes(other);
    if (a && b && a.join("+") !== b.join("+"))
        diffs.push("factory_packages_differ");
    if (own.totalMsrpCents !== null && other.totalMsrpCents !== null && own.totalMsrpCents !== other.totalMsrpCents && a && b && a.join("+") === b.join("+"))
        diffs.push("msrp_composition_differs");
    if (diffs.length)
        return { cls: "B_similar", reasons: diffs, basicComparable: true };
    if (!assessSufficiency(own, "exact_build").sufficient || !assessSufficiency(other, "exact_build").sufficient) {
        return { cls: "C_insufficient", reasons: ["installed_equipment_unverified"], basicComparable: true };
    }
    return { cls: "A_exact", reasons: ["verified_identical_factory_configuration"], basicComparable: true };
}
export interface PriceNormalization {
    advertisedCents: Cents | null;
    discountCents: Cents | null;
    comparableCents: Cents | null;
    disclosures: string[];
}
export function normalizePrice(o: NormalizedObservation, msrpCents: Cents | null): PriceNormalization {
    const disclosures: string[] = [];
    const advertised = o.advertisedCents;
    const msrp = msrpCents ?? o.msrpCents;
    const discount = advertised !== null && msrp !== null ? msrp - advertised : null;
    if (advertised === null)
        return { advertisedCents: null, discountCents: null, comparableCents: null, disclosures: ["advertised_price_unavailable"] };
    if (o.mandatoryFeesOutsideCents === null)
        disclosures.push("mandatory_charges_unknown");
    if (o.conditionalIncentivesEmbeddedCents === null)
        disclosures.push("incentive_conditions_unknown");
    if (o.dealerAddOnsOutsideCents === null)
        disclosures.push("dealer_addons_unverified");
    if (o.destinationIncluded === false)
        disclosures.push("destination_excluded");
    else if (o.destinationIncluded === null)
        disclosures.push("destination_treatment_unverified");
    const comparable = o.mandatoryFeesOutsideCents === null || o.conditionalIncentivesEmbeddedCents === null || o.destinationIncluded === false
        ? null
        : advertised + o.mandatoryFeesOutsideCents + (o.dealerAddOnsOutsideCents ?? 0) + o.conditionalIncentivesEmbeddedCents;
    return { advertisedCents: advertised, discountCents: discount, comparableCents: comparable, disclosures };
}
export type PositionColor = "red" | "light_red" | "gray" | "green" | "gold" | "blue";
export interface PositionPolicy {
    version: string;
    redAtOrBelow: Cents;
    lightRedBelow: Cents;
    grayWithin: Cents;
    goldAtOrAbove: Cents;
    retainAdvantage: Cents;
    maxIncrease: Cents;
    noIncreaseOverAgeDays: number | null;
    freshHours: number;
    includeSimilar: boolean;
}
export const POSITION_POLICY_V1: PositionPolicy = {
    version: "market-position-policy-1",
    redAtOrBelow: -30000,
    lightRedBelow: -10000,
    grayWithin: 10000,
    goldAtOrAbove: 30000,
    retainAdvantage: 20000,
    maxIncrease: 200000,
    noIncreaseOverAgeDays: null,
    freshHours: 36,
    includeSimilar: false,
};
export function colorFor(gap: Cents | null, proposal: Cents, p: PositionPolicy): PositionColor {
    if (gap === null)
        return "blue";
    if (gap <= p.redAtOrBelow)
        return "red";
    if (gap < -p.grayWithin)
        return "light_red";
    if (gap <= p.grayWithin)
        return "gray";
    if (gap >= p.goldAtOrAbove && proposal > 0)
        return "gold";
    return "green";
}
export function proposeRetention(gap: Cents | null, ageDays: number | null, p: PositionPolicy): {
    amount: Cents;
    reason: string;
} {
    if (gap === null)
        return { amount: 0, reason: "no_qualifying_comparison" };
    if (gap < p.goldAtOrAbove)
        return { amount: 0, reason: "advantage_below_review_threshold" };
    if (p.noIncreaseOverAgeDays !== null && ageDays !== null && ageDays > p.noIncreaseOverAgeDays)
        return { amount: 0, reason: "aged_unit_hold" };
    const amount = Math.min(gap - p.retainAdvantage, p.maxIncrease);
    return amount > 0 ? { amount, reason: "keeps_advantage_after_increase" } : { amount: 0, reason: "no_positive_proposal" };
}
export interface OwnSubject {
    observation: NormalizedObservation;
    config: FactoryConfiguration | null;
    ageDays: number | null;
}
export interface CompetitorOffer {
    observation: NormalizedObservation;
    config: FactoryConfiguration | null;
}
export interface VinPosition {
    stock: string | null;
    vin: string;
    rooftopId: string;
    model: string | null;
    trim: string | null;
    configurationSignature: string | null;
    ownAdvertisedCents: Cents | null;
    ownDiscountCents: Cents | null;
    ownComparableCents: Cents | null;
    qualifyingVehicles: number;
    qualifyingRooftops: number;
    deepestDiscountCents: Cents | null;
    lowestComparableCents: Cents | null;
    discountRank: number | null;
    priceRank: number | null;
    discountAdvantageCents: Cents | null;
    priceAdvantageCents: Cents | null;
    discountColor: PositionColor;
    priceColor: PositionColor;
    proposalCents: Cents;
    proposalReason: string;
    matches: {
        vin: string;
        rooftopId: string;
        cls: MatchClass;
        reasons: string[];
        comparableCents: Cents | null;
        discountCents: Cents | null;
        observedAt: string | null;
    }[];
    exclusions: Record<string, number>;
    freshestObservedAt: string | null;
    oldestObservedAt: string | null;
    disclosures: string[];
}
export interface PositionInput {
    asOf: string;
    own: OwnSubject[];
    competitors: CompetitorOffer[];
    watchlistRooftopIds: ReadonlySet<string>;
    sisterRooftopIds: ReadonlySet<string>;
    crossRooftopVins: ReadonlySet<string>;
    coverage: Record<string, "complete" | "incomplete" | "reused">;
    policy: PositionPolicy;
}
const ageHours = (iso: string | null, asOf: string) => (iso ? (Date.parse(asOf) - Date.parse(iso)) / 3600000 : Infinity);
export function computeMarketPosition(input: PositionInput) {
    const p = input.policy;
    const index = new Map<string, CompetitorOffer[]>();
    for (const c of input.competitors) {
        const k = c.config ? baseKey(c.config) : `?|${c.observation.vin}`;
        index.set(k, [...(index.get(k) ?? []), c]);
    }
    const vins: VinPosition[] = [];
    for (const s of [...input.own].sort((a, b) => a.observation.vin.localeCompare(b.observation.vin))) {
        const o = s.observation;
        const own = normalizePrice(o, s.config?.totalMsrpCents ?? null);
        const exclusions: Record<string, number> = {};
        const ex = (r: string) => { exclusions[r] = (exclusions[r] ?? 0) + 1; };
        const matches: VinPosition["matches"] = [];
        const qualifying: {
            c: CompetitorOffer;
            n: PriceNormalization;
        }[] = [];
        const candidates = s.config ? index.get(baseKey(s.config)) ?? [] : [];
        if (!s.config)
            ex("own_configuration_missing");
        for (const c of candidates) {
            const co = c.observation;
            if (!input.watchlistRooftopIds.has(co.rooftopId)) {
                ex("rooftop_not_on_watchlist");
                continue;
            }
            if (co.rooftopId === o.rooftopId || input.sisterRooftopIds.has(co.rooftopId)) {
                ex("own_or_sister_rooftop");
                continue;
            }
            if (co.condition !== "new" || !co.available) {
                ex("not_new_available");
                continue;
            }
            if (ageHours(co.observedAt, input.asOf) > p.freshHours) {
                ex("stale_observation");
                continue;
            }
            if (input.crossRooftopVins.has(co.vin)) {
                ex("cross_rooftop_conflict");
                continue;
            }
            if (co.duplicateConflict) {
                ex("equal_time_duplicate_conflict");
                continue;
            }
            const m = c.config && s.config ? classifyMatch(s.config, c.config) : { cls: "C_insufficient" as MatchClass, reasons: ["competitor_configuration_missing"], basicComparable: false };
            const n = normalizePrice(co, c.config?.totalMsrpCents ?? null);
            matches.push({ vin: co.vin, rooftopId: co.rooftopId, cls: m.cls, reasons: m.reasons, comparableCents: n.comparableCents, discountCents: n.discountCents, observedAt: co.observedAt });
            if (m.cls === "A_exact" || (p.includeSimilar && m.cls === "B_similar"))
                qualifying.push({ c, n });
            else
                ex(`match_${m.cls}`);
        }
        const priced = qualifying.filter((q) => q.n.comparableCents !== null).map((q) => q.n.comparableCents as number);
        const discounts = qualifying.filter((q) => q.n.discountCents !== null).map((q) => q.n.discountCents as number);
        const lowest = priced.length ? Math.min(...priced) : null;
        const deepest = discounts.length ? Math.max(...discounts) : null;
        const priceAdv = lowest !== null && own.comparableCents !== null ? lowest - own.comparableCents : null;
        const discAdv = deepest !== null && own.discountCents !== null ? own.discountCents - deepest : null;
        const rank = (mine: number | null, others: number[], lowerBetter: boolean) => mine === null || !others.length ? null : 1 + others.filter((x) => (lowerBetter ? x < mine : x > mine)).length;
        const proposal = proposeRetention(priceAdv, s.ageDays, p);
        const times = qualifying.map((q) => q.c.observation.observedAt).filter((t): t is string => !!t).sort();
        vins.push({
            stock: o.stock,
            vin: o.vin,
            rooftopId: o.rooftopId,
            model: s.config?.model ?? o.model,
            trim: s.config?.trim ?? o.trim,
            configurationSignature: s.config ? configurationSignature(s.config) : null,
            ownAdvertisedCents: own.advertisedCents,
            ownDiscountCents: own.discountCents,
            ownComparableCents: own.comparableCents,
            qualifyingVehicles: qualifying.length,
            qualifyingRooftops: new Set(qualifying.map((q) => q.c.observation.rooftopId)).size,
            deepestDiscountCents: deepest,
            lowestComparableCents: lowest,
            discountRank: rank(own.discountCents, discounts, false),
            priceRank: rank(own.comparableCents, priced, true),
            discountAdvantageCents: discAdv,
            priceAdvantageCents: priceAdv,
            discountColor: colorFor(discAdv, 0, p),
            priceColor: colorFor(priceAdv, proposal.amount, p),
            proposalCents: proposal.amount,
            proposalReason: proposal.reason,
            matches: matches.sort((a, b) => a.rooftopId.localeCompare(b.rooftopId) || a.vin.localeCompare(b.vin)),
            exclusions,
            freshestObservedAt: times.length ? times[times.length - 1] : null,
            oldestObservedAt: times[0] ?? null,
            disclosures: own.disclosures,
        });
    }
    return vins;
}
export type Measurement = "price" | "discount";
const gapOf = (v: VinPosition, m: Measurement) => (m === "price" ? v.priceAdvantageCents : v.discountAdvantageCents);
export function summarizeByModelTrim(vins: VinPosition[], m: Measurement, p: PositionPolicy) {
    const groups = new Map<string, VinPosition[]>();
    for (const v of vins)
        groups.set(`${v.model ?? "?"} ${v.trim ?? "?"}`, [...(groups.get(`${v.model ?? "?"} ${v.trim ?? "?"}`) ?? []), v]);
    return [...groups].map(([key, list]) => {
        const eligible = list.filter((v) => gapOf(v, m) !== null);
        const worst = [...eligible].sort((a, b) => (gapOf(a, m) as number) - (gapOf(b, m) as number) || a.vin.localeCompare(b.vin))[0] ?? null;
        const gap = worst ? gapOf(worst, m) : null;
        return { key, total: list.length, eligible: eligible.length, worstVin: worst?.vin ?? null, worstGapCents: gap, color: colorFor(gap, m === "price" ? worst?.proposalCents ?? 0 : 0, p) };
    }).sort((a, b) => (a.worstGapCents ?? Infinity) - (b.worstGapCents ?? Infinity) || a.key.localeCompare(b.key));
}
export function summarizeDealership(vins: VinPosition[], m: Measurement = "price") {
    const counts: Record<PositionColor, number> = { red: 0, light_red: 0, gray: 0, green: 0, gold: 0, blue: 0 };
    let potentialGrossRetentionCents = 0;
    for (const v of vins) {
        counts[m === "price" ? v.priceColor : v.discountColor]++;
        if (m === "price")
            potentialGrossRetentionCents += v.proposalCents;
    }
    const eligible = vins.length - counts.blue;
    const competitive = counts.gray + counts.green + counts.gold;
    return { total: vins.length, eligible, counts, material: counts.red, slight: counts.light_red, competitive, potentialGrossRetentionCents };
}
export const evidenceRevision = (vins: VinPosition[], policy: PositionPolicy) => `ev:${stableHash(JSON.stringify([policy, vins.map((v) => [v.vin, v.ownAdvertisedCents, v.matches.map((x) => [x.vin, x.comparableCents, x.observedAt])])]))}`;
