// GENERATED — do not edit.
// Mirror of src/lib/autospy/match.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { MatchTier } from "./contracts.ts";
export interface BuildIdentity {
    year: number | null;
    make: string | null;
    model: string | null;
    trim: string | null;
    drivetrain: string | null;
    powertrain: string | null;
    body: string | null;
    options: string[] | null;
}
const norm = (s: string | null | undefined): string | null => {
    const v = (s ?? "").toString().trim().toLowerCase().replace(/\s+/g, " ");
    return v ? v : null;
};
export function normDrivetrain(s: string | null | undefined): string | null {
    const v = norm(s);
    if (!v)
        return null;
    if (/\b(awd|all[- ]wheel|4matic|xdrive|quattro|sh-awd|i-awd|intelligent awd)\b/.test(v))
        return "awd";
    if (/\b(4wd|4x4|four[- ]wheel)\b/.test(v))
        return "4wd";
    if (/\b(fwd|front[- ]wheel)\b/.test(v))
        return "fwd";
    if (/\b(rwd|rear[- ]wheel)\b/.test(v))
        return "rwd";
    return v;
}
export type MatchResult = {
    comparable: false;
    reason: string;
} | {
    comparable: true;
    tier: MatchTier;
    reasons: string[];
};
export function matchBuild(subject: BuildIdentity, other: BuildIdentity): MatchResult {
    const core: (keyof BuildIdentity)[] = ["year", "make", "model", "trim"];
    for (const k of core) {
        const a = k === "year" ? subject.year : norm(subject[k] as string | null);
        const b = k === "year" ? other.year : norm(other[k] as string | null);
        if (a == null || b == null)
            return { comparable: true, tier: "insufficient", reasons: [`${k}_unknown`] };
        if (a !== b)
            return { comparable: false, reason: `${k}_differs` };
    }
    const reasons: string[] = [];
    const specs: [
        string,
        string | null,
        string | null
    ][] = [
        ["drivetrain", normDrivetrain(subject.drivetrain), normDrivetrain(other.drivetrain)],
        ["powertrain", norm(subject.powertrain), norm(other.powertrain)],
        ["body", norm(subject.body), norm(other.body)],
    ];
    for (const [name, a, b] of specs) {
        if (a != null && b != null && a !== b)
            return { comparable: false, reason: `${name}_differs` };
        if (a == null || b == null)
            reasons.push(`${name}_unknown`);
    }
    if (reasons.length > 0)
        return { comparable: true, tier: "similar_equipment", reasons };
    if (subject.options && other.options && subject.options.length > 0) {
        const sa = new Set(subject.options.map((o) => o.trim().toUpperCase()));
        const sb = new Set(other.options.map((o) => o.trim().toUpperCase()));
        if (sa.size === sb.size && [...sa].every((o) => sb.has(o)))
            return { comparable: true, tier: "exact_build", reasons: [] };
        return { comparable: true, tier: "same_required_specs", reasons: ["options_differ"] };
    }
    return { comparable: true, tier: "same_required_specs", reasons: ["options_unverified"] };
}
export const isPrimaryTier = (t: MatchTier): boolean => t === "exact_build" || t === "same_required_specs";
const DIFF_LABEL: Record<string, string> = {
    trim_differs: "different trim",
    drivetrain_differs: "different drivetrain",
    powertrain_differs: "different powertrain",
    body_differs: "different body",
    drivetrain_unknown: "drivetrain not reported",
    powertrain_unknown: "powertrain not reported",
    body_unknown: "body not reported",
    trim_unknown: "trim not reported",
};
export function broaderDifference(subject: BuildIdentity, other: BuildIdentity): string | null {
    for (const k of ["year", "make", "model"] as const) {
        const a = k === "year" ? subject.year : norm(subject[k]);
        const b = k === "year" ? other.year : norm(other[k]);
        if (a == null || b == null || a !== b)
            return null;
    }
    const m = matchBuild(subject, other);
    if (!m.comparable)
        return DIFF_LABEL[m.reason] ?? m.reason.replace(/_/g, " ");
    if (isPrimaryTier(m.tier))
        return null;
    return m.reasons.map((r) => DIFF_LABEL[r] ?? r.replace(/_/g, " ")).join(", ");
}
