import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import {
  buildStoredSample, toStoredComparable, COMP_ACQUISITION_VERSION,
} from "../../../supabase/functions/vehicle-enrich/compAcquisition.ts";
import { splitCohortRows } from "../../../supabase/functions/_shared/compCohort.ts";
import { projectComparables } from "../../../supabase/functions/_shared/publicListingProjection.ts";
import { legacyComparableToCandidate } from "./legacyAdapter.ts";
import { buildMarketView } from "./marketView.ts";

const NOW = Date.parse("2026-10-31T00:00:00.000Z");
const SUBJECT_VIN = "3PCAJ5FB1SF109999";
const OWN_DEALER = "Harte Infiniti";

/** A provider row as MarketCheck active search returns it. Synthetic throughout. */
const listing = (i: number, price: number, over: Record<string, unknown> = {}) => ({
  id: `L${String(i).padStart(4, "0")}`,
  vin: `5N1AJ5FB1SF1${String(i).padStart(5, "0")}`,
  heading: "Used 2025 INFINITI QX50 SPORT",
  price, miles: 10000 + i * 250, dist: 5 + ((i * 37) % 90),
  is_certified: false,
  build: { year: 2025, make: "INFINITI", model: "QX50", trim: "Sport", drivetrain: "AWD" },
  dealer: { id: 9000 + i, name: `Dealer ${i}`, dealer_type: "franchise" },
  last_seen_at_date: "2026-10-30T12:00:00.000Z",
  dom: 10 + i,
  media: { photo_links: [`https://img.example/${i}.jpg`] },
  ...over,
});

const PRICES = [33900, 35400, 36950, 37800, 38400, 38900, 39500, 39950, 40800, 41500, 42300, 43900, 45200, 47800, 51900];
const page = () => PRICES.map((p, i) => listing(i + 1, p));

