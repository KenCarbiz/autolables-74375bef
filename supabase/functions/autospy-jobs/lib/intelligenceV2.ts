// GENERATED — do not edit.
// Mirror of src/lib/autospy/intelligenceV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
// Offline V2 policy primitives. No provider calls or persistence.
// All money is integer USD cents; rate card is a configurable planning input.
export type Usage = { inventoryPages: number; enhancedDecodes: number; listingChecks: number };
export type Rates = { inventoryPage: number; enhancedDecode: number; listingCheck: number };
// One planning price for a dealer inventory syndication request, shared with
// supabase/functions/_shared/mcCost.ts (dealer_inventory_syndication = $1.00)
// and the SQL ceiling. A planning price is never a contracted rate.
export const INVENTORY_PAGE_PLANNING_MICROUSD = 1_000_000;
export const MAX_SYNDICATION_ROWS_PER_REQUEST = 1500;
export const MAX_ROOFTOP_IDS_PER_REQUEST = 10;
export const planningRates: Rates = { inventoryPage: INVENTORY_PAGE_PLANNING_MICROUSD / 10_000, enhancedDecode: 8, listingCheck: 0.2 };
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
export function estimateUsageCents(u: Usage, r: Rates = planningRates): number {
  if (!Object.values(u).every(count) || !Object.values(r).every(n => Number.isFinite(n) && n >= 0)) throw new Error("invalid_usage");
  const total = u.inventoryPages * r.inventoryPage + u.enhancedDecodes * r.enhancedDecode + u.listingChecks * r.listingCheck;
  if (!Number.isFinite(total) || total > Number.MAX_SAFE_INTEGER) throw new Error("usage_overflow");
  return Math.ceil(total);
}
export function planBatch(ids: readonly string[], maxIds: number): string[][] {
  if (!Number.isSafeInteger(maxIds) || maxIds < 1 || maxIds > MAX_ROOFTOP_IDS_PER_REQUEST) throw new Error("invalid_batch_limit");
  if (ids.length > 1000 || ids.some(id => !/^[A-Za-z0-9_-]+$/.test(id)) || new Set(ids).size !== ids.length) throw new Error("invalid_rooftops");
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += maxIds) out.push(ids.slice(i, i + maxIds));
  return out;
}
export type SyndicationProjection = { requestsPerRun: number; microusdPerRun: number; batches: number };
// Expected paid requests for one collection run: rooftops are combined into
// batches of up to maxIds, and each batch pages only until its total is reached.
export function projectSyndicationRequests(listingsPerRooftop: readonly number[], options: { maxIds?: number; rowsPerRequest?: number; microusdPerRequest?: number } = {}): SyndicationProjection {
  const maxIds = options.maxIds ?? MAX_ROOFTOP_IDS_PER_REQUEST, rows = options.rowsPerRequest ?? MAX_SYNDICATION_ROWS_PER_REQUEST;
  const rate = options.microusdPerRequest ?? INVENTORY_PAGE_PLANNING_MICROUSD;
  if (!Number.isSafeInteger(maxIds) || maxIds < 1 || maxIds > MAX_ROOFTOP_IDS_PER_REQUEST || !Number.isSafeInteger(rows) || rows < 1 ||
      rows > MAX_SYNDICATION_ROWS_PER_REQUEST || !Number.isSafeInteger(rate) || rate < 0 || !listingsPerRooftop.every(count)) throw new Error("invalid_projection");
  let requestsPerRun = 0, batches = 0;
  for (let i = 0; i < listingsPerRooftop.length; i += maxIds) {
    const total = listingsPerRooftop.slice(i, i + maxIds).reduce((a, b) => a + b, 0);
    requestsPerRun += Math.max(1, Math.ceil(total / rows)); batches++;
  }
  return { requestsPerRun, microusdPerRun: requestsPerRun * rate, batches };
}
export type BuildEvidence = { vin: string; version: string | null; buildCode: string | null; optionCodes: readonly string[] | null; optionsComplete: boolean; verified: boolean };
export function exactFactoryEvidence(a: BuildEvidence, b: BuildEvidence): boolean {
  const valid = (x: BuildEvidence) => /^[A-HJ-NPR-Z0-9]{17}$/.test(x.vin) && x.verified && x.optionsComplete && !!x.version?.trim() && !!x.buildCode?.trim() && x.optionCodes !== null && x.optionCodes.every(c => !!c.trim());
  if (!valid(a) || !valid(b) || a.vin === b.vin || a.version !== b.version || a.buildCode !== b.buildCode) return false;
  const keys = (x: BuildEvidence) => JSON.stringify([...new Set(x.optionCodes!.map(c => c.trim().toUpperCase()))].sort());
  return keys(a) === keys(b);
}
// Context only: never pass this estimate into the verified offer ranking.
export function msrpAdjustedHeadline(competitorPrice: number, subjectMsrp: number, competitorMsrp: number): number | null {
  if (![competitorPrice, subjectMsrp, competitorMsrp].every(n => count(n) && n > 0)) return null;
  const adjusted = competitorPrice + (subjectMsrp - competitorMsrp);
  return Number.isSafeInteger(adjusted) && adjusted > 0 ? adjusted : null;
}
export function canRequestPaidData(gate: { releaseEnabled: boolean; licenseVerified: boolean; providerCertified: boolean; remainingCents: number; reservationCents: number }): boolean {
  return gate.releaseEnabled === true && gate.licenseVerified === true && gate.providerCertified === true && count(gate.remainingCents) && count(gate.reservationCents) && gate.reservationCents > 0 && gate.remainingCents >= gate.reservationCents;
}
