// Evidence screening for a comparable cohort, shared by vehicle-enrich and
// marketcheck-comps. It runs on the market rows after splitCohortRows and
// before trimCohortOutliers.
//
// Like compCohort.ts, nothing in this file reads the subject's asking price,
// and no rule looks at how much a row costs. A row is set aside for what it is
// (a second copy of one car, a listing no longer being crawled, one that has
// sat far beyond this market's own pace, a branded title, a non-retail
// seller), so a suspect cheap row and a suspect expensive row leave by the
// same rule.

import { properMedian, type CohortDescriptor } from "./compCohort.ts";

/** Dealers work a 60/90-day turn; no market's stale cutoff goes below this. */
export const STALE_DOM_FLOOR_DAYS = 90;
/** A listing past this multiple of the cohort's median days on market is stale. */
export const STALE_DOM_PACE_MULTIPLIER = 2;
/** An "active" listing the provider has not crawled for this long is likely gone. */
export const NOT_SEEN_MAX_DAYS = 14;
/** Certification is matched only when at least this many matching peers exist. */
export const CERTIFICATION_PEER_MIN = 3;

const DAY_MS = 86_400_000;

export interface ScreenRow {
  vin?: unknown;
  price?: unknown;
  dom?: unknown;
  dom_active?: unknown;
  last_seen_at?: unknown;
  last_seen_at_date?: unknown;
  carfax_clean_title?: unknown;
  seller_type?: unknown;
  is_certified?: unknown;
  [k: string]: unknown;
}

const toNum = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

const positive = (v: unknown): number | null => {
  const n = toNum(v);
  return n != null && n > 0 ? n : null;
};

/**
 * A provider flag in three states. Feeds send 1/0, "Y"/"N" and "true"/"false"
 * for one field, and a missing or unreadable value is unknown, never false.
 */
export const readFlag = (v: unknown): boolean | null => {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v !== 0 : null;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (s === "true" || s === "1" || s === "y" || s === "yes" || s === "t") return true;
    if (s === "false" || s === "0" || s === "n" || s === "no" || s === "f") return false;
  }
  return null;
};

/** When the provider last crawled the listing. It stamps epoch seconds; an ISO date may ride beside it. */
export const lastSeenMs = (row: ScreenRow): number | null => {
  const n = toNum(row.last_seen_at);
  const fromEpoch = n == null ? null : n > 1e11 ? n : n * 1000;
  if (fromEpoch != null && fromEpoch >= 1e12) return fromEpoch;
  for (const v of [row.last_seen_at_date, row.last_seen_at]) {
    if (typeof v !== "string" || toNum(v) != null) continue;
    const t = Date.parse(v);
    if (Number.isFinite(t)) return t;
  }
  return null;
};

export const rowDom = (row: ScreenRow): number | null => positive(row.dom) ?? positive(row.dom_active);

/**
 * One car, one vote. A VIN syndicated to several sites comes back as one row
 * per source; the most recently crawled copy is kept, in the first copy's
 * position. A row with no VIN cannot be shown to be a duplicate and is kept.
 */
export function dedupeByVin<T extends ScreenRow>(rows: T[]): { rows: T[]; duplicates: number } {
  const at = new Map<string, number>();
  const out: T[] = [];
  let duplicates = 0;
  for (const row of rows) {
    const vin = String(row.vin ?? "").trim().toUpperCase();
    if (!vin) { out.push(row); continue; }
    const i = at.get(vin);
    if (i === undefined) { at.set(vin, out.length); out.push(row); continue; }
    duplicates++;
    const seenNew = lastSeenMs(row) ?? 0;
    const seenOld = lastSeenMs(out[i]) ?? 0;
    const fresher = seenNew > seenOld
      || (seenNew === seenOld && positive(out[i].price) == null && positive(row.price) != null);
    if (fresher) out[i] = row;
  }
  return { rows: out, duplicates };
}

/**
 * Days on market beyond which a listing is not market evidence, in either
 * price direction: twice the cohort's own median, never below the floor. The
 * median (not the mean) sets the pace so stale rows cannot raise their own
 * cutoff, and the floor keeps a fast market from discarding ordinary stock.
 */
