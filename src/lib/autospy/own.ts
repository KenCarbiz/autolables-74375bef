import type { ObservationPrice } from "./contracts.ts";
import { isAutospyEligibleListing } from "./access.ts";
import type { BuildIdentity } from "./match.ts";
import { amountCents, dollarsToCents } from "./money.ts";
import { normalizeObservationPrice } from "./normalize.ts";

// The dealer's own listing as an AutoSpy subject. Read from the listing row the
// inventory screens already show; identity is the listing id plus VIN, and a
// listing that is not new, or is sold or archived, is never a subject.

export interface OwnListingRow {
  id: string;
  vin: string | null;
  condition: string | null;
  status: string | null;
  archived_at: string | null;
  ymm: string | null;
  trim: string | null;
  price: number | string | null;
  doc_fee: number | string | null;
  store_id: string | null;
  owning_store_id: string | null;
  mc_raw: unknown;
  stock_number?: string | null;
  hero_image_url?: string | null;
}

export const OWN_LISTING_COLUMNS = "id, vin, condition, status, archived_at, ymm, trim, price, doc_fee, store_id, owning_store_id, mc_raw, hero_image_url";

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export function parseYmm(ymm: string | null): { year: number | null; make: string | null; model: string | null } {
  const m = (ymm ?? "").trim().match(/^(\d{4})\s+(\S+)\s+(.+)$/);
  if (!m) return { year: null, make: null, model: null };
  return { year: Number(m[1]), make: m[2], model: m[3] };
}

export function ownBuild(row: OwnListingRow): BuildIdentity {
  const raw = rec(row.mc_raw);
  const b = rec(raw.build);
  const ymm = parseYmm(row.ymm);
  const year = typeof b.year === "number" ? b.year : ymm.year;
  return {
    year,
    make: str(b.make) ?? ymm.make,
    model: str(b.model) ?? ymm.model,
    trim: str(row.trim) ?? str(b.trim),
    drivetrain: str(b.drivetrain),
    powertrain: str(b.powertrain) ?? str(b.fuel_type),
    body: str(b.body_type),
    options: null,
  };
}

export function ownPrice(row: OwnListingRow): ObservationPrice {
  const raw = rec(row.mc_raw);
  // Rank on the headline the dealer advertises, read from the same MarketCheck
  // syndication as competitor prices; row.price holds MSRP from the feed.
  const advertised = dollarsToCents(raw.price);
  return normalizeObservationPrice({
    advertisedCents: advertised != null && advertised > 0 ? advertised : dollarsToCents(row.price),
    scenario: "cash",
    priceIncludesFees: typeof raw.price_includes_fees === "boolean" ? raw.price_includes_fees : null,
    mandatoryFeesCents: amountCents(row.doc_fee),
    conditionalDiscountsEmbeddedCents: null,
  });
}

/** Whether a listing belongs to this rooftop. A tenant with one synthesized store keys it by tenant id. */
export function listingInRooftop(row: OwnListingRow, rooftopId: string, tenantId: string): boolean {
  const store = row.owning_store_id ?? row.store_id;
  return store ? store === rooftopId : rooftopId === tenantId;
}

export function isOwnSubject(row: OwnListingRow): boolean {
  return !!row.vin && isAutospyEligibleListing({ condition: row.condition, archived: !!row.archived_at, status: row.status });
}

// Files.com feed presence for one physical store. A listing stays published
// while the feed has it in retirement review, so a listing whose every feed
// row for the store is not present is not live inventory. A listing with no
// feed row (legacy or hand-entered) is unaffected.
export const FEED_PRESENCE_COLUMNS = "listing_id, presence";
export interface FeedPresenceRow { listing_id: string | null; presence: string | null }
export function feedHeldListingIds(rows: FeedPresenceRow[]): Set<string> {
  const present = new Set<string>(), seen = new Set<string>();
  for (const r of rows) {
    if (!r.listing_id) continue;
    seen.add(r.listing_id);
    if (r.presence === "present") present.add(r.listing_id);
  }
  return new Set([...seen].filter((id) => !present.has(id)));
}
