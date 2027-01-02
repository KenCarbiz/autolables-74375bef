// What one page of exited listings can and cannot say.
//
// The recents search reports num_found for the whole cohort but returns at
// most one page of listings, in an order we do not control. The stored medians
// came from that page while the stored count was num_found, so a caption could
// read "median of <num_found> listings" over a median taken from at most fifty
// of them. Here the sample the medians come from is counted on its own, one
// row per VIN with the subject removed, and a page that is only part of the
// cohort is marked so no dollar claim is drawn from rows the provider chose.
//
// Pure: no Deno globals, no network, no clock.

import { properMedian } from "../_shared/compCohort.ts";

export const SOLD_SAMPLE_VERSION = "sold-sample-v1";

/** Listings a page must hold before a median is taken from it. */
export const SOLD_MIN_SAMPLE = 5;

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag => (v && typeof v === "object" && !Array.isArray(v) ? (v as Bag) : {});
const positive = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.replace(/[$,\s]/g, "")) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};
const median = (xs: number[]): number | null => properMedian([...xs].sort((a, z) => a - z));
const lastSeen = (l: Bag): number =>
  Date.parse(String(l.last_seen_at_date ?? "")) || Number(l.last_seen_at ?? 0) * 1000 || 0;

export interface SoldSample {
  /** Whole-cohort size the provider reported; the velocity figure. */
  count: number;
  /** Listings the medians were computed from. */
  sample_size: number;
  /** True when the page is only part of the cohort. */
  truncated: boolean;
  price_median: number | null;
  dom_median: number | null;
  miles_median: number | null;
  sample_version: string;
}

export function summarizeSoldPage(rows: unknown[], numFound: number | null, subjectVin: string): SoldSample {
  const subject = subjectVin.trim().toUpperCase();
  const byVin = new Map<string, Bag>();
  for (const raw of rows) {
    const l = bag(raw);
    const vin = String(l.vin ?? "").trim().toUpperCase();
    if (!vin || vin === subject) continue;
    const prev = byVin.get(vin);
    if (!prev || lastSeen(l) > lastSeen(prev) || (lastSeen(l) === lastSeen(prev) && String(l.id ?? "") < String(prev.id ?? ""))) {
      byVin.set(vin, l);
    }
  }
  const kept = [...byVin.values()];
  const values = (key: string) => kept.map((l) => positive(l[key])).filter((n): n is number => n != null);
  const enough = kept.length >= SOLD_MIN_SAMPLE;
  return {
    count: numFound ?? kept.length,
    sample_size: kept.length,
    truncated: numFound != null && numFound > rows.length,
    price_median: enough ? median(values("price")) : null,
    dom_median: enough ? median(values("dom")) : null,
    miles_median: enough ? median(values("miles")) : null,
    sample_version: SOLD_SAMPLE_VERSION,
  };
}
