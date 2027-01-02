// What vehicle-enrich stores from a comparable search.
//
// The request itself is already independent of the subject's asking price
// (see ../_shared/compCohort.ts and fetchComps). What was written to
// vehicle_listings.comparables was still left to chance. It is decided here,
// by functions that never see the subject's price and never depend on the
// order the provider returned its rows in.
//
// Pure: no Deno globals, no network, no clock.

export const COMP_ACQUISITION_VERSION = "comp-acquisition-v1";

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag => (v && typeof v === "object" && !Array.isArray(v) ? (v as Bag) : {});
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.replace(/[$,\s]/g, "")) : NaN;
  return Number.isFinite(n) ? n : null;
};
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const isoFrom = (dateStr: unknown, epochSeconds: unknown): string | null => {
  const d = text(dateStr);
  if (d && Number.isFinite(Date.parse(d))) return new Date(Date.parse(d)).toISOString();
  const e = num(epochSeconds);
  return e != null && e > 0 ? new Date(e * 1000).toISOString() : null;
};

/** A provider certification flag with three states; absence is unknown, never false. */
const certifiedOf = (v: unknown): boolean | null =>
  v === true || v === "true" || v === 1 ? true : v === false || v === "false" || v === 0 ? false : null;

/**
 * One stored comparable. The first nine keys are the shape every existing
 * reader already knows; the rest are what the value engine needs to tell a
 * certified car from an ordinary one, one dealer from another and a fresh
 * listing from an old one. Shoppers never receive more than price, miles,
 * heading, trim, distance, days listed and image (projectComparables).
 */
export interface StoredComparable {
  vin: string | null;
  ymm: string | null;
  trim: string | null;
  miles: number | null;
  price: number | null;
  dist: number | null;
  dealer: string | null;
  dom: number | null;
  image: string | null;
  listing_id: string | null;
  year: number | null;
  drivetrain: string | null;
  msrp: number | null;
  certified: boolean | null;
  inventory_type: string | null;
  dealer_id: string | null;
  dealer_type: string | null;
  seller_type: string | null;
  source: string | null;
  dom_active: number | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
  /** Every fee-related key the provider sent, verbatim. Never interpreted here. */
  fee_evidence: Bag | null;
}

/** Map one provider listing to the stored comparable. */
export function toStoredComparable(raw: unknown): StoredComparable {
  const l = bag(raw);
  const build = bag(l.build);
  const dealer = bag(l.dealer);
  const photos = bag(l.media).photo_links;
  const fees: Bag = {};
  for (const [k, v] of Object.entries(l)) if (/fee/i.test(k) && v != null) fees[k] = v;
  return {
    vin: text(l.vin)?.toUpperCase() ?? null,
    ymm: text(l.heading) ?? ([build.year, build.make, build.model].filter(Boolean).join(" ") || null),
    trim: text(build.trim),
    miles: num(l.miles),
    price: num(l.price),
    dist: num(l.dist),
    dealer: text(dealer.name) ?? text(l.seller_name),
    dom: num(l.dom),
    image: Array.isArray(photos) ? text(photos[0]) : null,
    listing_id: text(l.id),
    year: num(build.year),
    drivetrain: text(build.drivetrain),
    msrp: num(l.msrp),
    certified: certifiedOf(l.is_certified),
    inventory_type: text(l.inventory_type),
    dealer_id: dealer.id != null && dealer.id !== "" ? String(dealer.id) : null,
    dealer_type: text(dealer.dealer_type),
    seller_type: text(l.seller_type),
    source: text(l.source),
    dom_active: num(l.dom_active),
    first_seen_at: isoFrom(l.first_seen_at_date, l.first_seen_at),
    last_seen_at: isoFrom(l.last_seen_at_date, l.last_seen_at),
    fee_evidence: Object.keys(fees).length ? fees : null,
  };
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const byDistanceThenVin = (a: StoredComparable, b: StoredComparable): number => {
  const da = a.dist ?? Number.POSITIVE_INFINITY, db = b.dist ?? Number.POSITIVE_INFINITY;
  if (da !== db) return da - db;
  return compare(a.vin ?? "", b.vin ?? "") || compare(a.listing_id ?? "", b.listing_id ?? "");
};

/** The most recently seen copy of a VIN wins; ties fall to (distance, listing id), never to arrival order. */
function dedupeByVin(rows: StoredComparable[]): { kept: StoredComparable[]; duplicates: number } {
  const best = new Map<string, StoredComparable>();
  let duplicates = 0;
  for (const r of rows) {
    const vin = r.vin as string;
    const cur = best.get(vin);
    if (!cur) { best.set(vin, r); continue; }
    duplicates++;
    const ta = Date.parse(r.last_seen_at ?? "") || 0, tb = Date.parse(cur.last_seen_at ?? "") || 0;
    if (ta > tb || (ta === tb && byDistanceThenVin(r, cur) < 0)) best.set(vin, r);
  }
  return { kept: [...best.values()], duplicates };
}

export interface StoredSample {
  /** What is written to vehicle_listings.comparables: external listings only. */
  market: StoredComparable[];
  diagnostics: {
    version: string;
    /** External rows handed in, before anything was set aside. */
    received: number;
    stored: number;
    missing_vin_or_price: number;
    duplicate_vins: number;
  };
}

/**
 * The stored sample from the external rows of one provider page: every listing
 * with a VIN and a price, one row per VIN, ordered by (distance, VIN). There is
 * no slice and no outlier cut, because both are where selection crept in
 * before; the value engine removes outliers itself and records why. The result
 * depends only on the SET of rows, so the same listings always store the same
 * way whatever order they arrived in.
 *
 * The caller passes rows that already exclude the subject VIN and the selling
 * dealer's own rooftop (splitCohortRows).
 */
export function buildStoredSample(externalRows: unknown[]): StoredSample {
  const mapped = externalRows.map(toStoredComparable);
  const usable = mapped.filter((r) => r.vin && r.price != null && r.price > 0);
  const { kept, duplicates } = dedupeByVin(usable);
  const market = kept.sort(byDistanceThenVin);
  return {
    market,
    diagnostics: {
      version: COMP_ACQUISITION_VERSION,
      received: externalRows.length,
      stored: market.length,
      missing_vin_or_price: mapped.length - usable.length,
      duplicate_vins: duplicates,
    },
  };
}
