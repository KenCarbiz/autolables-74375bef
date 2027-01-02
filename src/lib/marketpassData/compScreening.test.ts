import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CERTIFICATION_PEER_MIN, NOT_SEEN_MAX_DAYS, STALE_DOM_FLOOR_DAYS,
  dedupeByVin, lastSeenMs, matchCertification, readFlag, recordScreening, rowDom,
  screenCohortRows, staleDomCutoff, subjectCertifiedFromState, type ScreenRow,
} from "../../../supabase/functions/_shared/compScreening.ts";
import { describeCohort, properMedian, trimCohortOutliers } from "../../../supabase/functions/_shared/compCohort.ts";
import { internalCertificationFromRow, type StoredCertification } from "@/lib/market/certificationTruth";
import { projectMarketMeta } from "../../../supabase/functions/_shared/publicListingProjection.ts";
import { cohortExplanation, type CompCohort } from "@/lib/passportV2Data";

const NOW = Date.parse("2026-12-15T12:00:00.000Z");
const DAY = 86_400_000;
const secondsAgo = (days: number) => Math.round((NOW - days * DAY) / 1000);
const row = (vin: string, over: ScreenRow = {}): ScreenRow => ({ vin, price: 25000, dom: 30, last_seen_at: secondsAgo(1), seller_type: "dealer", ...over });
const vins = (rows: ScreenRow[]) => rows.map((r) => r.vin);

describe("one car, one vote", () => {
  it("keeps the most recently crawled copy of a VIN, in the first copy's position", () => {
    const rows = [
      row("X1", { price: 20000, last_seen_at: secondsAgo(3), source: "aggregator" }),
      row("Y1"),
      row("x1", { price: 19500, last_seen_at: secondsAgo(1), source: "dealer site" }),
    ];
    const d = dedupeByVin(rows);
    expect(d.duplicates).toBe(1);
    expect(d.rows).toHaveLength(2);
    expect(d.rows[0].source).toBe("dealer site");
    expect(d.rows[0].price).toBe(19500);
    expect(d.rows[1].vin).toBe("Y1");
  });

  it("keeps the first copy when neither is fresher, unless only the later one has a price", () => {
    const same = secondsAgo(2);
    expect(dedupeByVin([row("X1", { price: 21000, last_seen_at: same }), row("X1", { price: 22000, last_seen_at: same })]).rows[0].price).toBe(21000);
    expect(dedupeByVin([row("X1", { price: null, last_seen_at: same }), row("X1", { price: 22000, last_seen_at: same })]).rows[0].price).toBe(22000);
  });

  it("does not treat rows without a VIN as duplicates of each other", () => {
    const d = dedupeByVin([row(""), row(""), { price: 18000 }]);
    expect(d.duplicates).toBe(0);
    expect(d.rows).toHaveLength(3);
  });
});

