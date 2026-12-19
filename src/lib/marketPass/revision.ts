import { digest } from "../market/hash.ts";
import { MARKETPASS_ASSESSMENT_VERSION } from "../intelligence/marketPass/contracts.ts";

// A cache key for everything a MarketPASS page is built from. AutoFilm stores
// the page and asks for this value on each customer view; a different value
// means rebuild. Built only from stored rows, so asking costs no provider call.
//
// Bump REVISION_SCHEMA whenever the page builder changes what it reads, so a
// code deploy also retires every stored page.
export const MARKETPASS_REVISION_SCHEMA = "marketpass-revision-1";

// Columns that move on every shopper view (increment_listing_view, and the
// updated_at trigger it fires). Content changes still change the digest
// because every other column is hashed directly.
const VOLATILE_ROW_KEYS = new Set(["view_count", "last_viewed_at", "updated_at", "views", "unique_view_count"]);

export interface MarketPassRevisionInput {
  row: Record<string, unknown>;
  settings: unknown;
  inspection: unknown;
  recon: unknown;
  documents: unknown[];
  /** Other dated inputs the page reads: latest sign-offs, value history, estimator config. */
  extra?: Record<string, unknown>;
  nowMs: number;
}

export function marketPassRevision(input: MarketPassRevisionInput): string {
  const row = Object.fromEntries(Object.entries(input.row ?? {}).filter(([k]) => !VOLATILE_ROW_KEYS.has(k)));
  return digest({
    schema: MARKETPASS_REVISION_SCHEMA,
    assessment: MARKETPASS_ASSESSMENT_VERSION,
    // Freshness windows (inspection 30 days, comparables 7, recall, title) are
    // day-granular, so the page can change with no input change. One UTC day
    // per revision keeps an aged "current" fact from being served as current.
    day: Math.floor(input.nowMs / 86_400_000),
    row,
    settings: input.settings ?? null,
    inspection: input.inspection ?? null,
    recon: input.recon ?? null,
    documents: input.documents ?? [],
    extra: input.extra ?? null,
  });
}