/** Fisher-Yates with a seeded generator, so a failing order can be replayed. */
function shuffled<T>(xs: T[], seed: number): T[] {
  const out = [...xs];
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const engineSubject = (price: number) => ({
  vin: SUBJECT_VIN, year: 2025, make: "INFINITI", model: "QX50", trim: "Sport",
  drivetrain: "AWD", powertrain: null, mileage: 12000, certified: false,
  price, advertisedPriceBeforeDoc: price - 895, websiteSalePrice: price,
  docFee: 895, advertisedExcludesDocFee: false, mandatoryDealerAddOns: 0,
  dealerType: "franchise" as const, zip: "06120",
});

const value = (rows: unknown[], subjectPrice = 40000) => {
  const sample = buildStoredSample(rows);
  const { view, explanation } = buildMarketView({
    subject: engineSubject(subjectPrice), condition: "used",
    candidates: sample.market.map((c) => legacyComparableToCandidate(c)),
    identity: { names: [OWN_DEALER] },
    provider: null, nowMs: NOW,
  });
  const primary = explanation.comparables.filter((c) => c.inclusionStatus === "primary").map((c) => c.vin).sort();
  return { sample, view, explanation, primary };
};

describe("stored comparable sample (comp-acquisition-v1)", () => {
  it("is identical whatever order the provider returned the rows in", () => {
    const base = buildStoredSample(page());
    for (let seed = 1; seed <= 25; seed++) {
      expect(buildStoredSample(shuffled(page(), seed))).toEqual(base);
    }
  });

  it("is identical when the provider sorted by price either way", () => {
    const asc = [...page()].sort((a, b) => a.price - b.price);
    const desc = [...page()].sort((a, b) => b.price - a.price);
    expect(buildStoredSample(asc)).toEqual(buildStoredSample(desc));
  });

  it("keeps both the cheapest and the dearest listings, with no slice", () => {
    const s = buildStoredSample(page());
    const prices = s.market.map((c) => c.price);
    expect(s.market).toHaveLength(PRICES.length);
    expect(prices).toContain(Math.min(...PRICES));
    expect(prices).toContain(Math.max(...PRICES));
  });

  it("stores a full provider page of fifty", () => {
    const fifty = Array.from({ length: 50 }, (_, i) => listing(i + 1, 30000 + i * 100));
    expect(buildStoredSample(fifty).market).toHaveLength(50);
  });

  it("is ordered by distance, then VIN", () => {
    const s = buildStoredSample([...page(), listing(70, 40000, { dist: undefined })]);
    for (let i = 1; i < s.market.length; i++) {
      const a = s.market[i - 1], b = s.market[i];
      const da = a.dist ?? Infinity, db = b.dist ?? Infinity;
      expect(da < db || (da === db && (a.vin ?? "") <= (b.vin ?? ""))).toBe(true);
    }
    expect(s.market[s.market.length - 1].dist).toBeNull();
  });

  it("resolves a duplicate VIN to its most recently seen copy regardless of order", () => {
    const old = listing(1, 39000, { last_seen_at_date: "2026-10-01T00:00:00.000Z", id: "OLD" });
    const fresh = listing(1, 38500, { last_seen_at_date: "2026-10-30T00:00:00.000Z", id: "NEW" });
    for (const rows of [[old, fresh], [fresh, old]]) {
      const s = buildStoredSample(rows);
      expect(s.market).toHaveLength(1);
      expect(s.market[0].listing_id).toBe("NEW");
      expect(s.diagnostics.duplicate_vins).toBe(1);
    }
  });

  it("sets aside rows with no VIN or no price and counts them", () => {
    const s = buildStoredSample([...page(), listing(92, 0), listing(93, 40000, { vin: "" }), listing(94, 40000, { price: null })]);
    expect(s.market).toHaveLength(PRICES.length);
    expect(s.diagnostics).toEqual({
      version: COMP_ACQUISITION_VERSION, received: PRICES.length + 3, stored: PRICES.length,
      missing_vin_or_price: 3, duplicate_vins: 0,
    });
  });

  it("never stores the subject or the selling dealer's own listings", () => {
    const rows = [
      ...page(),
      listing(90, 40000, { vin: SUBJECT_VIN }),
      listing(91, 41000, { dealer: { id: 1, name: OWN_DEALER } }),
      listing(95, 41500, { dist: 0 }),
    ];
    const split = splitCohortRows(rows, SUBJECT_VIN, OWN_DEALER);
    const s = buildStoredSample(split.rows);
    expect(split.subjectCount).toBe(1);
    expect(split.ownRows).toHaveLength(2);
    expect(s.market.map((c) => c.vin)).not.toContain(SUBJECT_VIN);
    expect(s.market.map((c) => c.dealer)).not.toContain(OWN_DEALER);
    expect(s.market.every((c) => c.dist !== 0)).toBe(true);
    expect(s.market).toHaveLength(PRICES.length);
  });

  it("keeps certification three-state and fee evidence verbatim", () => {
    expect(toStoredComparable(listing(1, 1, { is_certified: undefined })).certified).toBeNull();
    expect(toStoredComparable(listing(1, 1, { is_certified: false })).certified).toBe(false);
    expect(toStoredComparable(listing(1, 1, { is_certified: true })).certified).toBe(true);
    expect(toStoredComparable(listing(1, 1, { fees: [{ name: "Doc", amount: 899 }], price_includes_fees: false })).fee_evidence)
      .toEqual({ fees: [{ name: "Doc", amount: 899 }], price_includes_fees: false });
    expect(toStoredComparable(listing(1, 1)).fee_evidence).toBeNull();
  });

  it("keeps the nine keys existing readers already use", () => {
    const c = toStoredComparable(listing(3, 40000));
    expect(c).toMatchObject({
      vin: "5N1AJ5FB1SF100003", ymm: "Used 2025 INFINITI QX50 SPORT", trim: "Sport", miles: 10750,
      price: 40000, dist: 26, dealer: "Dealer 3", dom: 13, image: "https://img.example/3.jpg",
    });
    expect(toStoredComparable({ vin: "abc", price: "41,250", seller_name: "Private", build: { year: 2024, make: "Kia", model: "Soul" } }))
      .toMatchObject({ vin: "ABC", ymm: "2024 Kia Soul", price: 41250, dealer: "Private", image: null, last_seen_at: null });
  });

  it("reads a last-seen time from either the date string or the epoch", () => {
    expect(toStoredComparable(listing(1, 1)).last_seen_at).toBe("2026-10-30T12:00:00.000Z");
    expect(toStoredComparable(listing(1, 1, { last_seen_at_date: undefined, last_seen_at: 1761825600 })).last_seen_at)
      .toBe("2025-10-30T12:00:00.000Z");
  });

  it("ships a shopper only the keys the public projection names", () => {
    const shipped = projectComparables(buildStoredSample(page()).market);
    expect(shipped).toHaveLength(PRICES.length);
    for (const row of shipped ?? []) {
      expect(Object.keys(row).sort()).toEqual(["dist", "dom", "image", "miles", "price", "trim", "ymm"]);
    }
  });
});

describe("the value engine reads what is stored", () => {
  it("receives certification, drivetrain, dealer identity and the listing's own observation time", () => {
    const c = legacyComparableToCandidate(buildStoredSample([listing(3, 40000, { is_certified: true })]).market[0]);
    expect(c.certified).toBe(true);
    expect(c.dealerId).toBe("9003");
    expect(c.dealerType).toBe("franchise");
    expect(c.listingId).toBe("L0003");
    expect(c.observedAt).toBe("2026-10-30T12:00:00.000Z");
    expect(c.drivetrain).toBe("AWD");
  });

  it("leaves rows written before v1 unknown, as before", () => {
    const row = { vin: "X", ymm: "2025 INFINITI QX50", trim: "Sport", miles: 1, price: 2, dist: 3, dealer: "D", dom: 4 };
    const c = legacyComparableToCandidate(row);
    expect(c.certified).toBeNull();
    expect(c.dealerId).toBeNull();
    expect(c.listingId).toBeNull();
    expect(c.drivetrain).toBeNull();
    expect(c.observedAt).toBeNull();
    expect(legacyComparableToCandidate(row, { observedAt: "2026-10-29T00:00:00.000Z" }).observedAt).toBe("2026-10-29T00:00:00.000Z");
  });

  it("selects the same comparables and the same median for any arrival order", () => {
    const base = value(page());
    expect(base.primary.length).toBeGreaterThan(0);
    for (let seed = 1; seed <= 25; seed++) {
      const v = value(shuffled(page(), seed));
      expect(v.primary).toEqual(base.primary);
      expect(v.explanation.stats.p50).toBe(base.explanation.stats.p50);
      expect(v.explanation.stats.effectiveSampleSize).toBe(base.explanation.stats.effectiveSampleSize);
    }
  });

  it("does not move the market median when the dealer changes its price", () => {
    const at = (p: number) => value(page(), p).explanation.stats.p50;
    expect(at(35000)).toBe(at(40000));
    expect(at(48000)).toBe(at(40000));
  });

  it("withholds a conclusion when the sample is too thin", () => {
    const thin = value(page().slice(0, 2));
    expect(value(page()).view.status).toBe("available");
    expect(thin.view.status).toBe("limited");
    expect(thin.view.confidence).toBe("low");
    expect(thin.view.verdict).toBe("Limited Market Evidence");
  });

  it("can only place a comparable in a primary tier when the row says whether it is certified", () => {
    const nineKeys = buildStoredSample(page()).market.map((c) => ({
      vin: c.vin, ymm: c.ymm, trim: c.trim, miles: c.miles, price: c.price, dist: c.dist, dealer: c.dealer, dom: c.dom, image: c.image,
    }));
    const { view, explanation } = buildMarketView({
      subject: engineSubject(40000), condition: "used",
      candidates: nineKeys.map((c) => legacyComparableToCandidate(c)),
      identity: { names: [OWN_DEALER] }, provider: null, nowMs: NOW,
    });
    expect(explanation.comparables.filter((c) => c.inclusionStatus === "primary")).toHaveLength(0);
    expect(view.status).toBe("limited");
    expect(value(page()).primary.length).toBeGreaterThanOrEqual(5);
  });
});

describe("vehicle-enrich stores this sample", () => {
  const src = readFileSync("supabase/functions/vehicle-enrich/index.ts", "utf8");
  const start = src.indexOf("async function fetchComps(");
  const body = src.slice(start, src.indexOf("\n}\n", start));

  it("builds the stored comparables from the external rows of the winning tier", () => {
    expect(start).toBeGreaterThan(0);
    expect(body).toContain("const stored = buildStoredSample(r.rows);");
    expect(body).toContain("const comparables = stored.market;");
    expect(body).toMatch(/comp_sample: [^\n]*\n?[^\n]*stored\.diagnostics/);
  });

  it("selects nothing by the subject's price", () => {
    expect(body).not.toMatch(/sort_by["']?\s*[:,]\s*["']price["']/);
    expect(body).not.toMatch(/listingPrice \* (0\.65|1\.35)/);
    expect(body).not.toMatch(/\.slice\(0, 16\)/);
    const params = body.slice(body.indexOf("const cohortParams ="), body.indexOf("const run = async"));
    expect(params.length).toBeGreaterThan(200);
    expect(params).not.toMatch(/price/i);
    const run = body.slice(body.indexOf("const run = async"), body.indexOf("// Tightest first"));
    expect(run.length).toBeGreaterThan(200);
    expect(run).not.toMatch(/price_range|listingPrice/);
  });
});
