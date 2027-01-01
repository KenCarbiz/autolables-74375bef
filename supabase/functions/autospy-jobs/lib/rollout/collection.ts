// GENERATED — do not edit.
// Mirror of src/lib/autospy/rollout/collection.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { AutospyTransport } from "../provider.ts";
import type { InventoryPageResult, ProviderAdapter } from "./adapter.ts";
import type { SpendGuard, SpendCategory } from "./spendGuard.ts";
import type { RuntimeEnvironment } from "./environment.ts";
import { isCount, type Microusd, type NormalizedObservation, type Right, type RooftopRef } from "./types.ts";
export const STANDARD_COMPETITORS = 5;
export const EXPANDED_COMPETITORS = 10;
export interface Watchlist {
    watchlistId: string;
    revision: number;
    tenantId: string;
    subscriber: RooftopRef;
    competitors: RooftopRef[];
    entitlement: {
        competitorTier: "standard" | "expansion";
        expansionApprovedBy: string | null;
    };
    approvedBy: string | null;
    effectiveFrom: string;
    effectiveUntil: string | null;
    ownInventory: {
        mode: "sftp";
        feedHealthy: boolean;
    } | {
        mode: "provider";
        authorizedBy: string | null;
        purpose: string | null;
    } | {
        mode: "none";
    };
}
export interface PlanInput {
    runDay: string;
    environment: RuntimeEnvironment;
    watchlists: Watchlist[];
    adapter: ProviderAdapter;
    expectedListings: Record<string, number | undefined>;
    alreadyCollected: ReadonlySet<string>;
    contractRevision: string;
    budgetRevision: string;
    maxPagesPerRun: number;
    pageSize?: number;
}
export interface PlannedBatch {
    batchKey: string;
    providerRooftopIds: string[];
    rooftopIds: string[];
    expectedListings: number;
    estimatedPages: number;
    sponsors: string[];
}
export interface CollectionPlan {
    planId: string;
    runDay: string;
    status: "ready" | "refused" | "nothing_to_collect";
    reasons: string[];
    batches: PlannedBatch[];
    estimatedPages: number;
    maxPages: number;
    pageMicrousd: Microusd | null;
    plannedExposureMicrousd: Microusd | null;
    ceilingExposureMicrousd: Microusd | null;
    reused: string[];
    refusedRooftops: {
        rooftopId: string;
        reason: string;
    }[];
    contractRevision: string;
    budgetRevision: string;
    pageSize: number;
}
export function stableHash(text: string): string {
    let h = 0xcbf29ce484222325n;
    for (let i = 0; i < text.length; i++) {
        h ^= BigInt(text.charCodeAt(i));
        h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
    }
    return h.toString(16).padStart(16, "0");
}
export function validateWatchlist(w: Watchlist, adapter: ProviderAdapter, at: string): string[] {
    const issues: string[] = [];
    const cap = w.entitlement.competitorTier === "expansion" && w.entitlement.expansionApprovedBy ? EXPANDED_COMPETITORS : STANDARD_COMPETITORS;
    if (w.competitors.length > cap)
        issues.push("competitor_limit_exceeded");
    if (!w.approvedBy)
        issues.push("watchlist_not_approved");
    if (Date.parse(w.effectiveFrom) > Date.parse(at) || (w.effectiveUntil && Date.parse(w.effectiveUntil) <= Date.parse(at)))
        issues.push("watchlist_not_effective");
    const ids = w.competitors.map((c) => c.rooftopId);
    if (new Set(ids).size !== ids.length)
        issues.push("duplicate_competitor");
    const pids = w.competitors.map((c) => c.providerRooftopId).filter(Boolean);
    if (new Set(pids).size !== pids.length)
        issues.push("duplicate_provider_rooftop");
    if (ids.includes(w.subscriber.rooftopId) || (w.subscriber.providerRooftopId && pids.includes(w.subscriber.providerRooftopId)))
        issues.push("subscriber_listed_as_competitor");
    if (w.competitors.some((c) => c.oem.toUpperCase() !== w.subscriber.oem.toUpperCase()))
        issues.push("cross_oem_competitor");
    for (const c of w.competitors) {
        const v = adapter.validateRooftop(c);
        if (!v.ok)
            issues.push(`competitor_${c.rooftopId}:${v.reason}`);
    }
    return issues;
}
export function planCollection(input: PlanInput): CollectionPlan {
    const caps = input.adapter.getCapabilities();
    const pageSize = input.pageSize ?? caps.maxRowsPerPage;
    const at = `${input.runDay}T00:00:00.000Z`;
    const base = {
        runDay: input.runDay,
        batches: [] as PlannedBatch[],
        estimatedPages: 0,
        maxPages: input.maxPagesPerRun,
        pageMicrousd: caps.billing.inventoryPageMicrousd,
        plannedExposureMicrousd: null as number | null,
        ceilingExposureMicrousd: null as number | null,
        reused: [] as string[],
        refusedRooftops: [] as {
            rooftopId: string;
            reason: string;
        }[],
        contractRevision: input.contractRevision,
        budgetRevision: input.budgetRevision,
        pageSize,
    };
    const reasons: string[] = [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.runDay))
        reasons.push("invalid_run_day");
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > caps.maxRowsPerPage)
        reasons.push("invalid_page_size");
    if (!Number.isSafeInteger(input.maxPagesPerRun) || input.maxPagesPerRun < 1)
        reasons.push("invalid_page_limit");
    if (!input.contractRevision.trim())
        reasons.push("missing_contract_revision");
    if (!input.budgetRevision.trim())
        reasons.push("missing_budget_revision");
    if (!caps.inventorySyndication)
        reasons.push("provider_cannot_syndicate");
    const tenants = new Set(input.watchlists.map((w) => w.tenantId));
    const reuse: Right = caps.licensing.crossTenantReuse;
    if (tenants.size > 1 && reuse !== "permitted")
        reasons.push("cross_tenant_reuse_not_permitted");
    const sponsorsByRooftop = new Map<string, Set<string>>();
    const refByRooftop = new Map<string, RooftopRef>();
    for (const w of input.watchlists) {
        const issues = validateWatchlist(w, input.adapter, at);
        if (issues.length) {
            reasons.push(...issues.map((i) => `${w.watchlistId}:${i}`));
            continue;
        }
        const wanted = [...w.competitors];
        if (w.ownInventory.mode === "provider") {
            if (!w.ownInventory.authorizedBy || !w.ownInventory.purpose)
                reasons.push(`${w.watchlistId}:own_provider_collection_unauthorized`);
            else {
                const v = input.adapter.validateRooftop(w.subscriber);
                if (v.ok)
                    wanted.push(w.subscriber);
                else
                    base.refusedRooftops.push({ rooftopId: w.subscriber.rooftopId, reason: v.reason });
            }
        }
        for (const r of wanted) {
            if (input.alreadyCollected.has(r.rooftopId)) {
                if (!base.reused.includes(r.rooftopId))
                    base.reused.push(r.rooftopId);
                continue;
            }
            const s = sponsorsByRooftop.get(r.rooftopId) ?? new Set<string>();
            s.add(w.watchlistId);
            sponsorsByRooftop.set(r.rooftopId, s);
            refByRooftop.set(r.rooftopId, r);
        }
    }
    if (reasons.length)
        return { ...base, planId: `plan:${input.runDay}:refused`, status: "refused", reasons: [...new Set(reasons)], batches: [] };
    const items = [...refByRooftop.values()].map((r) => {
        const n = input.expectedListings[r.rooftopId];
        return { r, n: isCount(n) ? n : pageSize };
    }).sort((a, b) => b.n - a.n || a.r.rooftopId.localeCompare(b.r.rooftopId));
    const bins: {
        refs: RooftopRef[];
        n: number;
    }[] = [];
    for (const it of items) {
        const fit = bins.find((b) => b.refs.length < caps.maxRooftopIdsPerRequest && (b.n + it.n <= pageSize || Math.ceil((b.n + it.n) / pageSize) === Math.ceil(b.n / pageSize)));
        if (fit) {
            fit.refs.push(it.r);
            fit.n += it.n;
        }
        else
            bins.push({ refs: [it.r], n: it.n });
    }
    const batches: PlannedBatch[] = bins.map((b) => {
        const refs = [...b.refs].sort((x, y) => (x.providerRooftopId as string).localeCompare(y.providerRooftopId as string));
        const providerRooftopIds = refs.map((r) => r.providerRooftopId as string);
        return {
            batchKey: `batch:${stableHash(providerRooftopIds.join(","))}`,
            providerRooftopIds,
            rooftopIds: refs.map((r) => r.rooftopId),
            expectedListings: b.n,
            estimatedPages: Math.max(1, Math.ceil(b.n / pageSize)),
            sponsors: [...new Set(refs.flatMap((r) => [...(sponsorsByRooftop.get(r.rooftopId) ?? [])]))].sort(),
        };
    }).sort((a, b) => a.batchKey.localeCompare(b.batchKey));
    const estimatedPages = batches.reduce((a, b) => a + b.estimatedPages, 0);
    const planId = `plan:${input.runDay}:${stableHash(JSON.stringify([input.contractRevision, input.budgetRevision, pageSize, batches.map((b) => b.providerRooftopIds)]))}`;
    if (!batches.length)
        return { ...base, planId, status: "nothing_to_collect", reasons: [], batches };
    const rate = caps.billing.inventoryPageMicrousd;
    const planned = input.adapter.estimateMaximumCost(estimatedPages, 0);
    const ceiling = input.adapter.estimateMaximumCost(input.maxPagesPerRun, 0);
    const out: CollectionPlan = { ...base, planId, status: "ready", reasons: [], batches, estimatedPages, pageMicrousd: rate, plannedExposureMicrousd: planned, ceilingExposureMicrousd: ceiling };
    if (planned === null)
        return { ...out, status: "refused", reasons: ["unknown_rate"] };
    if (estimatedPages > input.maxPagesPerRun)
        return { ...out, status: "refused", reasons: ["page_limit_exceeded"] };
    return out;
}
export interface DedupeResult {
    observations: NormalizedObservation[];
    duplicatesCollapsed: number;
    equalTimeConflicts: string[];
    crossRooftopVins: string[];
}
export function dedupeAdvertisements(input: readonly NormalizedObservation[]): DedupeResult {
    const byKey = new Map<string, NormalizedObservation>();
    let collapsed = 0;
    const conflicts = new Set<string>();
    const t = (o: NormalizedObservation) => (o.observedAt ? Date.parse(o.observedAt) : -Infinity);
    for (const o of input) {
        const key = `${o.rooftopId}|${o.vin}`;
        const prior = byKey.get(key);
        if (!prior) {
            byKey.set(key, { ...o });
            continue;
        }
        collapsed++;
        const count = prior.duplicateCount + o.duplicateCount + 1;
        let keep = prior;
        if (t(o) > t(prior))
            keep = o;
        else if (t(o) === t(prior)) {
            if (o.advertisedCents !== prior.advertisedCents || o.msrpCents !== prior.msrpCents)
                conflicts.add(key);
            keep = o.providerListingId < prior.providerListingId ? o : prior;
        }
        byKey.set(key, { ...keep, duplicateCount: count, duplicateConflict: conflicts.has(key) || prior.duplicateConflict });
    }
    const observations = [...byKey.values()].sort((a, b) => a.rooftopId.localeCompare(b.rooftopId) || a.vin.localeCompare(b.vin));
    const rooftopsByVin = new Map<string, Set<string>>();
    for (const o of observations)
        rooftopsByVin.set(o.vin, (rooftopsByVin.get(o.vin) ?? new Set()).add(o.rooftopId));
    const crossRooftopVins = [...rooftopsByVin].filter(([, s]) => s.size > 1).map(([v]) => v).sort();
    return { observations, duplicatesCollapsed: collapsed, equalTimeConflicts: [...conflicts].sort(), crossRooftopVins };
}
export interface CollectionReceipt {
    planId: string;
    status: "complete" | "partial" | "refused" | "replayed";
    pagesDispatched: number;
    pagesRefused: number;
    billingUncertain: number;
    issues: string[];
    observations: NormalizedObservation[];
    coverage: Record<string, "complete" | "incomplete" | "reused">;
    dedupe: Omit<DedupeResult, "observations"> | null;
}
export interface ExecuteOptions {
    plan: CollectionPlan;
    adapter: ProviderAdapter;
    transport: AutospyTransport;
    guard: SpendGuard;
    caller: string;
    product: string;
    tenantId: string;
    environment: RuntimeEnvironment;
    at: string;
    completedPlans: Set<string>;
    category?: SpendCategory;
    chargeRooftopId: string;
}
export async function executeCollection(o: ExecuteOptions): Promise<CollectionReceipt> {
    const receipt: CollectionReceipt = { planId: o.plan.planId, status: "complete", pagesDispatched: 0, pagesRefused: 0, billingUncertain: 0, issues: [], observations: [], coverage: {}, dedupe: null };
    for (const r of o.plan.reused)
        receipt.coverage[r] = "reused";
    if (o.plan.status !== "ready")
        return { ...receipt, status: o.plan.status === "nothing_to_collect" ? "complete" : "refused", issues: o.plan.reasons };
    if (o.completedPlans.has(o.plan.planId))
        return { ...receipt, status: "replayed" };
    const collected: NormalizedObservation[] = [];
    for (const batch of o.plan.batches) {
        const rooftopIdByProviderId = Object.fromEntries(batch.providerRooftopIds.map((p, i) => [p, batch.rooftopIds[i]]));
        let total: number | null = null, consumed = 0, done = false;
        for (let page = 0; page < o.plan.maxPages; page++) {
            if (total !== null && page + Math.ceil((total - consumed) / o.plan.pageSize) > o.plan.maxPages) {
                receipt.issues.push("page_limit_exceeded");
                break;
            }
            const requestId = `${o.plan.planId}:${batch.batchKey}:p${page}`;
            const answer = o.guard.reserve({
                requestId,
                caller: o.caller,
                environment: o.environment,
                product: o.product,
                tenantId: o.tenantId,
                rooftopId: o.chargeRooftopId,
                endpoint: "/v2/dealerships/inventory",
                category: o.category ?? "syndication",
                runId: o.plan.planId,
                units: 1,
                priority: "scheduled",
                at: o.at,
            });
            if (!answer.granted) {
                receipt.pagesRefused++;
                receipt.issues.push(`reserve_refused:${answer.reason}`);
                break;
            }
            if (answer.replay && answer.entry.state !== "reserved") {
                receipt.issues.push("page_already_reserved");
                break;
            }
            if (!o.guard.dispatch(requestId)) {
                receipt.issues.push("dispatch_blocked");
                break;
            }
            const res: InventoryPageResult = await o.adapter.collectInventoryPage({ batchKey: batch.batchKey, providerRooftopIds: batch.providerRooftopIds, rooftopIdByProviderId, pageIndex: page, pageSize: o.plan.pageSize, fetchedAt: o.at }, o.transport);
            receipt.pagesDispatched++;
            if (res.billing === "uncertain") {
                o.guard.settle(requestId, { kind: "no_answer" }, o.at);
                receipt.billingUncertain++;
                receipt.issues.push(res.status);
                break;
            }
            o.guard.settle(requestId, { kind: "answered", chargedMicrousd: o.plan.pageMicrousd ?? 0 }, o.at);
            if (res.status !== "ok" || res.numFound === null) {
                receipt.issues.push(res.status);
                break;
            }
            if (total !== null && total !== res.numFound) {
                receipt.issues.push("unstable_total");
                break;
            }
            total = res.numFound;
            for (const [k, n] of Object.entries(res.rejected))
                if (k !== "not_new" && !k.startsWith("condition_"))
                    receipt.issues.push(`rejected:${k}:${n}`);
            collected.push(...res.observations);
            const rows = res.observations.length + Object.values(res.rejected).reduce((a, b) => a + b, 0);
            consumed += rows;
            if (consumed === total) {
                done = true;
                break;
            }
            if (consumed > total || rows < o.plan.pageSize) {
                receipt.issues.push("incomplete_page");
                break;
            }
        }
        for (const r of batch.rooftopIds)
            receipt.coverage[r] = done ? "complete" : "incomplete";
    }
    const d = dedupeAdvertisements(collected);
    const { observations, ...rest } = d;
    receipt.observations = observations;
    receipt.dedupe = rest;
    receipt.issues = [...new Set(receipt.issues)];
    receipt.status = Object.values(receipt.coverage).every((c) => c !== "incomplete") ? "complete" : "partial";
    if (receipt.status === "complete")
        o.completedPlans.add(o.plan.planId);
    return receipt;
}
