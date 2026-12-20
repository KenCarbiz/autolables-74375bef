import { isMarketpassBrandingId } from "./paint.ts";

export interface MarketpassBrandingRow {
  tenant_id: string | null;
  store_id?: string | null;
  variant_id: string | null;
}

export type MarketpassBrandingLevel = "rooftop" | "group" | "system" | "none";

export interface MarketpassBrandingResolution {
  /** Catalog design to print, or null to keep the template's own MarketPASS panel. */
  variantId: string | null;
  level: MarketpassBrandingLevel;
}

/**
 * Effective MarketPASS Branding for one vehicle: its rooftop's choice, else
 * the dealer group's, else the platform default. A NULL variant at a level
 * inherits; an explicit 'legacy-panel' stops inheritance and keeps the
 * template's own panel. Rows from another tenant, and a rooftop row whose
 * tenant differs, are ignored. Rows without store_id (read before the
 * rooftop column existed) count as group or system rows.
 */
export function resolveMarketpassBranding(
  rows: readonly MarketpassBrandingRow[],
  tenantId: string,
  storeId: string | null | undefined,
): MarketpassBrandingResolution {
  const store = storeId && storeId !== tenantId ? storeId : null;
  const rooftop = store ? rows.find((r) => r.store_id === store && r.tenant_id === tenantId) : undefined;
  const group = rows.find((r) => r.tenant_id === tenantId && !r.store_id);
  const system = rows.find((r) => r.tenant_id === null && !r.store_id);
  const levels: Array<[MarketpassBrandingLevel, MarketpassBrandingRow | undefined]> = [
    ["rooftop", rooftop], ["group", group], ["system", system],
  ];
  for (const [level, row] of levels) {
    const id = row?.variant_id ?? null;
    if (id === null) continue;
    return { variantId: isMarketpassBrandingId(id) ? id : null, level };
  }
  return { variantId: null, level: "none" };
}