describe("stale listings are not market evidence", () => {
  const market = (doms: (number | null)[]) => doms.map((dom, i) => row(`V${i}`, { dom }));

  it("drops a listing far beyond a fast market's pace, cheap or expensive alike", () => {
    // Odd count 7: median is the 4th value, 45. Cutoff max(90, 2 x 45) = 90.
    const rows = market([30, 35, 41, 45, 50, 150, 155]);
    rows[5].price = 12000;
    rows[6].price = 61000;
    const s = screenCohortRows(rows, NOW);
    expect(s.staleDomCutoffDays).toBe(90);
    expect(s.excluded.stale_listing).toBe(2);
    expect(vins(s.rows)).toEqual(["V0", "V1", "V2", "V3", "V4"]);
  });

  it("stretches the cutoff in a slow market instead of gutting it", () => {
    // Median of 7 is 95. Cutoff 2 x 95 = 190, so the 150-day car stays.
    const s = screenCohortRows(market([80, 85, 90, 95, 100, 120, 150]), NOW);
    expect(s.staleDomCutoffDays).toBe(190);
    expect(s.excluded.stale_listing).toBe(0);
    expect(s.rows).toHaveLength(7);
  });

  it("uses the mean of the two middle values for an even count", () => {
    // [20, 40, 70, 115]: (40 + 70) / 2 = 55, cutoff 110, so 115 is stale.
    // The upper middle (70) would have given 140 and kept it.
    expect(staleDomCutoff([20, 40, 70, 115])).toBe(110);
    const s = screenCohortRows(market([20, 40, 70, 115]), NOW);
    expect(vins(s.rows)).toEqual(["V0", "V1", "V2"]);
  });

  it("never goes below the floor, and is the floor when no pace is known", () => {
    expect(staleDomCutoff([10, 12, 15])).toBe(STALE_DOM_FLOOR_DAYS);
    expect(staleDomCutoff([])).toBe(STALE_DOM_FLOOR_DAYS);
  });

  it("keeps a listing whose days on market are unknown", () => {
    const s = screenCohortRows(market([30, null, 40]), NOW);
    expect(s.rows).toHaveLength(3);
  });

  it("reads dom_active when dom is absent", () => {
    expect(rowDom({ dom_active: 44 })).toBe(44);
    expect(rowDom({ dom: 12, dom_active: 44 })).toBe(12);
    expect(rowDom({ dom: 0 })).toBeNull();
    expect(rowDom({})).toBeNull();
  });

  it("measures the pace on rows that pass the other rules", () => {
    // Four listings no longer crawled, each 300 days old, would drag the
    // median of all eight DOMs to (120 + 300) / 2 = 210 and the cutoff to 420.
    // Measured on the four live rows it is (30 + 40) / 2 = 35, cutoff 90, so
    // the live 120-day listing is stale.
    const live = [row("L1", { dom: 20 }), row("L2", { dom: 30 }), row("L3", { dom: 40 }), row("L4", { dom: 120 })];
    const gone = [1, 2, 3, 4].map((i) => row(`G${i}`, { dom: 300, last_seen_at: secondsAgo(40) }));
    const s = screenCohortRows([...live, ...gone], NOW);
    expect(s.staleDomCutoffDays).toBe(90);
    expect(s.excluded).toMatchObject({ not_recently_seen: 4, stale_listing: 1 });
    expect(vins(s.rows)).toEqual(["L1", "L2", "L3"]);
  });
});

describe("listings the provider no longer sees", () => {
  it(`drops a listing not crawled for more than ${NOT_SEEN_MAX_DAYS} days`, () => {
    const s = screenCohortRows([row("A", { last_seen_at: secondsAgo(15) }), row("B", { last_seen_at: secondsAgo(13) })], NOW);
    expect(s.excluded.not_recently_seen).toBe(1);
    expect(vins(s.rows)).toEqual(["B"]);
  });

  it("reads epoch seconds, epoch milliseconds, numeric strings and ISO dates", () => {
    const at = NOW - 20 * DAY;
    expect(lastSeenMs({ last_seen_at: Math.round(at / 1000) })).toBe(Math.round(at / 1000) * 1000);
    expect(lastSeenMs({ last_seen_at: at })).toBe(at);
    expect(lastSeenMs({ last_seen_at: String(Math.round(at / 1000)) })).toBe(Math.round(at / 1000) * 1000);
    expect(lastSeenMs({ last_seen_at_date: new Date(at).toISOString() })).toBe(at);
    expect(lastSeenMs({ last_seen_at: new Date(at).toISOString() })).toBe(at);
  });

  it("keeps a listing with no readable crawl stamp", () => {
    expect(lastSeenMs({})).toBeNull();
    expect(lastSeenMs({ last_seen_at: 5 })).toBeNull();
    expect(lastSeenMs({ last_seen_at: "soon" })).toBeNull();
    expect(lastSeenMs({ last_seen_at: "5" })).toBeNull();
    const s = screenCohortRows([row("A", { last_seen_at: undefined }), row("B", { last_seen_at: 5 })], NOW);
    expect(s.rows).toHaveLength(2);
  });
});

describe("condition and seller", () => {
  it("drops a branded title however the feed spells false, and keeps unknown", () => {
    const rows = [
      row("A", { carfax_clean_title: false }), row("B", { carfax_clean_title: "false" }), row("C", { carfax_clean_title: 0 }),
      row("D", { carfax_clean_title: true }), row("E", { carfax_clean_title: null }), row("F"),
    ];
    const s = screenCohortRows(rows, NOW);
    expect(s.excluded.branded_title).toBe(3);
    expect(vins(s.rows)).toEqual(["D", "E", "F"]);
  });

  it("drops private-party and auction rows, and keeps a row with no seller type", () => {
    const rows = [row("A", { seller_type: "fsbo" }), row("B", { seller_type: "Auction" }), row("C", { seller_type: "Dealer" }), row("D", { seller_type: undefined })];
    const s = screenCohortRows(rows, NOW);
    expect(s.excluded.non_dealer_seller).toBe(2);
    expect(vins(s.rows)).toEqual(["C", "D"]);
  });

  it("reads a flag in three states", () => {
    for (const v of [true, 1, "1", "Y", "yes", "TRUE", "t"]) expect(readFlag(v), String(v)).toBe(true);
    for (const v of [false, 0, "0", "N", "no", "False", "f"]) expect(readFlag(v), String(v)).toBe(false);
    for (const v of [null, undefined, "", "maybe", Number.NaN, {}]) expect(readFlag(v), String(v)).toBeNull();
  });
});

