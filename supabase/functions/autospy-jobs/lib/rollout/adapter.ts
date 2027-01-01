// GENERATED — do not edit.
// Mirror of src/lib/autospy/rollout/adapter.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { parseInventoryRow, MC_DEALER_INVENTORY_PATH, type AutospyTransport } from "../provider.ts";
import { MAX_ROOFTOP_IDS_PER_REQUEST, MAX_SYNDICATION_ROWS_PER_REQUEST } from "../intelligenceV2.ts";
import { isCount, isVin, type HealthState, type Microusd, type NormalizedObservation, type Right, type RooftopRef } from "./types.ts";
export interface ProviderCapabilities {
    provider: string;
    inventorySyndication: boolean;
    vehicleEvidence: boolean;
    batchDecode: boolean;
    maxRooftopIdsPerRequest: number;
    maxRowsPerPage: number;
    billing: {
        inventoryPageMicrousd: Microusd | null;
        vinDecodeMicrousd: Microusd | null;
        unit: "request" | "vin" | "unknown";
    };
    licensing: {
        inventoryRetentionSeconds: number | null;
        factoryEvidenceRetention: Right;
        crossTenantReuse: Right;
        customerDisplay: Right;
    };
    rooftopIdType: RooftopRef["providerIdType"];
}
export interface InventoryPageRequest {
    batchKey: string;
    providerRooftopIds: string[];
    rooftopIdByProviderId: Record<string, string>;
    pageIndex: number;
    pageSize: number;
    fetchedAt: string;
}
export type PageStatus = "ok" | "rate_limited" | "authentication_failure" | "provider_unavailable" | "timeout" | "invalid_response" | "refused_before_dispatch";
export interface InventoryPageResult {
    status: PageStatus;
    numFound: number | null;
    observations: NormalizedObservation[];
    rejected: Record<string, number>;
    billing: "billable" | "not_billable" | "uncertain";
}
export interface ProviderAdapter {
    readonly id: string;
    getCapabilities(): ProviderCapabilities;
    validateRooftop(r: RooftopRef): {
        ok: true;
    } | {
        ok: false;
        reason: string;
    };
    collectInventoryPage(req: InventoryPageRequest, transport: AutospyTransport): Promise<InventoryPageResult>;
    normalizeInventoryObservation(raw: unknown, ctx: {
        rooftopIdByProviderId: Record<string, string>;
        allowed: readonly string[];
        fetchedAt: string;
    }): NormalizedObservation | {
        rejected: string;
    };
    estimateMaximumCost(pages: number, decodes: number): Microusd | null;
}
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const sid = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" && Number.isSafeInteger(v) ? String(v) : null);
export function validateRooftopFor(caps: ProviderCapabilities, r: RooftopRef): {
    ok: true;
} | {
    ok: false;
    reason: string;
} {
    if (r.provider !== caps.provider)
        return { ok: false, reason: "different_provider" };
    if (!r.providerRooftopId || !/^[A-Za-z0-9_-]+$/.test(r.providerRooftopId))
        return { ok: false, reason: "missing_provider_rooftop_id" };
    if (r.providerIdType !== caps.rooftopIdType)
        return { ok: false, reason: "not_a_verified_rooftop_id" };
    if (!r.idEvidenceRef?.trim() || !r.idVerifiedAt || !Number.isFinite(Date.parse(r.idVerifiedAt)))
        return { ok: false, reason: "rooftop_id_unverified" };
    return { ok: true };
}
function classifyStatus(status: number, body: unknown): PageStatus {
    if (status >= 200 && status < 300)
        return "ok";
    if (status === 429)
        return "rate_limited";
    if (status === 401 || (status === 403 && body !== null))
        return "authentication_failure";
    if (status === 403 && body === null)
        return "refused_before_dispatch";
    return status === 0 ? "timeout" : "provider_unavailable";
}
export interface MarketcheckRates {
    inventoryPageMicrousd: Microusd | null;
    vinDecodeMicrousd: Microusd | null;
    licensing: ProviderCapabilities["licensing"];
}
export function marketcheckAdapter(rates: MarketcheckRates): ProviderAdapter {
    const caps: ProviderCapabilities = {
        provider: "marketcheck",
        inventorySyndication: true,
        vehicleEvidence: true,
        batchDecode: true,
        maxRooftopIdsPerRequest: MAX_ROOFTOP_IDS_PER_REQUEST,
        maxRowsPerPage: MAX_SYNDICATION_ROWS_PER_REQUEST,
        billing: { inventoryPageMicrousd: rates.inventoryPageMicrousd, vinDecodeMicrousd: rates.vinDecodeMicrousd, unit: "request" },
        licensing: rates.licensing,
        rooftopIdType: "mc_rooftop_id",
    };
    const normalize: ProviderAdapter["normalizeInventoryObservation"] = (raw, ctx) => {
        const listing = obj(raw);
        if (!listing)
            return { rejected: "invalid_listing" };
        const ids = [listing, obj(listing.dealer), obj(listing.mc_dealership)]
            .filter((s): s is Obj => s !== null && Object.prototype.hasOwnProperty.call(s, "mc_rooftop_id"))
            .map((s) => sid(s.mc_rooftop_id));
        const owner = ids[0];
        if (!owner || ids.some((v) => v !== owner) || !ctx.allowed.includes(owner))
            return { rejected: "unverified_rooftop" };
        const rooftopId = ctx.rooftopIdByProviderId[owner];
        if (!rooftopId)
            return { rejected: "out_of_scope_rooftop" };
        const type = sid(listing.inventory_type)?.toLowerCase();
        if (type && type !== "new")
            return { rejected: `condition_${type}` };
        const row = parseInventoryRow(listing, rooftopId, ctx.fetchedAt, "marketcheck");
        if (!row)
            return { rejected: isVin(sid(listing.vin)?.toUpperCase()) ? "not_new" : "invalid_vin" };
        const p = row.observation.price;
        return {
            provider: "marketcheck",
            providerListingId: row.observation.listingInstanceId,
            rooftopId,
            providerRooftopId: owner,
            vin: row.observation.vin,
            condition: "new",
            available: true,
            stock: row.stock,
            modelYear: row.build.year,
            make: row.build.make?.toUpperCase() ?? null,
            model: row.build.model,
            trim: row.build.trim,
            drivetrain: row.build.drivetrain,
            powertrain: row.build.powertrain,
            body: row.build.body,
            msrpCents: row.msrpCents,
            advertisedCents: p.advertisedCents,
            mandatoryFeesOutsideCents: p.mandatoryChargesOutsideHeadlineCents,
            dealerAddOnsOutsideCents: null,
            conditionalIncentivesEmbeddedCents: p.conditionalDiscountsEmbeddedCents,
            destinationIncluded: null,
            observedAt: row.observation.observedAt,
            fetchedAt: ctx.fetchedAt,
            sourceUrl: row.sourceUrl,
            fieldSources: { identity: "listing", msrp: "listing", advertised: "listing" },
            duplicateCount: 0,
            duplicateConflict: false,
        };
    };
    return {
        id: "marketcheck",
        getCapabilities: () => caps,
        validateRooftop: (r) => validateRooftopFor(caps, r),
        normalizeInventoryObservation: normalize,
        estimateMaximumCost(pages, decodes) {
            if (!isCount(pages) || !isCount(decodes))
                return null;
            if (pages > 0 && !isCount(caps.billing.inventoryPageMicrousd))
                return null;
            if (decodes > 0 && !isCount(caps.billing.vinDecodeMicrousd))
                return null;
            return pages * (caps.billing.inventoryPageMicrousd ?? 0) + decodes * (caps.billing.vinDecodeMicrousd ?? 0);
        },
        async collectInventoryPage(req, transport) {
            const empty = (status: PageStatus, billing: InventoryPageResult["billing"]): InventoryPageResult => ({ status, numFound: null, observations: [], rejected: {}, billing });
            if (!req.providerRooftopIds.length || req.providerRooftopIds.length > caps.maxRooftopIdsPerRequest ||
                !Number.isSafeInteger(req.pageSize) || req.pageSize < 1 || req.pageSize > caps.maxRowsPerPage || !isCount(req.pageIndex)) {
                return empty("refused_before_dispatch", "not_billable");
            }
            let res;
            try {
                res = await transport.get(MC_DEALER_INVENTORY_PATH, {
                    mc_rooftop_id: req.providerRooftopIds.join(","),
                    car_type: "new",
                    owned: "true",
                    rows: String(req.pageSize),
                    start: String(req.pageIndex * req.pageSize),
                    include_non_vin_listings: "false",
                });
            }
            catch {
                return empty("timeout", "uncertain");
            }
            const status = classifyStatus(res.status, res.body);
            if (status === "refused_before_dispatch")
                return empty(status, "not_billable");
            if (status !== "ok")
                return empty(status, status === "timeout" ? "uncertain" : "billable");
            const body = obj(res.body);
            if (!body || !Array.isArray(body.listings) || !isCount(body.num_found) || body.listings.length > req.pageSize) {
                return empty("invalid_response", "billable");
            }
            const out: NormalizedObservation[] = [];
            const rejected: Record<string, number> = {};
            for (const raw of body.listings) {
                const n = normalize(raw, { rooftopIdByProviderId: req.rooftopIdByProviderId, allowed: req.providerRooftopIds, fetchedAt: req.fetchedAt });
                if ("rejected" in n)
                    rejected[n.rejected] = (rejected[n.rejected] ?? 0) + 1;
                else
                    out.push(n);
            }
            return { status: "ok", numFound: body.num_found as number, observations: out, rejected, billing: "billable" };
        },
    };
}
export function mockSecondaryAdapter(opts: {
    pageMicrousd: Microusd | null;
    maxRows?: number;
}): ProviderAdapter {
    const caps: ProviderCapabilities = {
        provider: "mock_secondary",
        inventorySyndication: true,
        vehicleEvidence: false,
        batchDecode: false,
        maxRooftopIdsPerRequest: 5,
        maxRowsPerPage: opts.maxRows ?? 500,
        billing: { inventoryPageMicrousd: opts.pageMicrousd, vinDecodeMicrousd: null, unit: "request" },
        licensing: { inventoryRetentionSeconds: 86400 * 30, factoryEvidenceRetention: "unknown", crossTenantReuse: "prohibited", customerDisplay: "unknown" },
        rooftopIdType: "provider_rooftop_id",
    };
    const cents = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null);
    const normalize: ProviderAdapter["normalizeInventoryObservation"] = (raw, ctx) => {
        const r = obj(raw);
        const v = obj(r?.vehicle);
        const pricing = obj(r?.pricing);
        const store = sid(r?.store_ref);
        if (!r || !v || !store || !ctx.allowed.includes(store))
            return { rejected: "unverified_rooftop" };
        const rooftopId = ctx.rooftopIdByProviderId[store];
        const vin = sid(v.vin)?.toUpperCase() ?? null;
        if (!rooftopId)
            return { rejected: "out_of_scope_rooftop" };
        if (!isVin(vin))
            return { rejected: "invalid_vin" };
        if (v.state !== "NEW")
            return { rejected: "not_new" };
        return {
            provider: "mock_secondary",
            providerListingId: sid(r.ref) ?? vin,
            rooftopId,
            providerRooftopId: store,
            vin,
            condition: "new",
            available: r.on_lot === true,
            stock: sid(v.stock),
            modelYear: typeof v.year === "number" ? v.year : null,
            make: sid(v.brand)?.toUpperCase() ?? null,
            model: sid(v.model),
            trim: sid(v.grade),
            drivetrain: sid(v.drive),
            powertrain: null,
            body: null,
            msrpCents: cents(pricing?.list_cents),
            advertisedCents: cents(pricing?.sale_cents),
            mandatoryFeesOutsideCents: typeof pricing?.extra_fees_cents === "number" ? (pricing.extra_fees_cents as number) : null,
            dealerAddOnsOutsideCents: null,
            conditionalIncentivesEmbeddedCents: typeof pricing?.conditional_cents === "number" ? (pricing.conditional_cents as number) : null,
            destinationIncluded: null,
            observedAt: sid(r.seen_at),
            fetchedAt: ctx.fetchedAt,
            sourceUrl: null,
            fieldSources: { identity: "listing", msrp: "listing", advertised: "listing" },
            duplicateCount: 0,
            duplicateConflict: false,
        };
    };
    return {
        id: "mock_secondary",
        getCapabilities: () => caps,
        validateRooftop: (r) => validateRooftopFor(caps, r),
        normalizeInventoryObservation: normalize,
        estimateMaximumCost(pages, decodes) {
            if (!isCount(pages) || decodes !== 0 || !isCount(caps.billing.inventoryPageMicrousd))
                return null;
            return pages * (caps.billing.inventoryPageMicrousd as number);
        },
        async collectInventoryPage(req, transport) {
            let res;
            try {
                res = await transport.get("/mock/inventory", { stores: req.providerRooftopIds.join("|"), offset: String(req.pageIndex * req.pageSize), limit: String(req.pageSize) });
            }
            catch {
                return { status: "timeout", numFound: null, observations: [], rejected: {}, billing: "uncertain" };
            }
            const status = classifyStatus(res.status, res.body);
            if (status !== "ok")
                return { status, numFound: null, observations: [], rejected: {}, billing: status === "refused_before_dispatch" ? "not_billable" : "billable" };
            const body = obj(res.body);
            if (!body || !Array.isArray(body.results) || !isCount(body.total))
                return { status: "invalid_response", numFound: null, observations: [], rejected: {}, billing: "billable" };
            const observations: NormalizedObservation[] = [];
            const rejected: Record<string, number> = {};
            for (const raw of body.results) {
                const n = normalize(raw, { rooftopIdByProviderId: req.rooftopIdByProviderId, allowed: req.providerRooftopIds, fetchedAt: req.fetchedAt });
                if ("rejected" in n)
                    rejected[n.rejected] = (rejected[n.rejected] ?? 0) + 1;
                else
                    observations.push(n);
            }
            return { status: "ok", numFound: body.total as number, observations, rejected, billing: "billable" };
        },
    };
}
export const pageStatusHealth = (s: PageStatus): HealthState => s === "ok" ? "healthy" : s === "rate_limited" ? "rate_limited" : s === "authentication_failure" ? "authentication_failure" :
    s === "timeout" ? "timeout" : s === "refused_before_dispatch" ? "budget_refused" : "provider_unavailable";
