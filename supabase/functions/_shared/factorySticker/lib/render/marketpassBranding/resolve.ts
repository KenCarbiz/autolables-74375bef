// GENERATED — do not edit.
// Mirror of src/lib/factorySticker/render/marketpassBranding/resolve.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { isMarketpassBrandingId } from "./paint.ts";
export interface MarketpassBrandingRow {
    tenant_id: string | null;
    store_id?: string | null;
    variant_id: string | null;
}
export type MarketpassBrandingLevel = "rooftop" | "group" | "system" | "none";
export interface MarketpassBrandingResolution {
    variantId: string | null;
    level: MarketpassBrandingLevel;
}
export function resolveMarketpassBranding(rows: readonly MarketpassBrandingRow[], tenantId: string, storeId: string | null | undefined): MarketpassBrandingResolution {
    const store = storeId && storeId !== tenantId ? storeId : null;
    const rooftop = store ? rows.find((r) => r.store_id === store && r.tenant_id === tenantId) : undefined;
    const group = rows.find((r) => r.tenant_id === tenantId && !r.store_id);
    const system = rows.find((r) => r.tenant_id === null && !r.store_id);
    const levels: Array<[
        MarketpassBrandingLevel,
        MarketpassBrandingRow | undefined
    ]> = [
        ["rooftop", rooftop],
        ["group", group],
        ["system", system],
    ];
    for (const [level, row] of levels) {
        const id = row?.variant_id ?? null;
        if (id === null)
            continue;
        return { variantId: isMarketpassBrandingId(id) ? id : null, level };
    }
    return { variantId: null, level: "none" };
}