export const staleDomCutoff = (doms: number[]): number => {
  const pace = properMedian(doms.filter((d) => d > 0).sort((a, z) => a - z));
  return Math.max(STALE_DOM_FLOOR_DAYS, pace != null ? Math.round(pace * STALE_DOM_PACE_MULTIPLIER) : 0);
};

export interface ScreenExclusions {
  duplicate_vin: number;
  not_recently_seen: number;
  branded_title: number;
  non_dealer_seller: number;
  stale_listing: number;
}

export interface ScreenedCohort<T> {
  rows: T[];
  /** Each removed row is counted once, under the first rule that removed it. */
  excluded: ScreenExclusions;
  staleDomCutoffDays: number;
}

/**
 * Screen market rows before any statistic is computed from them.
 *
 * A row the provider does not describe (no crawl stamp, no days on market, no
 * title flag, no seller type) is kept: an unknown is not a reason to exclude.
 * The pace is measured on the rows that pass the other rules, so listings that
 * are already gone do not set it.
 */
export function screenCohortRows<T extends ScreenRow>(rows: T[], nowMs: number): ScreenedCohort<T> {
  const deduped = dedupeByVin(rows);
  const excluded: ScreenExclusions = {
    duplicate_vin: deduped.duplicates, not_recently_seen: 0, branded_title: 0, non_dealer_seller: 0, stale_listing: 0,
  };
  const eligible = deduped.rows.filter((row) => {
    const seen = lastSeenMs(row);
    if (seen != null && nowMs - seen > NOT_SEEN_MAX_DAYS * DAY_MS) { excluded.not_recently_seen++; return false; }
    if (readFlag(row.carfax_clean_title) === false) { excluded.branded_title++; return false; }
    const seller = String(row.seller_type ?? "").trim().toLowerCase();
    if (seller && seller !== "dealer") { excluded.non_dealer_seller++; return false; }
    return true;
  });
  const staleDomCutoffDays = staleDomCutoff(eligible.map(rowDom).filter((d): d is number => d != null));
  const kept = eligible.filter((row) => {
    const dom = rowDom(row);
    if (dom != null && dom > staleDomCutoffDays) { excluded.stale_listing++; return false; }
    return true;
  });
  return { rows: kept, excluded, staleDomCutoffDays };
}

export type CertificationBasis = "certified_peers" | "non_certified_peers" | "mixed" | "not_applicable";

/**
 * The subject's side of the match, from the listing's internal certification
 * state (certificationTruth.ts: the stored record first, then the feed-derived
 * condition). An unknown subject is matched against nothing.
 */
export const subjectCertifiedFromState = (state: unknown): boolean | null =>
  state === "certified" ? true : state === "not_certified" ? false : null;

/**
 * Condition matching for the like-for-like set. A certified car carries a
 * warranty premium, so it is judged against certified peers and a non-certified
 * car against non-certified ones, in both directions, whenever enough of them
 * exist. Too few and the set is left whole and recorded as mixed. The provider
 * sets the flag on certified rows and omits it otherwise, so only an explicit
 * true counts as certified.
 */
export function matchCertification<T extends ScreenRow>(
  rows: T[], subjectCertified: boolean | null,
): { rows: T[]; basis: CertificationBasis; removed: number } {
  if (subjectCertified == null || rows.length === 0) return { rows, basis: "not_applicable", removed: 0 };
  const peers = rows.filter((r) => (readFlag(r.is_certified) === true) === subjectCertified);
  if (peers.length < rows.length && peers.length < CERTIFICATION_PEER_MIN) return { rows, basis: "mixed", removed: 0 };
  return {
    rows: peers,
    basis: subjectCertified ? "certified_peers" : "non_certified_peers",
    removed: rows.length - peers.length,
  };
}

export type ScreenedCohortDescriptor = Omit<CohortDescriptor, "excluded"> & {
  excluded: CohortDescriptor["excluded"] & ScreenExclusions;
  stale_dom_cutoff_days: number;
  not_seen_max_days: number;
};

/** Add what the screen removed, and the rules it used, to the stored cohort record. */
export const recordScreening = (cohort: CohortDescriptor, screen: ScreenedCohort<unknown>): ScreenedCohortDescriptor => ({
  ...cohort,
  excluded: { ...cohort.excluded, ...screen.excluded },
  stale_dom_cutoff_days: screen.staleDomCutoffDays,
  not_seen_max_days: NOT_SEEN_MAX_DAYS,
});
