// GENERATED — do not edit.
// Mirror of src/lib/autospy/rollout/spendGuard.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { Microusd } from "./types.ts";
import type { RuntimeEnvironment } from "./environment.ts";
export type SpendCategory = "startup_enrichment" | "recurring_enrichment" | "syndication" | "discovery" | "listing_detail" | "history";
export type LedgerState = "reserved" | "dispatched" | "settled" | "billing_uncertain" | "released" | "refused";
export type Priority = "essential" | "scheduled" | "discretionary";
export interface ContractRate {
    microusdPerUnit: Microusd;
    unit: "request" | "vin" | "page";
    basis: "contract";
    contractRef: string;
    maxUnitsPerRequest: number;
}
export interface Ceilings {
    accountMonthlyCalls: number;
    accountDailyMicrousd: Microusd;
    accountMonthlyMicrousd: Microusd;
    product: Record<string, Microusd>;
    rooftop: Record<string, Microusd>;
    category: Partial<Record<SpendCategory, Microusd>>;
    endpoint: Record<string, Microusd>;
    runMicrousd: Microusd;
    enrichmentJobMicrousd: Microusd;
    maxConcurrentReservedMicrousd: Microusd;
    syndicationPagesPerRunDay: number;
}
export interface Controls {
    environment: RuntimeEnvironment;
    releaseEnabled: boolean;
    emergencyStop: boolean;
    allowedCallers: readonly string[];
    rates: Record<string, ContractRate | undefined>;
    entitled: (product: string, rooftopId: string) => boolean;
}
export interface ReserveRequest {
    requestId: string;
    caller: string;
    environment: RuntimeEnvironment;
    product: string;
    tenantId: string;
    rooftopId: string;
    endpoint: string;
    category: SpendCategory;
    runId: string;
    units: number;
    estimateMicrousd?: Microusd;
    priority: Priority;
    at: string;
}
export interface LedgerEntry extends Omit<ReserveRequest, "estimateMicrousd"> {
    state: LedgerState;
    reservedMicrousd: Microusd;
    settledMicrousd: Microusd | null;
    reason: string | null;
}
export type ReserveAnswer = {
    granted: true;
    entry: LedgerEntry;
    replay: boolean;
} | {
    granted: false;
    reason: string;
};
export interface Alert {
    key: string;
    kind: string;
    severity: "info" | "warning" | "critical";
    scope: string;
    message: string;
    at: string;
    acknowledged: boolean;
    occurrences: number;
}
export const ALERT_THRESHOLDS = [0.5, 0.75, 0.9, 1] as const;
const THRESHOLD_SEVERITY: Record<number, Alert["severity"]> = { 0.5: "info", 0.75: "warning", 0.9: "critical", 1: "critical" };
export const PROPOSED_PILOT_CEILINGS: Ceilings = {
    accountMonthlyCalls: 3000,
    accountDailyMicrousd: 80000000,
    accountMonthlyMicrousd: 150000000,
    product: { autospy: 150000000 },
    rooftop: {},
    category: { startup_enrichment: 75000000, recurring_enrichment: 75000000, syndication: 75000000 },
    endpoint: {},
    runMicrousd: 2000000,
    enrichmentJobMicrousd: 75000000,
    maxConcurrentReservedMicrousd: 5000000,
    syndicationPagesPerRunDay: 2,
};
const monthOf = (iso: string) => iso.slice(0, 7);
const dayOf = (iso: string) => iso.slice(0, 10);
const OPEN: LedgerState[] = ["reserved", "dispatched", "billing_uncertain"];
const COUNTED: LedgerState[] = [...OPEN, "settled"];
const exposure = (e: LedgerEntry) => (e.state === "settled" ? e.settledMicrousd ?? e.reservedMicrousd : OPEN.includes(e.state) ? e.reservedMicrousd : 0);
export class SpendGuard {
    readonly ledger: LedgerEntry[] = [];
    readonly alerts = new Map<string, Alert>();
    constructor(public ceilings: Ceilings, public controls: Controls) { }
    private alert(key: string, kind: string, severity: Alert["severity"], scope: string, message: string, at: string) {
        const prior = this.alerts.get(key);
        if (prior)
            prior.occurrences++;
        else
            this.alerts.set(key, { key, kind, severity, scope, message, at, acknowledged: false, occurrences: 1 });
    }
    acknowledge(key: string): boolean {
        const a = this.alerts.get(key);
        if (!a)
            return false;
        a.acknowledged = true;
        return true;
    }
    private sum(at: string, pick: (e: LedgerEntry) => boolean, mode: "money" | "calls" = "money"): number {
        const m = monthOf(at);
        let t = 0;
        for (const e of this.ledger) {
            if (!COUNTED.includes(e.state) || monthOf(e.at) !== m || !pick(e))
                continue;
            t += mode === "money" ? exposure(e) : 1;
        }
        return t;
    }
    usage(at: string) {
        const day = dayOf(at);
        return {
            monthCalls: this.sum(at, () => true, "calls"),
            monthMicrousd: this.sum(at, () => true),
            dayMicrousd: this.sum(at, (e) => dayOf(e.at) === day),
            reservedMicrousd: this.ledger.filter((e) => e.state === "reserved" || e.state === "dispatched").reduce((a, e) => a + e.reservedMicrousd, 0),
            uncertainMicrousd: this.ledger.filter((e) => e.state === "billing_uncertain").reduce((a, e) => a + e.reservedMicrousd, 0),
            settledMicrousd: this.ledger.filter((e) => e.state === "settled" && monthOf(e.at) === monthOf(at)).reduce((a, e) => a + (e.settledMicrousd ?? 0), 0),
        };
    }
    private refuse(req: ReserveRequest, reason: string): ReserveAnswer {
        this.ledger.push({ ...req, state: "refused", reservedMicrousd: 0, settledMicrousd: null, reason });
        return { granted: false, reason };
    }
    reserve(req: ReserveRequest): ReserveAnswer {
        const prior = this.ledger.find((e) => e.requestId === req.requestId && e.state !== "refused");
        if (prior) {
            this.alert(`duplicate:${req.requestId}`, "duplicate_request", "warning", req.caller, `Duplicate reservation attempt for ${req.requestId}`, req.at);
            return { granted: true, entry: prior, replay: true };
        }
        const c = this.controls;
        if (req.environment !== c.environment) {
            this.alert(`env:${req.environment}:${monthOf(req.at)}`, "environment_mismatch", "critical", req.caller, `A ${req.environment} caller reached the ${c.environment} gateway`, req.at);
            return this.refuse(req, "environment_mismatch");
        }
        if (c.emergencyStop)
            return this.refuse(req, "emergency_stop");
        if (!c.releaseEnabled)
            return this.refuse(req, "release_closed");
        if (!c.allowedCallers.includes(req.caller))
            return this.refuse(req, "caller_not_authorized");
        const rate = c.rates[req.endpoint];
        if (!rate) {
            this.alert(`endpoint:${req.endpoint}`, "unknown_rate_or_endpoint", "critical", req.endpoint, `No contract rate for ${req.endpoint}`, req.at);
            return this.refuse(req, "unknown_rate");
        }
        if (rate.basis !== "contract" || !Number.isSafeInteger(rate.microusdPerUnit) || rate.microusdPerUnit < 0)
            return this.refuse(req, "unknown_rate");
        if (!c.entitled(req.product, req.rooftopId))
            return this.refuse(req, "not_entitled");
        if (!Number.isSafeInteger(req.units) || req.units < 1 || req.units > rate.maxUnitsPerRequest)
            return this.refuse(req, "request_size");
        const est = req.estimateMicrousd ?? 0;
        if (!Number.isSafeInteger(est) || est < 0)
            return this.refuse(req, "invalid_estimate");
        const amount = Math.max(rate.microusdPerUnit * req.units, est);
        const L = this.ceilings;
        const u = this.usage(req.at);
        if (u.monthCalls + 1 > L.accountMonthlyCalls)
            return this.refuse(req, "account_call_ceiling");
        if (req.category === "syndication") {
            const pages = this.ledger.filter((e) => e.category === "syndication" && COUNTED.includes(e.state) && dayOf(e.at) === dayOf(req.at)).length;
            if (pages + 1 > L.syndicationPagesPerRunDay) {
                this.alert(`pages:${dayOf(req.at)}`, "abnormal_page_count", "critical", "syndication", "Syndication page limit reached for the day", req.at);
                return this.refuse(req, "page_ceiling");
            }
        }
        const checks: [
            string,
            number,
            number | undefined
        ][] = [
            ["account_daily_ceiling", u.dayMicrousd, L.accountDailyMicrousd],
            ["account_monthly_ceiling", u.monthMicrousd, L.accountMonthlyMicrousd],
            ["product_ceiling", this.sum(req.at, (e) => e.product === req.product), L.product[req.product]],
            ["rooftop_ceiling", this.sum(req.at, (e) => e.rooftopId === req.rooftopId), L.rooftop[req.rooftopId]],
            ["category_ceiling", this.sum(req.at, (e) => e.category === req.category), L.category[req.category]],
            ["endpoint_ceiling", this.sum(req.at, (e) => e.endpoint === req.endpoint), L.endpoint[req.endpoint]],
            ["run_ceiling", this.ledger.filter((e) => e.runId === req.runId && COUNTED.includes(e.state)).reduce((a, e) => a + exposure(e), 0), req.category.endsWith("_enrichment") ? L.enrichmentJobMicrousd : L.runMicrousd],
            ["concurrent_exposure_ceiling", u.reservedMicrousd + u.uncertainMicrousd, L.maxConcurrentReservedMicrousd],
        ];
        for (const [reason, used, cap] of checks) {
            if (cap === undefined) {
                if (reason === "endpoint_ceiling")
                    continue;
                return this.refuse(req, `${reason}_unconfigured`);
            }
            if (used + amount > cap)
                return this.refuse(req, reason);
            if (req.priority === "discretionary" && reason !== "run_ceiling" && reason !== "concurrent_exposure_ceiling" && used + amount > cap * 0.9) {
                return this.refuse(req, "critical_threshold_discretionary");
            }
        }
        const entry: LedgerEntry = { ...req, state: "reserved", reservedMicrousd: amount, settledMicrousd: null, reason: null };
        delete (entry as {
            estimateMicrousd?: number;
        }).estimateMicrousd;
        this.ledger.push(entry);
        this.evaluateThresholds(req.at, req);
        return { granted: true, entry, replay: false };
    }
    private entry(id: string) {
        return this.ledger.find((e) => e.requestId === id && e.state !== "refused") ?? null;
    }
    dispatch(id: string): boolean {
        const e = this.entry(id);
        if (!e || e.state !== "reserved")
            return false;
        if (this.controls.emergencyStop || !this.controls.releaseEnabled) {
            e.state = "released";
            e.reason = this.controls.emergencyStop ? "emergency_stop_before_dispatch" : "release_closed_before_dispatch";
            return false;
        }
        e.state = "dispatched";
        return true;
    }
    settle(id: string, outcome: {
        kind: "answered";
        chargedMicrousd: Microusd;
    } | {
        kind: "no_answer";
    } | {
        kind: "never_sent";
    }, at: string): LedgerState | null {
        const e = this.entry(id);
        if (!e)
            return null;
        if (outcome.kind === "never_sent") {
            if (e.state !== "reserved")
                return e.state;
            e.state = "released";
            return e.state;
        }
        if (e.state !== "dispatched")
            return e.state;
        if (outcome.kind === "no_answer") {
            e.state = "billing_uncertain";
            this.alert(`uncertain:${id}`, "billing_uncertain", "warning", e.caller, `Billing uncertain for ${id}`, at);
            return e.state;
        }
        e.state = "settled";
        e.settledMicrousd = outcome.chargedMicrousd;
        if (outcome.chargedMicrousd > e.reservedMicrousd) {
            this.alert(`variance:${id}`, "invoice_variance", "critical", e.endpoint, `Charge above reservation for ${id}`, at);
        }
        this.evaluateThresholds(at, e);
        return e.state;
    }
    reconcile(id: string, chargedMicrousd: Microusd, evidenceRef: string): boolean {
        const e = this.entry(id);
        if (!e || e.state !== "billing_uncertain" || !evidenceRef.trim() || !Number.isSafeInteger(chargedMicrousd) || chargedMicrousd < 0)
            return false;
        e.state = "settled";
        e.settledMicrousd = chargedMicrousd;
        e.reason = `reconciled:${evidenceRef}`;
        return true;
    }
    stop(at: string) {
        this.controls.emergencyStop = true;
        this.alert(`stop:${at}`, "emergency_shutdown", "critical", "global", "Emergency shutdown engaged", at);
    }
    private evaluateThresholds(at: string, e: Pick<LedgerEntry, "product" | "rooftopId" | "category">) {
        const m = monthOf(at);
        const L = this.ceilings;
        const scopes: [
            string,
            number,
            number | undefined
        ][] = [
            ["account", this.sum(at, () => true), L.accountMonthlyMicrousd],
            ["account_calls", this.sum(at, () => true, "calls"), L.accountMonthlyCalls],
            [`product:${e.product}`, this.sum(at, (x) => x.product === e.product), L.product[e.product]],
            [`rooftop:${e.rooftopId}`, this.sum(at, (x) => x.rooftopId === e.rooftopId), L.rooftop[e.rooftopId]],
            [`category:${e.category}`, this.sum(at, (x) => x.category === e.category), L.category[e.category as SpendCategory]],
        ];
        for (const [scope, used, cap] of scopes) {
            if (!cap)
                continue;
            for (const t of ALERT_THRESHOLDS) {
                if (used >= cap * t)
                    this.alert(`threshold:${scope}:${t}:${m}`, "threshold", THRESHOLD_SEVERITY[t], scope, `${scope} reached ${t * 100}% of its ceiling`, at);
            }
        }
        const fc = forecastMonth(this.ledger, at);
        if (fc.projectedMicrousd > L.accountMonthlyMicrousd) {
            this.alert(`forecast:${m}`, "projected_overspend", "warning", "account", "Projected month-end spend exceeds the ceiling", at);
        }
        if (fc.todayMicrousd > 0 && fc.trailingDailyAverageMicrousd > 0 && fc.todayMicrousd > 3 * fc.trailingDailyAverageMicrousd) {
            this.alert(`spike:${dayOf(at)}`, "daily_spike", "warning", "account", "Today's spend is more than 3x the trailing daily average", at);
        }
    }
}
export function thresholdAmounts(ceiling: Microusd): Record<string, Microusd> {
    return Object.fromEntries(ALERT_THRESHOLDS.map((t) => [`${t * 100}%`, Math.round(ceiling * t)]));
}
export function forecastMonth(ledger: readonly LedgerEntry[], at: string) {
    const d = new Date(at);
    const y = d.getUTCFullYear(), mo = d.getUTCMonth();
    const daysInMonth = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
    const elapsed = d.getUTCDate();
    const m = monthOf(at), today = dayOf(at);
    let mtd = 0, todayTotal = 0, before = 0;
    for (const e of ledger) {
        if (!COUNTED.includes(e.state) || monthOf(e.at) !== m)
            continue;
        const x = exposure(e);
        mtd += x;
        if (dayOf(e.at) === today)
            todayTotal += x;
        else
            before += x;
    }
    const trailingDailyAverageMicrousd = elapsed > 1 ? Math.round(before / (elapsed - 1)) : 0;
    return { monthToDateMicrousd: mtd, todayMicrousd: todayTotal, trailingDailyAverageMicrousd, projectedMicrousd: Math.round((mtd / elapsed) * daysInMonth), daysInMonth, elapsed };
}
export interface NotificationAdapter {
    channel: "inbox" | "email" | "sms";
    send(alert: Alert): Promise<"sent" | "failed">;
}
export function simulatedNotifier(channel: NotificationAdapter["channel"], outbox: {
    channel: string;
    key: string;
}[]): NotificationAdapter {
    return { channel, async send(a) { outbox.push({ channel, key: a.key }); return "sent"; } };
}
export function notifierFor(channel: NotificationAdapter["channel"], env: RuntimeEnvironment, approved: {
    recipients: string[];
    configured: boolean;
} | null, real: NotificationAdapter | null, outbox: {
    channel: string;
    key: string;
}[]): NotificationAdapter {
    if (env !== "production" || !approved?.configured || !approved.recipients.length || !real)
        return simulatedNotifier(channel, outbox);
    return real;
}
