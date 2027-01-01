// GENERATED — do not edit.
// Mirror of src/lib/autospy/collect.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { PriceChange } from "./contracts.ts";
import { detectChange, type Observation } from "./diff.ts";
import { isPrimaryTier, matchBuild, type BuildIdentity } from "./match.ts";
import { fetchDealerNewInventory, type AutospyTransport, type InventoryRow } from "./provider.ts";
import type { DealerRunStatus } from "./report.ts";
export interface WatchMember {
    rooftopId: string;
    providerDealerId: string;
    state: "active" | "pending" | "paused";
}
export interface CollectDeps {
    transport: AutospyTransport;
    admit: (rooftopId: string) => Promise<boolean>;
    previous: (rooftopId: string) => Promise<Map<string, Observation>>;
    now: Date;
    provider?: string;
}
export interface DealerRun {
    status: DealerRunStatus;
    reason: string | null;
    rows: InventoryRow[];
    events: PriceChange[];
    baselines: number;
    unchanged: number;
}
export async function collectWatchlist(members: WatchMember[], deps: CollectDeps): Promise<Record<string, DealerRun>> {
    const out: Record<string, DealerRun> = {};
    for (const m of members) {
        const empty = (status: DealerRunStatus, reason: string | null): DealerRun => ({ status, reason, rows: [], events: [], baselines: 0, unchanged: 0 });
        if (m.state === "paused") {
            out[m.rooftopId] = empty("paused", null);
            continue;
        }
        try {
            if (!(await deps.admit(m.rooftopId))) {
                out[m.rooftopId] = empty("failed", "budget_refused");
                continue;
            }
            const res = await fetchDealerNewInventory(deps.transport, { rooftopId: m.rooftopId, providerDealerId: m.providerDealerId }, deps.now, deps.provider);
            if (res.kind !== "ok") {
                out[m.rooftopId] = empty("failed", res.kind === "rate_limited" ? "rate_limited"
                    : res.kind === "refused" ? `refused_${res.reason}` : `provider_status_${res.status ?? "transport"}`);
                continue;
            }
            const prev = await deps.previous(m.rooftopId);
            const run: DealerRun = { status: "fresh", reason: res.complete ? null : "incomplete_pagination", rows: res.rows, events: [], baselines: 0, unchanged: 0 };
            let advanced = 0;
            for (const row of res.rows) {
                const outcome = detectChange(prev.get(row.observation.listingInstanceId) ?? null, row.observation);
                if (outcome.kind === "baseline")
                    run.baselines++;
                else if (outcome.kind === "change") {
                    run.events.push(outcome.event);
                    advanced++;
                }
                else if (outcome.kind === "unchanged") {
                    run.unchanged++;
                    advanced++;
                }
            }
            if (!res.complete)
                run.status = "failed";
            else if (prev.size === 0 || m.state === "pending") {
                run.status = "baseline_pending";
                run.events = [];
            }
            else if (advanced === 0 && run.baselines === 0)
                run.status = "no_new_observation";
            out[m.rooftopId] = run;
        }
        catch (e) {
            out[m.rooftopId] = empty("failed", `error:${(e as Error).message.slice(0, 80)}`);
        }
    }
    return out;
}
export interface OwnListing {
    listingInstanceId: string;
    build: BuildIdentity;
}
export function attachImpacts(events: PriceChange[], buildByVin: Map<string, BuildIdentity>, own: OwnListing[]): PriceChange[] {
    return events.map((e) => {
        const b = buildByVin.get(e.vin);
        if (!b)
            return { ...e, affectedOwnListingIds: [] };
        const ids = own.filter((o) => {
            const m = matchBuild(o.build, b);
            return m.comparable && isPrimaryTier(m.tier);
        }).map((o) => o.listingInstanceId);
        return { ...e, affectedOwnListingIds: Array.from(new Set(ids)).sort() };
    });
}
