// GENERATED — do not edit.
// Mirror of src/lib/autospy/liveChevroletDashboardRequest.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { StaffCapabilities } from "./contracts.ts";
import { readLiveChevroletDashboard, type LiveCaller } from "./liveChevroletDashboardCandidate.ts";
import { oemRuntimeConfig, runtimeOem } from "./oemRuntime.ts";
type RequestedScope = {
    tenantId: string;
    rooftopId: string;
};
type Identity = RequestedScope & {
    userId: string;
    caps: StaffCapabilities;
};
export interface DashboardRequestDependencies {
    getEnv: (key: string) => string | undefined;
    authenticate: (bearer: string, scope: RequestedScope) => Promise<Identity | null>;
    rpc: (name: string, args: Record<string, unknown>) => Promise<{
        data: unknown;
        error: unknown;
    }>;
    now: () => Date;
}
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const denied = () => ({ status: 404, body: { error: "not_found" }, headers: {
        "Cache-Control": "private, no-store, max-age=0",
        Pragma: "no-cache",
        Vary: "Authorization",
    } });
export async function liveChevroletDashboardRequest(body: Record<string, unknown>, bearer: string, deps: DashboardRequestDependencies) {
    if (!bearer || body.op !== "live_chevrolet_dashboard" ||
        Object.keys(body).some((key) => !["op", "tenantId", "rooftopId", "oem"].includes(key)) ||
        ("oem" in body && runtimeOem(body.oem) === null) ||
        typeof body.tenantId !== "string" || !UUID.test(body.tenantId) ||
        typeof body.rooftopId !== "string" || !UUID.test(body.rooftopId))
        return denied();
    const requested = { tenantId: body.tenantId, rooftopId: body.rooftopId };
    const oem = runtimeOem(body.oem ?? "CHEVROLET");
    if (!oem)
        return denied();
    return readLiveChevroletDashboard({
        getEnv: deps.getEnv,
        oem,
        now: deps.now,
        resolve: async () => {
            const identity = await deps.authenticate(bearer, requested);
            if (!identity || identity.tenantId !== requested.tenantId || identity.rooftopId !== requested.rooftopId)
                return null;
            return { ...identity, oem } satisfies LiveCaller;
        },
        read: (args) => deps.rpc("autospy_live_inventory_bridge_candidate", args),
        reauthorize: async (caller, version, fingerprint) => {
            const { data, error } = await deps.rpc("autospy_live_dashboard_lease_candidate", {
                p_user: caller.userId,
                p_tenant: caller.tenantId,
                p_store: caller.rooftopId,
                p_oem: caller.oem,
                p_contract: oemRuntimeConfig(caller.oem, "live", deps.getEnv)?.contract,
                p_watchlist_version: version,
                p_watchlist_fingerprint: fingerprint,
            });
            if (error || !data || typeof data !== "object" || Array.isArray(data))
                return null;
            const validUntil = (data as Record<string, unknown>).validUntil;
            return typeof validUntil === "string" ? { validUntil } : null;
        },
    });
}
export function liveChevroletDashboardHttpResponse(result: Awaited<ReturnType<typeof liveChevroletDashboardRequest>>, make: (status: number, body: unknown, headers: Record<string, string>) => Response, now: () => Date): Response {
    const response = make(result.status, result.body, result.headers);
    if (result.status === 200) {
        const body = result.body as Record<string, unknown>;
        const at = now().getTime(), start = Date.parse(String(body.asOf)), end = Date.parse(String(body.validUntil));
        if (![at, start, end].every(Number.isFinite) || at < start || at >= end) {
            return make(503, { error: "live_evidence_unavailable" }, result.headers);
        }
    }
    return response;
}