describe("the screen as a whole", () => {
  const rows = [
    row("A", { price: 24000, dom: 20 }),
    row("B", { price: 25000, dom: 35 }),
    row("b", { price: 25500, dom: 35, last_seen_at: secondsAgo(4) }),
    row("C", { price: 26000, dom: 45 }),
    row("D", { price: 9000, dom: 210 }),
    row("E", { price: 41000, dom: 240, seller_type: "auction" }),
    row("F", { price: 18000, dom: 50, carfax_clean_title: false }),
    row("G", { price: 27000, dom: 60, last_seen_at: secondsAgo(30) }),
    row("H", { price: 26500, dom: 55 }),
  ];

  it("counts every removed row once, under the first rule that removed it", () => {
    const s = screenCohortRows(rows, NOW);
    // Eligible DOMs 20, 35, 45, 210, 55 -> sorted 20, 35, 45, 55, 210, median 45, cutoff 90.
    expect(s.excluded).toEqual({ duplicate_vin: 1, not_recently_seen: 1, branded_title: 1, non_dealer_seller: 1, stale_listing: 1 });
    expect(vins(s.rows)).toEqual(["A", "B", "C", "H"]);
    const removed = Object.values(s.excluded).reduce((a, b) => a + b, 0);
    expect(rows.length - removed).toBe(s.rows.length);
  });

  it("keeps the same rows whatever anything costs", () => {
    const repriced = rows.map((r, i) => ({ ...r, price: 5000 + i * 9000 }));
    expect(vins(screenCohortRows(repriced, NOW).rows)).toEqual(vins(screenCohortRows(rows, NOW).rows));
  });

  it("moves the median in neither direction on purpose: a stale lowball and a stale high sticker both leave", () => {
    const fast = [22000, 23000, 24000, 25000, 26000].map((price, i) => row(`F${i}`, { price, dom: 30 + i * 5 }));
    const lowball = row("LOW", { price: 15000, dom: 170 });
    const sticker = row("HIGH", { price: 34000, dom: 180 });
    const median = (rs: ScreenRow[]) => properMedian(trimCohortOutliers(rs).analysed.map((r) => r.price as number).sort((a, z) => a - z));
    // Unscreened, the lowball alone pulls an even six-row median to (23000 + 24000) / 2.
    expect(median([...fast, lowball])).toBe(23500);
    expect(median([...fast, sticker])).toBe(24500);
    expect(median(screenCohortRows([...fast, lowball], NOW).rows)).toBe(24000);
    expect(median(screenCohortRows([...fast, sticker], NOW).rows)).toBe(24000);
  });

  it("returns an empty set, not an error, when nothing survives", () => {
    const s = screenCohortRows([row("A", { seller_type: "fsbo" })], NOW);
    expect(s.rows).toEqual([]);
    expect(s.staleDomCutoffDays).toBe(STALE_DOM_FLOOR_DAYS);
    expect(screenCohortRows([], NOW).rows).toEqual([]);
  });
});

