// GENERATED — do not edit.
// Mirror of src/lib/autospy/provider.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { ISOTime, PriceScenario } from "./contracts.ts";
import type { DirectoryDealer } from "./directory.ts";
import type { BuildIdentity } from "./match.ts";
import { amountCents, dollarsToCents } from "./money.ts";
import { normalizeObservationPrice } from "./normalize.ts";
import type { Observation } from "./diff.ts";
export interface TransportResponse {
    status: number;
    body: unknown;
}
export interface AutospyTransport {
    get(path: string, params: Record<string, string>): Promise<TransportResponse>;
}
export interface InventoryRow {
    observation: Observation;
    build: BuildIdentity;
    condition: "new";
    stock: string | null;
    msrpCents: number | null;
    sourceUrl: string | null;
}
export type FetchOutcome = {
    kind: "ok";
    rows: InventoryRow[];
    complete: boolean;
    pages: number;
    skipped: number;
} | {
    kind: "rate_limited";
} | {
    kind: "failed";
    status: number | null;
} | {
    kind: "refused";
    reason: string;
};
export const MC_DIRECTORY_PATH = "/v2/dealerships/car";
export const MC_DEALER_INVENTORY_PATH = "/v2/dealerships/inventory";
export const DIRECTORY_PAGE_ROWS = 50;
export const INVENTORY_PAGE_ROWS = 1500;
export const MAX_INVENTORY_PAGES = 4;
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
export function toIsoTime(v: unknown): ISOTime | null {
    const n = num(v);
    if (n != null) {
        const ms = n > 1000000000000 ? n : n * 1000;
        const d = new Date(ms);
        return Number.isFinite(d.getTime()) && d.getUTCFullYear() > 2000 ? d.toISOString() : null;
    }
    if (typeof v === "string") {
        const t = Date.parse(v);
        return Number.isFinite(t) ? new Date(t).toISOString() : null;
    }
    return null;
}
export function sanitizeSourceUrl(raw: unknown): string | null {
    if (typeof raw !== "string")
        return null;
    try {
        const u = new URL(raw);
        if (u.protocol !== "https:")
            return null;
        u.username = "";
        u.password = "";
        for (const k of [...u.searchParams.keys()]) {
            if (/^(api_?key|key|token|access_token|auth|signature|sig)$/i.test(k))
                u.searchParams.delete(k);
        }
        return u.toString();
    }
    catch {
        return null;
    }
}
export function domainOf(raw: unknown): string | null {
    const s = str(raw);
    if (!s)
        return null;
    try {
        return new URL(s.includes("://") ? s : `https://${s}`).hostname.replace(/^www\./, "").toLowerCase();
    }
    catch {
        return null;
    }
}
const listOf = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Record<string, unknown>[]) : []);
export function parseDirectoryRow(r: Record<string, unknown>): DirectoryDealer | null {
    const id = str(r.mc_rooftop_id) ?? str(r.mc_location_id) ?? str(r.mc_dealer_id) ?? str(r.id);
    const name = str(r.seller_name) ?? str(r.dealer_name) ?? str(r.name);
    if (!id || !name)
        return null;
    const lat = num(r.latitude);
    const lng = num(r.longitude);
    const fr = r.franchise_make ?? r.franchises ?? r.makes;
    const franchises = (Array.isArray(fr) ? fr : typeof fr === "string" ? fr.split(/[|,]/) : []).map((m) => String(m).trim().toUpperCase()).filter(Boolean);
    return {
        id,
        name,
        address: str(r.street),
        city: str(r.city),
        state: str(r.state),
        zip: str(r.zip),
        domain: domainOf(r.inventory_url ?? r.website ?? r.seller_website),
        franchises,
        groupId: str(r.mc_dealership_group_id),
        location: lat != null && lng != null ? { lat, lng } : null,
        coverage: franchises.length === 0 ? "pending" : "available",
    };
}
function priceFacts(r: Record<string, unknown>): Parameters<typeof normalizeObservationPrice>[0] {
    const includes = typeof r.price_includes_fees === "boolean" ? r.price_includes_fees : null;
    const feesRaw = r.fees;
    let fees: number | null = null;
    if (typeof feesRaw === "number" || typeof feesRaw === "string")
        fees = amountCents(feesRaw);
    else if (feesRaw && typeof feesRaw === "object") {
        const values = Object.values(feesRaw as Record<string, unknown>).map(amountCents);
        fees = values.every((v) => v != null) ? (values as number[]).reduce((a, b) => a + b, 0) : null;
    }
    const scenario: PriceScenario = "cash";
    return {
        advertisedCents: dollarsToCents(r.price),
        scenario,
        priceIncludesFees: includes,
        mandatoryFeesCents: fees,
        conditionalDiscountsEmbeddedCents: null,
    };
}
export function parseInventoryRow(r: Record<string, unknown>, rooftopId: string, fetchedAt: ISOTime, provider = "marketcheck"): InventoryRow | null {
    const vin = str(r.vin)?.toUpperCase() ?? null;
    const type = str(r.inventory_type)?.toLowerCase();
    if (!vin || !/^[A-HJ-NPR-Z0-9]{17}$/.test(vin) || type !== "new")
        return null;
    const b = (r.build && typeof r.build === "object" ? r.build : {}) as Record<string, unknown>;
    const listingId = str(r.id) ?? vin;
    const observedAt = toIsoTime(r.last_seen_at ?? r.scraped_at ?? r.status_date);
    const price = normalizeObservationPrice(priceFacts(r));
    return {
        condition: "new",
        stock: str(r.stock_no),
        msrpCents: dollarsToCents(r.msrp),
        sourceUrl: sanitizeSourceUrl(r.vdp_url),
        build: {
            year: num(b.year),
            make: str(b.make),
            model: str(b.model),
            trim: str(b.trim),
            drivetrain: str(b.drivetrain),
            powertrain: str(b.powertrain) ?? str(b.fuel_type),
            body: str(b.body_type),
            options: null,
        },
        observation: {
            id: `obs:${rooftopId}:${listingId}:${observedAt ?? fetchedAt}`,
            provider,
            competitorRooftopId: rooftopId,
            listingInstanceId: listingId,
            vin,
            observedAt,
            fetchedAt,
            price: { ...price, reasons: price.reasons },
        },
    };
}
export function refusalReason(body: unknown): string {
    const raw = body && typeof body === "object" ? (body as Record<string, unknown>).refused : null;
    const reason = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    return /^[a-z][a-z0-9_]{0,47}$/.test(reason) ? reason : "unspecified";
}
export async function fetchDealerNewInventory(transport: AutospyTransport, dealer: {
    rooftopId: string;
    providerDealerId: string;
}, now: Date, provider = "marketcheck"): Promise<FetchOutcome> {
    const rows: InventoryRow[] = [];
    let skipped = 0;
    let total: number | null = null;
    let pages = 0;
    for (let page = 0; page < MAX_INVENTORY_PAGES; page++) {
        let res: TransportResponse;
        try {
            res = await transport.get(MC_DEALER_INVENTORY_PATH, {
                mc_rooftop_id: dealer.providerDealerId,
                owned: "true",
                car_type: "new",
                rows: String(INVENTORY_PAGE_ROWS),
                start: String(page * INVENTORY_PAGE_ROWS),
                include_non_vin_listings: "false",
            });
        }
        catch {
            return { kind: "failed", status: null };
        }
        if (res.status === 0)
            return { kind: "refused", reason: refusalReason(res.body) };
        if (res.status === 429)
            return { kind: "rate_limited" };
        if (res.status < 200 || res.status >= 300)
            return { kind: "failed", status: res.status };
        pages++;
        const body = (res.body ?? {}) as Record<string, unknown>;
        const found = num(body.num_found);
        if (found != null)
            total = found;
        const listings = listOf(body.listings);
        for (const l of listings) {
            const row = parseInventoryRow(l, dealer.rooftopId, now.toISOString(), provider);
            if (row)
                rows.push(row);
            else
                skipped++;
        }
        if (listings.length < INVENTORY_PAGE_ROWS)
            break;
    }
    const seenCount = rows.length + skipped;
    const complete = total != null && seenCount >= total;
    return { kind: "ok", rows, complete, pages, skipped };
}
export async function searchDirectory(transport: AutospyTransport, q: {
    lat: number;
    lng: number;
    radiusMiles: number;
}, maxPages = 4): Promise<{
    kind: "ok";
    dealers: DirectoryDealer[];
    complete: boolean;
} | {
    kind: "failed" | "rate_limited";
}> {
    const dealers: DirectoryDealer[] = [];
    let total: number | null = null;
    let seen = 0;
    for (let page = 0; page < maxPages; page++) {
        let res: TransportResponse;
        try {
            res = await transport.get(MC_DIRECTORY_PATH, {
                country: "US",
                latitude: String(q.lat),
                longitude: String(q.lng),
                radius: String(q.radiusMiles),
                rows: String(DIRECTORY_PAGE_ROWS),
                start: String(page * DIRECTORY_PAGE_ROWS),
            });
        }
        catch {
            return { kind: "failed" };
        }
        if (res.status === 429)
            return { kind: "rate_limited" };
        if (res.status < 200 || res.status >= 300)
            return { kind: "failed" };
        const body = (res.body ?? {}) as Record<string, unknown>;
        const found = num(body.num_found);
        if (found != null)
            total = found;
        const list = listOf(body.dealers ?? body.dealerships);
        seen += list.length;
        for (const d of list) {
            const parsed = parseDirectoryRow(d);
            if (parsed)
                dealers.push(parsed);
        }
        if (list.length < DIRECTORY_PAGE_ROWS)
            break;
    }
    return { kind: "ok", dealers, complete: total != null && seen >= total };
}
