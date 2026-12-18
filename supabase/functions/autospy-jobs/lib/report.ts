// GENERATED — do not edit.
// Mirror of src/lib/autospy/report.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { AUTOSPY_SCHEMA, type AutospyScope, type Cents, type ISOTime, type MorningReport, type PriceChange, type ReportCoverage } from "./contracts.ts";
export type DealerRunStatus = "fresh" | "no_new_observation" | "stale" | "failed" | "baseline_pending" | "paused";
export interface ReportSettings {
    thresholdCents: Cents;
    scope: "all_rivals" | "own_match";
    includeDecreases: boolean;
    includeIncreases: boolean;
    includeChangedOffers: boolean;
    timezone: string;
    deliveryLocalTime: string;
}
export function isValidTimeZone(tz: string): boolean {
    if (!tz || typeof tz !== "string")
        return false;
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
        return true;
    }
    catch {
        return false;
    }
}
export function isValidLocalTime(t: string): boolean {
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
}
const parts = (instant: Date, tz: string) => {
    const p = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
    }).formatToParts(instant);
    const get = (t: string) => Number(p.find((x) => x.type === t)?.value);
    return { y: get("year"), m: get("month"), d: get("day"), h: get("hour"), min: get("minute"), s: get("second") };
};
export function localDateIn(instant: Date, tz: string): string {
    const { y, m, d } = parts(instant, tz);
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
export function zonedInstant(localDate: string, localTime: string, tz: string): Date {
    const [y, m, d] = localDate.split("-").map(Number);
    const [hh, mm] = localTime.split(":").map(Number);
    const want = Date.UTC(y, m - 1, d, hh, mm);
    let guess = want;
    for (let i = 0; i < 3; i++) {
        const p = parts(new Date(guess), tz);
        const seen = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
        const diff = want - seen;
        if (diff === 0)
            break;
        guess += diff;
    }
    return new Date(guess);
}
export function nextDelivery(after: Date, localTime: string, tz: string): Date {
    const today = localDateIn(after, tz);
    const first = zonedInstant(today, localTime, tz);
    if (first.getTime() > after.getTime())
        return first;
    const [y, m, d] = today.split("-").map(Number);
    const tomorrow = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    return zonedInstant(tomorrow, localTime, tz);
}
export function reportId(scope: AutospyScope, localDate: string): string {
    return `rpt:${scope.tenantId}:${scope.rooftopId}:${scope.oem}:${localDate}`;
}
export function reportCoverage(selectedDealerIds: string[], status: Record<string, DealerRunStatus>): {
    coverage: ReportCoverage;
    fresh: string[];
    failed: string[];
    stale: string[];
} {
    const active = selectedDealerIds.filter((d) => status[d] !== "paused");
    const fresh = active.filter((d) => status[d] === "fresh");
    const failed = active.filter((d) => status[d] === "failed" || status[d] === undefined);
    const stale = active.filter((d) => status[d] === "stale" || status[d] === "no_new_observation");
    let coverage: ReportCoverage;
    if (active.length === 0 || active.every((d) => status[d] === "baseline_pending"))
        coverage = "baseline_pending";
    else if (fresh.length === 0)
        coverage = "no_new_data";
    else if (fresh.length < active.length)
        coverage = "partial";
    else
        coverage = "complete";
    return { coverage, fresh, failed, stale };
}
export function eventPasses(e: PriceChange, s: ReportSettings): boolean {
    if (s.scope === "own_match" && e.affectedOwnListingIds.length === 0)
        return false;
    if (e.classification === "changed_offer")
        return s.includeChangedOffers;
    if (e.classification === "price_increase")
        return s.includeIncreases && -e.decreaseCents >= s.thresholdCents;
    return s.includeDecreases && e.decreaseCents >= s.thresholdCents;
}
export interface BuildReportInput extends AutospyScope {
    generatedAt: Date;
    settings: ReportSettings;
    selectedDealerIds: string[];
    dealerStatus: Record<string, DealerRunStatus>;
    events: PriceChange[];
    version?: number;
    latestObservationAt?: Record<string, string | null>;
    dealerReason?: Record<string, string | null>;
}
export function buildMorningReport(input: BuildReportInput): MorningReport & {
    allClear: boolean;
} {
    const scope = { tenantId: input.tenantId, rooftopId: input.rooftopId, oem: input.oem };
    const localDate = localDateIn(input.generatedAt, input.settings.timezone);
    const { coverage, fresh, failed, stale } = reportCoverage(input.selectedDealerIds, input.dealerStatus);
    const seen = new Set<string>();
    const events = input.events.filter((e) => {
        if (seen.has(e.id) || !input.selectedDealerIds.includes(e.competitorRooftopId))
            return false;
        seen.add(e.id);
        return eventPasses(e, input.settings);
    });
    const distinct = Array.from(new Set(events.flatMap((e) => e.affectedOwnListingIds))).sort();
    return {
        schemaVersion: AUTOSPY_SCHEMA,
        ...scope,
        id: reportId(scope, localDate),
        version: String(input.version ?? 1),
        localDate,
        timezone: input.settings.timezone,
        deliveryRequestedLocalTime: input.settings.deliveryLocalTime,
        generatedAt: input.generatedAt.toISOString() as ISOTime,
        coverage,
        selectedDealerIds: [...input.selectedDealerIds],
        freshDealerIds: fresh,
        failedDealerIds: failed,
        staleDealerIds: stale,
        events,
        distinctAffectedOwnListingIds: distinct,
        dealerCoverage: input.selectedDealerIds.map((d) => ({
            dealerId: d,
            status: input.dealerStatus[d] ?? "failed",
            latestObservationAt: (input.latestObservationAt?.[d] ?? null) as ISOTime | null,
            reason: input.dealerReason?.[d] ?? null,
        })),
        allClear: coverage === "complete" && events.length === 0,
    };
}
