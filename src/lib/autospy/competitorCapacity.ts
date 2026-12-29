// Server-decided competitor allowance for one rooftop, counted across all of
// its franchise watchlists (paused selections included). The browser only
// displays it; the save and the collector enforce it.
export interface CompetitorCapacity {
  tier: string;
  effectiveAllowance: number;
  selectedCount: number;
  remaining: number;
  overLimit: boolean;
}

export function parseCompetitorCapacity(value: unknown): CompetitorCapacity | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const n = (x: unknown) => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
  if (typeof v.tier !== "string" || !n(v.effectiveAllowance) || !n(v.selectedCount) || !n(v.remaining) || typeof v.overLimit !== "boolean") return null;
  if ((v.effectiveAllowance as number) < 1 || v.overLimit !== (v.selectedCount as number) > (v.effectiveAllowance as number)) return null;
  return { tier: v.tier, effectiveAllowance: v.effectiveAllowance as number, selectedCount: v.selectedCount as number, remaining: v.remaining as number, overLimit: v.overLimit };
}

export const CAPACITY_MESSAGES: Record<string, string> = {
  competitor_capacity_exceeded: "That is more competitors than this store's auto(SPY) plan allows. The limit counts every franchise at this store, and paused competitors still use a slot. Remove one, or ask AutoLabels about the expansion allowance.",
  competitor_capacity_unavailable: "Competitor monitoring is not available for this store right now because its auto(SPY) subscription is not current. Nothing was changed.",
};

/** Plain-language usage line; null when the server sent no usable allowance. */
export function capacityLine(value: unknown): string | null {
  const c = parseCompetitorCapacity(value);
  if (!c) return null;
  const used = `${c.selectedCount} of ${c.effectiveAllowance} competitor slots used at this store`;
  return c.overLimit ? `${used}. Monitoring is paused until you remove ${c.selectedCount - c.effectiveAllowance}.` : `${used}.`;
}
