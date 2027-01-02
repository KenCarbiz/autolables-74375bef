import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { summarizeSoldPage, SOLD_MIN_SAMPLE, SOLD_SAMPLE_VERSION } from "../../../supabase/functions/vehicle-enrich/soldSample.ts";
import { projectMarketMeta } from "../../../supabase/functions/_shared/publicListingProjection.ts";
import { derivePassport, deriveSoldClaims, type PassportData } from "../passportV2Data";
import { checkCustomerExitWording } from "./soldLanguage";
import type { VehicleListing } from "@/hooks/useVehicleListing";

const row = (i: number, price: number, over: Record<string, unknown> = {}) => ({
  id: `R${i}`, vin: `VIN${String(i).padStart(14, "0")}`, price, dom: 20 + i, miles: 10000 + i * 100,
  last_seen_at_date: "2026-10-20T00:00:00.000Z", ...over,
});
const page = (n: number) => Array.from({ length: n }, (_, i) => row(i + 1, 30000 + i * 1000));

describe("exited-listing sample", () => {
  it("counts the sample separately from the provider's cohort size", () => {
    const s = summarizeSoldPage(page(50), 312, "SUBJECT");
    expect(s.count).toBe(312);
    expect(s.sample_size).toBe(50);
    expect(s.truncated).toBe(true);
    expect(s.sample_version).toBe(SOLD_SAMPLE_VERSION);
  });

  it("is the same whatever order the page arrived in", () => {
    const a = summarizeSoldPage(page(12), 12, "SUBJECT");
    const b = summarizeSoldPage([...page(12)].reverse(), 12, "SUBJECT");
    expect(b).toEqual(a);
    expect(a.truncated).toBe(false);
  });

  it("takes the mean of the two middle values for an even sample", () => {
    expect(summarizeSoldPage(page(6), 6, "SUBJECT").price_median).toBe(32500);
    expect(summarizeSoldPage(page(7), 7, "SUBJECT").price_median).toBe(33000);
  });

  it("removes the subject and duplicate VINs, keeping the latest copy", () => {
    const rows = [...page(6), row(99, 1, { vin: "SUBJECT" }), row(1, 99999, { id: "R1-old", last_seen_at_date: "2026-09-01T00:00:00.000Z" })];
    const s = summarizeSoldPage(rows, 8, "subject");
    expect(s.sample_size).toBe(6);
    expect(s.price_median).toBe(32500);
  });

  it("withholds medians below the minimum sample", () => {
    const s = summarizeSoldPage(page(SOLD_MIN_SAMPLE - 1), 4, "SUBJECT");
    expect(s.price_median).toBeNull();
    expect(s.dom_median).toBeNull();
    expect(s.miles_median).toBeNull();
    expect(s.sample_size).toBe(SOLD_MIN_SAMPLE - 1);
  });

  it("falls back to the sample size when the provider reports no cohort size", () => {
    const s = summarizeSoldPage(page(8), null, "SUBJECT");
    expect(s.count).toBe(8);
    expect(s.truncated).toBe(false);
  });
});

describe("the exited-listing price claim needs its own sample", () => {
  const data = (meta: Record<string, unknown>) => ({
    price: 30000, marketAvg: 34000,
    marketMeta: {
      soldDisplayable: true, soldCount: 300, soldState: "CT", soldScope: "model_year_state",
      soldPriceMedian: 33000, soldMilesMedian: 40000, soldDomMedian: 30, ...meta,
    },
  }) as unknown as PassportData;

  it("a row written before sold-sample-v1 prints no dollar figure", () => {
    const c = deriveSoldClaims(data({ soldSampleSize: null, soldTruncated: null }), 30000);
    expect(c.soldPrice).toBeNull();
    expect(c.velocity).toContain("300 ");
  });

  it("a truncated page prints no dollar figure", () => {
    expect(deriveSoldClaims(data({ soldSampleSize: 50, soldTruncated: true }), 30000).soldPrice).toBeNull();
  });

  it("a sample under ten prints no dollar figure", () => {
    expect(deriveSoldClaims(data({ soldCount: 9, soldSampleSize: 9, soldTruncated: false }), 30000).soldPrice).toBeNull();
  });

  it("a whole cohort of at least ten prints the figure and names the sample it came from", () => {
    const c = deriveSoldClaims(data({ soldCount: 14, soldSampleSize: 12, soldTruncated: false }), 30000);
    expect(c.soldPrice?.amount).toBe(3000);
    expect(c.soldPrice?.sub).toBe("Median last advertised price of 12 listings that left the market in CT; advertised prices, not transaction prices");
    expect(checkCustomerExitWording(c.soldPrice?.sub).offending).toEqual([]);
    expect(c.velocity).toContain("14 ");
  });
});

describe("the sample reaches the Passport", () => {
  const stored = {
    count: 14, sample_size: 12, truncated: false, sample_version: SOLD_SAMPLE_VERSION,
    price_median: 33000, dom_median: 30, miles_median: 40000, scope: "model_year_state", state: "CT",
    exit_basis: "recents_listings_not_confirmed_sales", checked_at: new Date().toISOString(), source: "marketcheck_recents",
  };

  it("ships the sample size and the truncation flag to a shopper and nothing else new", () => {
    const shipped = projectMarketMeta({ sold_stats: stored })?.sold_stats as Record<string, unknown>;
    expect(shipped.sample_size).toBe(12);
    expect(shipped.truncated).toBe(false);
    expect(Object.keys(shipped).sort()).toEqual(
      ["checked_at", "count", "dom_median", "miles_median", "price_median", "sample_size", "scope", "source", "state", "truncated"],
    );
  });

  it("is read from the stored row, and stays unknown on a row without it", () => {
    const listing = (sold_stats: Record<string, unknown>) =>
      ({ ymm: "2024 Acura MDX", price: 30000, market_meta: { sold_stats } }) as unknown as VehicleListing;
    const withSample = derivePassport(listing(stored)).marketMeta;
    expect(withSample.soldSampleSize).toBe(12);
    expect(withSample.soldTruncated).toBe(false);
    const { sample_size: _s, truncated: _t, ...legacy } = stored;
    const without = derivePassport(listing(legacy)).marketMeta;
    expect(without.soldSampleSize).toBeNull();
    expect(without.soldTruncated).toBeNull();
  });
});

describe("vehicle-enrich stores the sample", () => {
  const src = readFileSync("supabase/functions/vehicle-enrich/index.ts", "utf8");
  const start = src.indexOf("async function fetchSoldStats(");
  const body = src.slice(start, src.indexOf("\n}\n", start));

  it("summarizes the page through the tested function and relaxes on the sample, not on num_found", () => {
    expect(start).toBeGreaterThan(0);
    expect(body).toContain("return summarizeSoldPage(rows, num(b?.num_found), subjectVin);");
    expect(body).toContain("r1.sample_size >= SOLD_MIN_SAMPLE");
    expect(body).toContain("r2.sample_size >= SOLD_MIN_SAMPLE");
    expect(body).toContain("sample_size: r.sample_size ?? null");
    expect(body).toContain("truncated: r.truncated ?? null");
  });
});