describe("certification is matched in both directions", () => {
  const like = (certified: unknown[], plain: number) => [
    ...certified.map((c, i) => row(`C${i}`, { is_certified: c })),
    ...Array.from({ length: plain }, (_, i) => row(`P${i}`)),
  ];

  it("judges a certified car against certified peers when enough exist", () => {
    const m = matchCertification(like([1, true, "Y"], 4), true);
    expect(m.basis).toBe("certified_peers");
    expect(m.removed).toBe(4);
    expect(vins(m.rows)).toEqual(["C0", "C1", "C2"]);
  });

  it("leaves the set whole and says so when certified peers are too few", () => {
    const rows = like([1, 1], 4);
    const m = matchCertification(rows, true);
    expect(CERTIFICATION_PEER_MIN).toBe(3);
    expect(m).toEqual({ rows, basis: "mixed", removed: 0 });
  });

  it("judges a non-certified car against non-certified peers when enough exist", () => {
    const m = matchCertification(like([1, 1], 3), false);
    expect(m.basis).toBe("non_certified_peers");
    expect(m.removed).toBe(2);
    expect(vins(m.rows)).toEqual(["P0", "P1", "P2"]);
  });

  it("does not strip certified rows from a used car's set when too few others remain", () => {
    const rows = like([1, 1, 1, 1, 1], 2);
    expect(matchCertification(rows, false)).toEqual({ rows, basis: "mixed", removed: 0 });
  });

  it("treats an explicit false and a missing flag alike: not certified", () => {
    const m = matchCertification([row("A", { is_certified: 0 }), row("B"), row("C", { is_certified: "false" })], false);
    expect(m).toMatchObject({ basis: "non_certified_peers", removed: 0 });
    expect(m.rows).toHaveLength(3);
  });

  it("does nothing for a new car or an empty set", () => {
    const rows = like([1], 2);
    expect(matchCertification(rows, null)).toEqual({ rows, basis: "not_applicable", removed: 0 });
    expect(matchCertification([], true)).toEqual({ rows: [], basis: "not_applicable", removed: 0 });
  });

  it("reads the subject from the listing's own certification record before its condition", () => {
    const subject = (row: { certification?: StoredCertification | null; condition?: unknown }) =>
      subjectCertifiedFromState(internalCertificationFromRow(row).state);
    // A dealer's badge outranks a feed-derived "used": the certified car the
    // feed calls used is still matched against certified peers.
    expect(subject({ certification: { certified: true, source: "dealer_vdp" }, condition: "used" })).toBe(true);
    expect(subject({ certification: { certified: false, source: "dealer_confirmed" }, condition: "cpo" })).toBe(false);
    expect(subject({ certification: null, condition: "cpo" })).toBe(true);
    expect(subject({ certification: null, condition: "used" })).toBe(false);
    expect(subject({ certification: null, condition: "" })).toBeNull();
    expect(subject({})).toBeNull();
    expect(subjectCertifiedFromState("unknown")).toBeNull();
    expect(subjectCertifiedFromState(undefined)).toBeNull();
  });
});

describe("the cohort record says what the screen removed", () => {
  it("adds the counts and the rules beside the existing exclusions", () => {
    const cohort = describeCohort({
      totalMatches: 140, returned: 50, analysed: 37, sortBasis: "distance", radius: 100,
      year: "2023", trim: "Sensory", milesBand: { percent: 25, range: "9000-15000" },
      subject: 1, own: 3, unpriced: 1, outliers: 1, outlierRule: "1.5x IQR of the cohort's own prices",
    });
    const screen = {
      rows: [], staleDomCutoffDays: 96,
      excluded: { duplicate_vin: 2, not_recently_seen: 1, branded_title: 1, non_dealer_seller: 0, stale_listing: 3 },
    };
    const out = recordScreening(cohort, screen);
    expect(out.excluded).toEqual({
      subject_vin: 1, dealer_own_listings: 3, unpriced: 1, trim_or_drivetrain_mismatch: 0, outliers: 1,
      duplicate_vin: 2, not_recently_seen: 1, branded_title: 1, non_dealer_seller: 0, stale_listing: 3,
    });
    expect(out.stale_dom_cutoff_days).toBe(96);
    expect(out.not_seen_max_days).toBe(NOT_SEEN_MAX_DAYS);
    expect(out.selection).toBe("price_independent_cohort");
    // The ledger reconciles: 50 returned, less 1 subject, 3 own, 7 screened,
    // 1 unpriced and 1 outlier, leaves the 37 analyzed.
    const e = out.excluded;
    expect(out.returned_count - e.subject_vin - e.dealer_own_listings - e.duplicate_vin - e.not_recently_seen
      - e.branded_title - e.non_dealer_seller - e.stale_listing - e.unpriced - e.outliers).toBe(out.analyzed_count);
  });
});

