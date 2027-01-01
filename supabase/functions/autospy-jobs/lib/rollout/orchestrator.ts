// GENERATED — do not edit.
// Mirror of src/lib/autospy/rollout/orchestrator.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { CollectionPlan, CollectionReceipt } from "./collection.ts";
import { stableHash } from "./collection.ts";
import { evidenceRevision, summarizeByModelTrim, summarizeDealership, type PositionPolicy, type VinPosition } from "./marketPosition.ts";
import type { Cents } from "./types.ts";
export type Step = "preflight" | "collect" | "enrich" | "position" | "qa" | "publish" | "report";
export const STEPS: Step[] = ["preflight", "collect", "enrich", "position", "qa", "publish", "report"];
export interface StepRecord<T = unknown> {
    cycleId: string;
    step: Step;
    status: "done" | "failed";
    output: T | null;
    error: string | null;
    attempts: number;
}
type MaybeAsync<T> = T | Promise<T>;
export interface CycleStore {
    claim(cycleId: string, worker: string, nowMs: number, leaseMs: number): MaybeAsync<boolean>;
    release(cycleId: string, worker: string): MaybeAsync<void>;
    getStep(cycleId: string, step: Step): MaybeAsync<StepRecord | undefined>;
    putStep(r: StepRecord): MaybeAsync<void>;
    putSnapshot(s: Snapshot): MaybeAsync<Snapshot>;
    getSnapshot(id: string): MaybeAsync<Snapshot | undefined>;
}
type Rpc = (name: string, args: Record<string, unknown>) => Promise<{
    data: unknown;
    error: {
        message: string;
    } | null;
}>;
export function rpcCycleStore(rpc: Rpc): CycleStore {
    const call = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
        const { data, error } = await rpc(name, args);
        if (error)
            throw new Error(`${name}: ${error.message}`);
        return data as T;
    };
    return {
        claim: (id, worker, now, lease) => call<boolean>("autospy_rollout_cycle_claim", { p_cycle_id: id, p_worker: worker, p_now: new Date(now).toISOString(), p_lease_ms: lease }),
        release: async (id, worker) => { await call("autospy_rollout_cycle_release", { p_cycle_id: id, p_worker: worker }); },
        getStep: async (id, step) => (await call<StepRecord | null>("autospy_rollout_cycle_get_step", { p_cycle_id: id, p_step: step })) ?? undefined,
        putStep: async (r) => { await call("autospy_rollout_cycle_put_step", { p_cycle_id: r.cycleId, p_step: r.step, p_status: r.status, p_output: r.output ?? null, p_error: r.error, p_attempts: r.attempts }); },
        putSnapshot: (s) => call<Snapshot>("autospy_rollout_snapshot_put", { p_snapshot_id: s.snapshotId, p_cycle_id: s.cycleId, p_rooftop_id: s.rooftopId, p_business_date: s.businessDate, p_body: s }),
        getSnapshot: async (id) => (await call<Snapshot | null>("autospy_rollout_snapshot_get", { p_snapshot_id: id })) ?? undefined,
    };
}
export function memoryCycleStore(): CycleStore & {
    steps: Map<string, StepRecord>;
    snapshots: Map<string, Snapshot>;
} {
    const leases = new Map<string, {
        worker: string;
        until: number;
    }>();
    const steps = new Map<string, StepRecord>();
    const snapshots = new Map<string, Snapshot>();
    return {
        steps,
        snapshots,
        claim(id, worker, now, lease) {
            const l = leases.get(id);
            if (l && l.worker !== worker && l.until > now)
                return false;
            leases.set(id, { worker, until: now + lease });
            return true;
        },
        release(id, worker) { if (leases.get(id)?.worker === worker)
            leases.delete(id); },
        getStep: (id, step) => steps.get(`${id}:${step}`),
        putStep: (r) => void steps.set(`${r.cycleId}:${r.step}`, { ...r }),
        putSnapshot(s) { const prior = snapshots.get(s.snapshotId); if (prior)
            return prior; snapshots.set(s.snapshotId, s); return s; },
        getSnapshot: (id) => snapshots.get(id),
    };
}
export interface Preflight {
    ok: boolean;
    reasons: string[];
    plan: CollectionPlan | null;
    ownFeedFresh: boolean;
}
export interface QaResult {
    quality: "complete" | "partial" | "stale";
    checks: Record<string, boolean>;
    issues: string[];
}
export interface Snapshot {
    snapshotId: string;
    cycleId: string;
    rooftopId: string;
    businessDate: string;
    timezone: string;
    asOf: string;
    policyVersion: string;
    evidenceRevision: string;
    quality: QaResult["quality"];
    coverage: Record<string, "complete" | "incomplete" | "reused">;
    vins: VinPosition[];
    modelTrimByPrice: ReturnType<typeof summarizeByModelTrim>;
    modelTrimByDiscount: ReturnType<typeof summarizeByModelTrim>;
    dealership: ReturnType<typeof summarizeDealership>;
    collection: {
        planId: string | null;
        pagesDispatched: number;
        billingUncertain: number;
    };
}
export interface CycleDeps {
    store: CycleStore;
    worker: string;
    nowMs: number;
    leaseMs?: number;
    rooftopId: string;
    businessDate: string;
    timezone: string;
    asOf: string;
    policy: PositionPolicy;
    preflight(): Promise<Preflight>;
    collect(plan: CollectionPlan): Promise<CollectionReceipt>;
    enrich(receipt: CollectionReceipt): Promise<{
        reused: number;
        queued: number;
        decoded: number;
    }>;
    position(receipt: CollectionReceipt): VinPosition[];
    publish(s: Snapshot): Promise<void>;
    report(s: Snapshot): Promise<void>;
}
export const cycleIdFor = (rooftopId: string, businessDate: string) => `cycle:${rooftopId}:${businessDate}`;
export function qualityAssurance(receipt: CollectionReceipt, vins: VinPosition[], watchlist: ReadonlySet<string>): QaResult {
    const issues: string[] = [];
    const scope = receipt.observations.every((o) => watchlist.has(o.rooftopId));
    if (!scope)
        issues.push("out_of_scope_observation");
    const arithmetic = vins.every((v) => (v.priceAdvantageCents === null || (v.lowestComparableCents !== null && v.ownComparableCents !== null && v.priceAdvantageCents === v.lowestComparableCents - v.ownComparableCents)) &&
        (v.discountAdvantageCents === null || (v.deepestDiscountCents !== null && v.ownDiscountCents !== null && v.discountAdvantageCents === v.ownDiscountCents - v.deepestDiscountCents)));
    if (!arithmetic)
        issues.push("arithmetic_mismatch");
    const coverage = Object.values(receipt.coverage);
    const complete = coverage.length > 0 && coverage.every((c) => c !== "incomplete");
    const anyFresh = coverage.some((c) => c === "complete");
    const spend = receipt.billingUncertain === 0;
    if (!spend)
        issues.push("billing_uncertain_open");
    const quality: QaResult["quality"] = !anyFresh && !coverage.includes("reused") ? "stale" : complete && scope && arithmetic ? "complete" : "partial";
    return { quality, checks: { scope, arithmetic, coverage: complete, spendReconciled: spend }, issues };
}
export async function runDailyCycle(d: CycleDeps, watchlist: ReadonlySet<string>): Promise<{
    status: "published" | "busy" | "halted" | "already_published";
    executed: Step[];
    snapshot: Snapshot | null;
    haltedAt: Step | null;
}> {
    const cycleId = cycleIdFor(d.rooftopId, d.businessDate);
    if (!(await d.store.claim(cycleId, d.worker, d.nowMs, d.leaseMs ?? 30 * 60000)))
        return { status: "busy", executed: [], snapshot: null, haltedAt: null };
    const executed: Step[] = [];
    try {
        if ((await d.store.getStep(cycleId, "report"))?.status === "done") {
            const id = (await d.store.getStep(cycleId, "publish"))?.output as string;
            return { status: "already_published", executed, snapshot: (await d.store.getSnapshot(id)) ?? null, haltedAt: null };
        }
        const run = async <T>(step: Step, fn: () => Promise<T>): Promise<T> => {
            const prior = (await d.store.getStep(cycleId, step)) as StepRecord<T> | undefined;
            if (prior?.status === "done")
                return prior.output as T;
            try {
                const output = await fn();
                await d.store.putStep({ cycleId, step, status: "done", output, error: null, attempts: (prior?.attempts ?? 0) + 1 });
                executed.push(step);
                return output;
            }
            catch (e) {
                await d.store.putStep({ cycleId, step, status: "failed", output: null, error: e instanceof Error ? e.message : "failed", attempts: (prior?.attempts ?? 0) + 1 });
                throw new HaltError(step);
            }
        };
        const pre = await run("preflight", () => d.preflight());
        if (!pre.ok || !pre.plan)
            throw new HaltError("preflight");
        const receipt = await run("collect", () => d.collect(pre.plan as CollectionPlan));
        await run("enrich", () => d.enrich(receipt));
        const vins = await run("position", async () => d.position(receipt));
        const qa = await run("qa", async () => qualityAssurance(receipt, vins, watchlist));
        const ev = evidenceRevision(vins, d.policy);
        const snapshot: Snapshot = {
            snapshotId: `snap:${d.rooftopId}:${d.businessDate}:${stableHash(ev)}`,
            cycleId,
            rooftopId: d.rooftopId,
            businessDate: d.businessDate,
            timezone: d.timezone,
            asOf: d.asOf,
            policyVersion: d.policy.version,
            evidenceRevision: ev,
            quality: qa.quality,
            coverage: receipt.coverage,
            vins,
            modelTrimByPrice: summarizeByModelTrim(vins, "price", d.policy),
            modelTrimByDiscount: summarizeByModelTrim(vins, "discount", d.policy),
            dealership: summarizeDealership(vins, "price"),
            collection: { planId: pre.plan?.planId ?? null, pagesDispatched: receipt.pagesDispatched, billingUncertain: receipt.billingUncertain },
        };
        const stored = await d.store.putSnapshot(snapshot);
        await run("publish", async () => { await d.publish(stored); return stored.snapshotId; });
        await run("report", async () => { await d.report(stored); return true; });
        return { status: "published", executed, snapshot: stored, haltedAt: null };
    }
    catch (e) {
        if (e instanceof HaltError)
            return { status: "halted", executed, snapshot: null, haltedAt: e.step };
        throw e;
    }
    finally {
        await d.store.release(cycleId, d.worker);
    }
}
class HaltError extends Error {
    constructor(public step: Step) { super(step); }
}
export function zonedInstant(date: string, hhmm: string, timeZone: string): string {
    const [h, m] = hhmm.split(":").map(Number);
    const guess = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), h, m);
    const offsetAt = (ms: number) => {
        const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
        return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute) - ms;
    };
    let t = guess - offsetAt(guess);
    t = guess - offsetAt(t);
    return new Date(t).toISOString();
}
export function dailySchedule(businessDate: string, timeZone: string) {
    return { preflightAt: zonedInstant(businessDate, "04:30", timeZone), reportTargetAt: zonedInstant(businessDate, "07:00", timeZone) };
}
export function reportReadiness(latestProviderObservedAt: string | null, businessDate: string, timeZone: string, nowIso: string) {
    const { reportTargetAt } = dailySchedule(businessDate, timeZone);
    const dayStart = zonedInstant(businessDate, "00:00", timeZone);
    const fresh = !!latestProviderObservedAt && Date.parse(latestProviderObservedAt) >= Date.parse(dayStart) - 24 * 3600000;
    const late = Date.parse(nowIso) > Date.parse(reportTargetAt);
    return { fresh, state: fresh ? (late ? "late_but_fresh" : "on_time") : late ? "late_waiting_for_provider" : "waiting_for_provider", reportTargetAt };
}
export interface CustomerSafeComparison {
    comparableCents: Cents;
    observedAt: string | null;
    label: string;
}
export interface CustomerSafeView {
    snapshotId: string;
    vin: string;
    stock: string | null;
    model: string | null;
    trim: string | null;
    ourAdvertisedCents: Cents | null;
    comparisons: CustomerSafeComparison[];
    capturedAt: string;
    claim: {
        kind: "lowest" | "not_lowest" | "unavailable";
        amountCents: Cents | null;
    };
}
export function customerSafeView(s: Snapshot, vin: string, labelFor: (rooftopId: string) => string): CustomerSafeView | null {
    const v = s.vins.find((x) => x.vin === vin);
    if (!v)
        return null;
    const comparisons = v.matches.filter((m) => m.cls === "A_exact" && m.comparableCents !== null)
        .map((m) => ({ comparableCents: m.comparableCents as number, observedAt: m.observedAt, label: labelFor(m.rooftopId) }))
        .sort((a, b) => a.comparableCents - b.comparableCents || a.label.localeCompare(b.label));
    const fresh = s.quality === "complete" && comparisons.length > 0 && v.priceAdvantageCents !== null;
    const claim: CustomerSafeView["claim"] = !fresh ? { kind: "unavailable", amountCents: null }
        : (v.priceAdvantageCents as number) >= 0 ? { kind: "lowest", amountCents: v.priceAdvantageCents } : { kind: "not_lowest", amountCents: null };
    return { snapshotId: s.snapshotId, vin: v.vin, stock: v.stock, model: v.model, trim: v.trim, ourAdvertisedCents: v.ownAdvertisedCents, comparisons, capturedAt: s.asOf, claim };
}
