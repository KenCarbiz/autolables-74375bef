// GENERATED — do not edit.
// Mirror of src/lib/autospy/rollout/cycleRuntime.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { marketcheckAdapter, type ProviderCapabilities } from "./adapter.ts";
import { executeCollection, planCollection, type CollectionReceipt, type Watchlist } from "./collection.ts";
import { evidenceFromDecode, evidenceFromFeed, type FeedVehicle, type StoredDecode } from "./evidenceInventory.ts";
import { computeMarketPosition, POSITION_POLICY_V1, type PositionPolicy } from "./marketPosition.ts";
import { buildCycleReport, type CycleReport } from "./cycleReport.ts";
import { reportReadiness, type CycleDeps, type CycleStore, type Snapshot } from "./orchestrator.ts";
import { PROPOSED_PILOT_CEILINGS, SpendGuard, type Ceilings } from "./spendGuard.ts";
import { VinRegistry, type EvidenceRecord } from "./vinRegistry.ts";
import type { AutospyTransport } from "../provider.ts";
import type { RuntimeEnvironment } from "./environment.ts";
import type { Microusd, NormalizedObservation } from "./types.ts";
export interface CycleConfig {
    rooftopId: string;
    tenantId: string;
    runDay: string;
    timezone: string;
    asOf: string;
    environment: RuntimeEnvironment;
    contractRevision: string;
    budgetRevision: string;
    pageMicrousd: Microusd | null;
    maxPagesPerRun: number;
    ceilings?: Partial<Ceilings>;
    licensing: ProviderCapabilities["licensing"];
    policy?: PositionPolicy;
}
export interface CycleIO {
    watchlist(): Promise<Watchlist | null>;
    ownVehicles(): Promise<NormalizedObservation[]>;
    expectedListings(): Promise<Record<string, number | undefined>>;
    storedEvidence(vins: string[]): Promise<{
        decodes: StoredDecode[];
        feed: FeedVehicle[];
    }>;
    publish(s: Snapshot): Promise<void>;
    report(r: CycleReport): Promise<void>;
    dealerName?(rooftopId: string): string;
}
export interface CycleStats {
    reusedEvidence: number;
    missingEvidence: number;
    decodesBought: 0;
}
export function listingEvidence(o: NormalizedObservation): EvidenceRecord {
    return {
        vin: o.vin,
        source: "listing",
        decoderRevision: null,
        observedAt: o.observedAt ?? o.fetchedAt,
        fields: { modelYear: o.modelYear, make: o.make, model: o.model, trim: o.trim, drivetrain: o.drivetrain, body: o.body, totalMsrpCents: o.msrpCents },
    };
}
export function buildCycleDeps(cfg: CycleConfig, io: CycleIO, transport: AutospyTransport, store: CycleStore, worker: string, nowMs: number): CycleDeps & {
    stats: CycleStats;
} {
    const policy = cfg.policy ?? POSITION_POLICY_V1;
    const adapter = marketcheckAdapter({ inventoryPageMicrousd: cfg.pageMicrousd, vinDecodeMicrousd: null, licensing: cfg.licensing });
    const rates = cfg.pageMicrousd === null ? {} : {
        "/v2/dealerships/inventory": { microusdPerUnit: cfg.pageMicrousd, unit: "page" as const, basis: "contract" as const, contractRef: cfg.contractRevision, maxUnitsPerRequest: 1 },
    };
    const guard = new SpendGuard({ ...PROPOSED_PILOT_CEILINGS, rooftop: { [cfg.rooftopId]: PROPOSED_PILOT_CEILINGS.product.autospy }, ...cfg.ceilings }, { environment: cfg.environment, releaseEnabled: true, emergencyStop: false, allowedCallers: ["autospy-cycle"], rates, entitled: (p, r) => p === "autospy" && r === cfg.rooftopId });
    const registry = new VinRegistry({ retentionDays: null, reuseScope: ["autospy"] });
    const stats: CycleStats = { reusedEvidence: 0, missingEvidence: 0, decodesBought: 0 };
    let own: NormalizedObservation[] = [];
    let watch: Watchlist | null = null;
    return {
        store,
        worker,
        nowMs,
        stats,
        rooftopId: cfg.rooftopId,
        businessDate: cfg.runDay,
        timezone: cfg.timezone,
        asOf: cfg.asOf,
        policy,
        async preflight() {
            watch = await io.watchlist();
            if (!watch)
                return { ok: false, reasons: ["no_active_watchlist"], plan: null, ownFeedFresh: false };
            if (watch.ownInventory.mode !== "sftp")
                return { ok: false, reasons: ["own_inventory_must_come_from_feed"], plan: null, ownFeedFresh: false };
            own = await io.ownVehicles();
            const ownFeedFresh = watch.ownInventory.feedHealthy && own.length > 0;
            if (!ownFeedFresh)
                return { ok: false, reasons: ["own_feed_not_fresh"], plan: null, ownFeedFresh };
            const plan = planCollection({
                runDay: cfg.runDay,
                environment: cfg.environment,
                watchlists: [watch],
                adapter,
                expectedListings: await io.expectedListings(),
                alreadyCollected: new Set(),
                contractRevision: cfg.contractRevision,
                budgetRevision: cfg.budgetRevision,
                maxPagesPerRun: cfg.maxPagesPerRun,
            });
            return { ok: plan.status === "ready", reasons: plan.reasons, plan, ownFeedFresh };
        },
        collect: (plan) => executeCollection({
            plan,
            adapter,
            transport,
            guard,
            caller: "autospy-cycle",
            product: "autospy",
            tenantId: cfg.tenantId,
            environment: cfg.environment,
            at: cfg.asOf,
            completedPlans: new Set(),
            chargeRooftopId: cfg.rooftopId,
        }),
        async enrich(receipt: CollectionReceipt) {
            if (!own.length)
                own = await io.ownVehicles();
            const vins = [...new Set(own.map((o) => o.vin))];
            const { decodes, feed } = await io.storedEvidence(vins);
            for (const f of feed) {
                const r = evidenceFromFeed(f);
                if (r)
                    registry.admit(r, cfg.asOf);
            }
            for (const d of decodes) {
                const r = evidenceFromDecode(d);
                if (r)
                    registry.admit(r, cfg.asOf);
            }
            for (const o of receipt.observations)
                registry.admit(listingEvidence(o), cfg.asOf);
            stats.reusedEvidence = vins.filter((v) => registry.get(v, "autospy", cfg.asOf)).length;
            stats.missingEvidence = vins.length - stats.reusedEvidence;
            return { reused: stats.reusedEvidence, queued: stats.missingEvidence, decoded: 0 };
        },
        position(receipt) {
            const watchIds = new Set((watch?.competitors ?? []).map((c) => c.rooftopId));
            return computeMarketPosition({
                asOf: cfg.asOf,
                own: own.map((o) => ({ observation: o, config: registry.get(o.vin, "autospy", cfg.asOf), ageDays: null })),
                competitors: receipt.observations.filter((o) => o.rooftopId !== cfg.rooftopId).map((o) => ({ observation: o, config: registry.get(o.vin, "autospy", cfg.asOf) })),
                watchlistRooftopIds: watchIds,
                sisterRooftopIds: new Set(),
                crossRooftopVins: new Set(receipt.dedupe?.crossRooftopVins ?? []),
                coverage: receipt.coverage,
                policy,
            });
        },
        publish: (s) => io.publish(s),
        async report(s) {
            const latest = s.vins.flatMap((v) => v.matches.map((m) => m.observedAt)).filter((x): x is string => !!x).sort().at(-1) ?? null;
            const readiness = reportReadiness(latest, cfg.runDay, cfg.timezone, cfg.asOf);
            const stored = await store.getStep(`cycle:${cfg.rooftopId}:${cfg.runDay}`, "collect");
            const issues = ((stored?.output as {
                issues?: string[];
            } | null)?.issues ?? []).filter((i) => typeof i === "string");
            const r = buildCycleReport(s, readiness, io.dealerName ?? ((id) => id), (watch?.competitors ?? []).map((c) => c.rooftopId), issues);
            await io.report(r);
            return r;
        },
    };
}