describe("the shopper's account of the comparison names the screen", () => {
  const stored = recordScreening(
    describeCohort({
      totalMatches: 140, returned: 50, analysed: 37, sortBasis: "distance", radius: 100,
      year: "2023", trim: "Sensory", milesBand: { percent: 25, range: "9000-15000" },
      subject: 1, own: 3, unpriced: 1, outliers: 1, outlierRule: "1.5x IQR of the cohort's own prices",
    }),
    { rows: [], staleDomCutoffDays: 96, excluded: { duplicate_vin: 1, not_recently_seen: 2, branded_title: 1, non_dealer_seller: 1, stale_listing: 3 } },
  );

  it("ships the counts and the rules to the public payload, and nothing unnamed", () => {
    const meta = projectMarketMeta({ cohort: { ...stored, excluded: { ...stored.excluded, leak: "PRIV" }, like_certification_basis: "PRIV" }, like_certification_basis: "PRIV" });
    const cohort = (meta as { cohort: Record<string, unknown> }).cohort;
    expect(cohort.excluded).toEqual(stored.excluded);
    expect(cohort.stale_dom_cutoff_days).toBe(96);
    expect(cohort.not_seen_max_days).toBe(NOT_SEEN_MAX_DAYS);
    expect(JSON.stringify(meta)).not.toContain("PRIV");
  });

  it("lists each screened group in plain words, with the rule's own numbers", () => {
    const shipped = (projectMarketMeta({ cohort: stored }) as { cohort: CompCohort }).cohort;
    expect(cohortExplanation(shipped)[2]).toBe(
      "Excluded: this vehicle, 3 of this dealer's own listings, 1 repeat listing of a vehicle already counted, "
      + "2 not seen for sale in the last 14 days, 1 with a branded title, 1 not offered by a dealer, "
      + "3 listed for more than 96 days, 1 without a price, 1 statistical outliers",
    );
  });

  it("assumes no number the record does not carry", () => {
    const { stale_dom_cutoff_days: _c, not_seen_max_days: _n, ...bare } = stored;
    const line = cohortExplanation(bare as CompCohort)[2];
    expect(line).toContain("2 no longer seen for sale");
    expect(line).toContain("3 listed far longer than the rest");
    expect(line).not.toMatch(/\b(14|90|96) days/);
  });

  it("says nothing new for a record written before the screen existed", () => {
    const before = describeCohort({
      totalMatches: 20, returned: 20, analysed: 18, sortBasis: "distance", radius: 100, year: "2023", trim: null,
      milesBand: null, subject: 1, own: 0, unpriced: 0, outliers: 1, outlierRule: "x",
    });
    expect(cohortExplanation(before as CompCohort)[2]).toBe("Excluded: this vehicle, 1 statistical outliers");
  });
});

describe("both comparable writers run the screen", () => {
  const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
  const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  for (const fn of ["vehicle-enrich", "marketcheck-comps"]) {
    it(`${fn}: screens the market rows before outliers are trimmed and records it`, () => {
      const src = code(`supabase/functions/${fn}/index.ts`);
      expect(src).toContain('from "../_shared/compScreening.ts"');
      const screenAt = src.indexOf("screenCohortRows(");
      const trimAt = src.indexOf("trimCohortOutliers(");
      expect(screenAt).toBeGreaterThan(-1);
      expect(screenAt).toBeLessThan(trimAt);
      expect(src).toMatch(/recordScreening\(cohort, screen\)/);
    });

    it(`${fn}: hands the screen no price`, () => {
      const call = code(`supabase/functions/${fn}/index.ts`).match(/screenCohortRows\(([^)]*)\)/);
      expect(call).not.toBeNull();
      expect(call![1]).not.toMatch(/price/i);
    });
  }

  it("vehicle-enrich matches certification on the like-for-like set only", () => {
    const src = code("supabase/functions/vehicle-enrich/index.ts");
    expect(src).toMatch(/matchCertification\(analysed\.filter\(isLike\), likeRules\.subjectCertified\)/);
    expect(src).toMatch(/subjectCertified: subjectCertifiedFromState\(internalCertificationFromRow\(\{\s*certification: \(row\.certification \?\? null\) as StoredCertification \| null, condition: row\.condition,\s*\}\)\.state\)/);
    // The search geometry is unchanged: no certification parameter is sent.
    expect(src).not.toMatch(/set\("is_certified"/);
  });

  it("the screening module reads no subject price", () => {
    const src = code("supabase/functions/_shared/compScreening.ts");
    expect(src).not.toMatch(/listingPrice|ourPrice|subjectPrice|askingPrice/);
  });
});
