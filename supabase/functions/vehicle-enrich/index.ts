import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { parseYmm, canQueryMakeModel } from "../_shared/ymm.ts";
import { properMedian, trimCohortOutliers, splitCohortRows, describeCohort } from "../_shared/compCohort.ts";
import { matchCertification, recordScreening, screenCohortRows, subjectCertifiedFromState } from "../_shared/compScreening.ts";
import {
  HttpGet,
  HttpOutcome,
  IdentitySource,
  ModelRecallAnswer,
  NhtsaModelCatalogue,
  ResolvedIdentity,
  VinRecallAnswer,
  classifyMarketcheckVinRecall,
  isVinAnswered,
  mayOverwriteVinWithUnanswered,
  modelRecallColumns,
  resolveNhtsaIdentity,
  resolveNhtsaModelRecall,
  vinRecallColumns,
} from "../_shared/recallState.ts";
import {
  internalCertificationFromRow, mergeResolvedCertification, resolveCertification,
  type StoredCertification,
} from "../_shared/factorySticker/lib/market/certificationTruth.ts";
import {
  compareMaterialInputs, decideShadowRequest,
} from "../_shared/factorySticker/lib/market/shadowPipeline.ts";
import { MARKET_ENGINE_VERSION } from "../_shared/factorySticker/lib/market/types.ts";
import {
  constantTimeEquals, WRITER_AUTH_ENV_NAME, WRITER_AUTH_HEADER,
} from "../_shared/functionAuth.ts";
import { buildStoredSample } from "./compAcquisition.ts";
import { runCompLadder } from "./compLadder.ts";
import { SOLD_MIN_SAMPLE, summarizeSoldPage } from "./soldSample.ts";

// ──────────────────────────────────────────────────────────────
// vehicle-enrich — pull EVERYTHING for one VIN at ingest and persist it.
//
// Called per vehicle as it lands in inventory (from marketcheck-sync) and
// from Admin "re-enrich". For a (tenant_id, vin) it gathers, in parallel:
//   (the price prediction moved to market-valuation-write; see the
//    SINGLE-WRITER BOUNDARY note below)
//   • MarketCheck search/car/active  → comparables + price stats + market_meta
//                                       (percentile, radius, similar_count, avg_dom)
//   • MarketCheck recalls (VIN)      → recall status + campaigns
//   • Black Book (blackbook-values)  → trade/retail/wholesale by condition
// then writes market_meta, comparables,
// recall_status/open_recall_count/recall_payload,
// blackbook, enriched_at, and appends a vehicle_value_history snapshot.
//
// Everything is best-effort and isolated — a failing provider leaves the rest
// intact and the column simply stays null (the Passport shows an honest
// pending state). Never throws back into the caller's ingest loop.
//
// Auth: service-role bearer OR the shared MARKETCHECK_CRON_SECRET header.
// Body: { tenant_id, vin, zip?, force? }  (zip refines comp/value geography)
// ──────────────────────────────────────────────────────────────

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

import { admitProviderCall, recordProviderCall } from "../_shared/providerBudget.ts";
import {
  planVisit, summarizePlan, type MaterialEvent, type PolicyTrigger, type PolicyVehicleType,
} from "../_shared/factorySticker/lib/market/providerPolicy.ts";

const MC_KEY = Deno.env.get("MARKETCHECK_API_KEY_1") || Deno.env.get("MARKETCHECK_API_KEY") || "";
const MC_BASE = "https://api.marketcheck.com/v2";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const CRON_SECRET = Deno.env.get("MARKETCHECK_CRON_SECRET") || "";
// Server-only. Read from the environment, never from a request, never logged,
// and deliberately absent from the CORS allow-list so no browser can send it.
const WRITER_AUTH_KEY = Deno.env.get(WRITER_AUTH_ENV_NAME) || "";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
// deno-lint-ignore no-explicit-any
const num = (v: any): number | null => { if (v == null) return null; const n = Number(String(v).replace(/[^0-9.\-]/g, "")); return Number.isFinite(n) ? n : null; };

// Market Days Supply (/mds/car) — active inventory ÷ 45-day sales rate for the
// car's ymm in the local market. It DOES serve on the Basic tier, so it's on by
// default; set ENRICH_INCLUDE_MDS=false to skip it on a plan that doesn't.
const INCLUDE_MDS = (Deno.env.get("ENRICH_INCLUDE_MDS") || "true").toLowerCase() === "true";

// 429-aware GET with exponential backoff. MarketCheck throttles per second; a
// throttled call that we treat as "no data" silently nulls a signal (comps,
// days-supply) and marks the car incomplete. Retry a couple of times with
// growing delay so a transient rate-limit doesn't cost us the data. Returns
// null only on transport error or a persistent throttle.
// Which request this isolate is serving, for the budget ledger. One VIN per
// request, and the sweep runs them one at a time, so the label is right in
// practice; the admission decision itself is made in the database.
// deno-lint-ignore no-explicit-any
let budgetCtx: { admin: any; tenantId: string | null; vin: string | null } | null = null;

async function mcFetch(url: string, timeoutMs: number): Promise<Response | null> {
  const backoff = [1200, 2500];
  for (let attempt = 0; attempt <= backoff.length; attempt++) {
    // Every attempt is a provider call: admitted against the month's budget
    // and recorded with the answer. A denied call is a null, which every
    // caller already treats as "no answer, keep what is stored".
    // No budget context means no gate, which means no call (fail closed).
    const gate = await admitProviderCall(budgetCtx?.admin, { url, caller: "vehicle-enrich", tenantId: budgetCtx?.tenantId ?? null, vin: budgetCtx?.vin ?? null });
    if (!gate.admitted) return null;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (gate && budgetCtx) await recordProviderCall(budgetCtx.admin, gate.eventId, res.status, res.status === 429 ? await res.clone().text().catch(() => "") : null);
      if (res.status === 429 && attempt < backoff.length) { await new Promise((r) => setTimeout(r, backoff[attempt])); continue; }
      return res;
    } catch {
      if (gate && budgetCtx) await recordProviderCall(budgetCtx.admin, gate.eventId, null);
      // A timeout or transient network error: retry with backoff instead of
      // giving up. This is what left Days Supply (the slowest call) randomly
      // grey on a few cars during a big bulk run — the call timed out once and
      // we bailed. Only return null after the retries are exhausted.
      if (attempt < backoff.length) { await new Promise((r) => setTimeout(r, backoff[attempt])); continue; }
      return null;
    }
  }
  return null;
}

// The price-prediction call used to live here. It has been removed, not merely
// unhooked: it was a SECOND paid provider request per vehicle per night, sent
// to the legacy endpoint, and it could only describe the car as new or used
// because that endpoint had no certification parameter — which is exactly how
// a certified QX50 was priced as an ordinary one. The valuation writer makes
// that request once, correctly, under a budget reservation.

// ── MarketCheck: comparable active listings + price stats + market context ──
// Comparables are SIMILAR cars (same year/make/model in the tenant's market),
// NOT the subject VIN — searching active listings by `vin` returns only that
// one car, which is why this used to come back empty. Search by ymm, then drop
// the subject VIN from the results.
// Like-for-like rules for the VALUE verdict, resolved from the dealer's comp
// settings (same keys the Comparable Vehicles panel honors). bandPercent null
// means the dealer disabled the mileage band.
interface LikeRules { bandPercent: number | null; sameTrim: boolean; sameDrivetrain: boolean; subjectCertified: boolean | null }

async function fetchComps(ymm: string | null, condition: string, zip: string | null, listingPrice: number | null, subjectVin: string, subjectTrim: string | null, dealerName: string | null, subjectMileage: number | null, subjectDrivetrain: string | null, likeRules: LikeRules) {
  try {
    if (!ymm) return null;
    const { year } = parseYmm(ymm);
    const trim = String(subjectTrim || "").trim();
    const { make, model } = parseYmm(ymm);
    const carType = condition === "new" ? "new" : "used";

    // One MarketCheck active-search pass. Returns null only on transport error.
    // NOTE: we do NOT request the `stats` facet — on the Basic plan a search of a
    // large local market (e.g. an INFINITI dealer's own QX60/QX80, 140+ in 100mi)
    // returns the count but ZERO listing records when stats are requested. We
    // compute the price/DOM stats ourselves from the returned listings instead.
    // Cohort selection is independent of OUR asking price: the search is
    // defined by year / make / model / trim / radius / mileage band only, and
    // the 50 rows kept are the NEAREST (sort_by dist), never the cheapest.
    // "dist" as a sort key is not documented in this repo; when the provider
    // rejects it the call is repeated once with the provider default order
    // (still price-independent) and sort_basis records which one answered.
    const subjMilesNum = num(subjectMileage);
    const milesBandParam = carType === "used" && likeRules.bandPercent != null && subjMilesNum != null && subjMilesNum > 0
      ? `${Math.max(0, Math.floor(subjMilesNum * (1 - likeRules.bandPercent / 100)))}-${Math.ceil(subjMilesNum * (1 + likeRules.bandPercent / 100))}`
      : null;
    const cohortParams = (opts: { useYear: boolean; useTrim: boolean; useMiles: boolean }) => {
      const p = new URLSearchParams({ api_key: MC_KEY, car_type: carType, start: "0" });
      if (opts.useYear && year) p.set("year", year);
      if (make) p.set("make", make);
      if (model) p.set("model", model);
      if (opts.useTrim && trim) p.set("trim", trim);
      if (zip) { p.set("zip", zip); p.set("radius", "100"); }
      if (opts.useMiles && milesBandParam) p.set("miles_range", milesBandParam);
      return p;
    };
    const run = async (opts: { useYear: boolean; useMiles: boolean; useTrim: boolean }) => {
      const p = cohortParams(opts);
      p.set("rows", "50");
      let sortBasis = "distance";
      if (zip) { p.set("sort_by", "dist"); p.set("sort_order", "asc"); } else sortBasis = "provider_default";
      if (opts.useYear && year) p.set("year", year);
      let res = await mcFetch(`${MC_BASE}/search/car/active?${p.toString()}`, 12000);
      if (res && !res.ok && res.status >= 400 && res.status < 500 && p.has("sort_by")) {
        p.delete("sort_by"); p.delete("sort_order");
        sortBasis = "provider_default";
        res = await mcFetch(`${MC_BASE}/search/car/active?${p.toString()}`, 12000);
      }
      if (!res) return null;
      if (!res.ok) return { rows: [] as any[], groupRows: [] as any[], rawCount: 0, numFound: null as number | null, http: res.status, excludedSubject: 0, sortBasis };
      // deno-lint-ignore no-explicit-any
      const b: any = await res.json().catch(() => ({}));
      // deno-lint-ignore no-explicit-any
      const all: any[] = Array.isArray(b?.listings) ? b.listings : [];
      // Two different sets out of one search, because they answer two
      // different questions and used to be conflated.
      //
      // MARKET rows are evidence: the price bar, the market value, "N
      // comparables". They exclude this dealer's own rooftop, because a
      // dealer's own cars are not independent evidence of the market.
      //
      // GROUP rows are the OFFER: the cars we actually invite the shopper to
      // look at. Those must be the dealer's own, never a competitor's -- we
      // partner with dealers, we do not route their customers off the lot.
      // They were being thrown away here, which is why the only cars left to
      // show were competitors'.
      const split = splitCohortRows(all, subjectVin, dealerName);
      const rows = split.rows;
      const groupRows = split.ownRows;
      const excludedSubject = split.subjectCount;
      return { rows, groupRows, rawCount: all.length, numFound: num(b?.num_found), http: res.status, excludedSubject, sortBasis };
    };

    // Tightest first - trim + year + mileage band - then relax the cohort
    // (drop trim, then mileage) while the tighter pass holds too few usable
    // external listings to value against; the all-years tier is asked only
    // when every same-year tier came back empty. See ./compLadder.ts.
    // No tier uses our price. The winning tier is persisted with
    // the cohort description so the client explains what was compared instead
    // of presenting a relaxed set as exact. Tier names are the stored vocabulary
    // (CHECK-constrained downstream); "trim_year_band" now means trim + year +
    // mileage band, and "band" is no longer produced.
    const tiers: { tier: string; opts: { useYear: boolean; useTrim: boolean; useMiles: boolean }; onlyWhenEmpty?: boolean }[] = [
      ...(trim ? [{ tier: "trim_year_band", opts: { useYear: true, useTrim: true, useMiles: true } }] : []),
      { tier: "year_band", opts: { useYear: true, useTrim: false, useMiles: true } },
      { tier: "year", opts: { useYear: true, useTrim: false, useMiles: false } },
      { tier: "model", opts: { useYear: false, useTrim: false, useMiles: false }, onlyWhenEmpty: true },
    ];
    // A tier is judged on the listings that survive screening, read at one
    // clock time, so a tier of stale or duplicate listings cannot stop the walk.
    const screenedAt = Date.now();
    const ladder = await runCompLadder(
      tiers.filter((t) => !(t.tier === "year_band" && !milesBandParam)),
      (t) => run(t.opts),
      (attempt) => buildStoredSample(screenCohortRows(attempt.rows, screenedAt).rows).market.length,
    );
    const tier = ladder.chosen?.tier.tier ?? tiers[0].tier;
    const tierOpts = ladder.chosen?.tier.opts ?? tiers[0].opts;
    const r = ladder.chosen?.result ?? null;
    if (!r) return null;
    // Evidence screening, once, before any statistic reads the rows: duplicate
    // VINs, listings no longer crawled, stale listings, branded titles and
    // non-dealer sellers leave here, by rules that never look at a price.
    const screen = screenCohortRows(r.rows, screenedAt);
    r.rows = screen.rows;
    const debug = { num_found: r.numFound, listings_returned: r.rawCount, http: r.http, radius: zip ? 100 : null };

    // Outlier trimming uses the cohort's OWN quartiles (1.5 x IQR), never our
    // price, and only once the cohort is big enough for quartiles to mean
    // anything.
    // deno-lint-ignore no-explicit-any
    const rowPrice = (l: any) => num(l.price);
    // deno-lint-ignore no-explicit-any
    const trimmed = trimCohortOutliers(r.rows as any[]);
    const analysed = trimmed.analysed;

    // The OFFER: cars from this dealer's own stock we are willing to put in
    // front of the shopper.
    //
    // "Never detract from the car they came in on" is not "never cheaper" --
    // a cheaper car in a different segment is often the right offer. The
    // failure is CANNIBALISATION: an alternative that beats this one on every
    // axis the shopper is weighing at once. So a car is dropped only when it
    // is cheaper AND the same-or-better trim AND the same-or-fewer miles.
    const sameTrim = (t: unknown) =>
      String(t || "").trim().toLowerCase() === String(subjectTrim || "").trim().toLowerCase();
    // deno-lint-ignore no-explicit-any
    const cannibalises = (l: any): boolean => {
      const p = rowPrice(l);
      if (p == null || listingPrice == null || p >= listingPrice) return false;
      const m = num(l.miles);
      const subjectMiles = num(subjectMileage);
      const fewerOrEqualMiles = m != null && subjectMiles != null ? m <= subjectMiles : true;
      return sameTrim(l.build?.trim) && fewerOrEqualMiles;
    };
    const groupSimilar = (r.groupRows || [])
      // deno-lint-ignore no-explicit-any
      .filter((l: any) => rowPrice(l) != null && !cannibalises(l))
      // deno-lint-ignore no-explicit-any
      .sort((a: any, b2: any) => (num(a.dist) ?? 0) - (num(b2.dist) ?? 0))
      .slice(0, 8)
      // deno-lint-ignore no-explicit-any
      .map((l: any) => ({
        vin: l.vin ?? null,
        ymm: l.heading ?? ([l.build?.year, l.build?.make, l.build?.model].filter(Boolean).join(" ") || null),
        trim: l.build?.trim ?? null,
        miles: num(l.miles),
        price: num(l.price),
        dist: num(l.dist),
        dealer: l.dealer?.name ?? l.seller_name ?? null,
        dom: num(l.dom),
        image: l.media?.photo_links?.[0] ?? null,
      }));

    // The stored sample: every external listing on the page that has a VIN
    // and a price, one row per VIN, in (distance, VIN) order. No slice and no
    // price rule; see ./compAcquisition.ts.
    const stored = buildStoredSample(r.rows);
    const comparables = stored.market;

    // Stats computed from ALL returned external rows so any "market average"
    // a surface derives stays honest.
    // deno-lint-ignore no-explicit-any
    const allPrices = r.rows.map((l: any) => num(l.price)).filter((n): n is number => n != null && n > 0).sort((a, z) => a - z);
    const prices = allPrices;
    const doms = (r.rows.map((l) => num(l.dom)).filter((n): n is number => n != null && n > 0));
    const median = prices.length ? prices[Math.floor(prices.length / 2)] : null;
    const mean = prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : null;
    const avgDom = doms.length ? Math.round(doms.reduce((a, b) => a + b, 0) / doms.length) : null;
    const stats = { min: prices[0] ?? null, mean, median, max: prices[prices.length - 1] ?? null };
    const milesAll = r.rows.map((l) => num(l.miles)).filter((n): n is number => n != null && n > 0);
    const milesMean = milesAll.length ? Math.round(milesAll.reduce((a, b) => a + b, 0) / milesAll.length) : null;
    const domsSorted = [...doms].sort((a, z) => a - z);
    const domMedian = domsSorted.length ? domsSorted[Math.floor(domsSorted.length / 2)] : null;

    // ── Like-for-like subset for the VALUE verdict ────────────────────
    // The over/under-market verdict must judge this car against ITS peers:
    // same trim and drivetrain when both sides carry one, mileage inside the
    // dealer's comp band — the same standard the Comparable Vehicles panel
    // already enforces (src/lib/compStrategy.ts). Without this, a 12k-mile
    // top-trim car gets called over-market against 60k-mile base-trim cars.
    // The model-wide stats above stay stored as context; the verdict never
    // reads them.
    const normalize = (s: unknown) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    const normDt = (s: unknown) => {
      const v = normalize(s);
      if (/^(4wd|4x4|fourwheeldrive)$/.test(v)) return "4wd";
      if (/^(awd|allwheeldrive)$/.test(v)) return "awd";
      if (/^(fwd|frontwheeldrive)$/.test(v)) return "fwd";
      if (/^(rwd|rearwheeldrive)$/.test(v)) return "rwd";
      return v;
    };
    const subjMiles = subjMilesNum;
    const inBand = (m: number | null) =>
      likeRules.bandPercent == null || m == null || subjMiles == null || subjMiles <= 0 ||
      Math.abs(m - subjMiles) <= subjMiles * (likeRules.bandPercent / 100);
    // deno-lint-ignore no-explicit-any
    const isLike = (l: any): boolean => {
      const lt = l.build?.trim;
      if (likeRules.sameTrim && trim && lt && normalize(lt) !== normalize(trim)) return false;
      const ld = l.build?.drivetrain;
      if (likeRules.sameDrivetrain && subjectDrivetrain && ld && normDt(ld) !== normDt(subjectDrivetrain)) return false;
      return inBand(num(l.miles));
    };
    const likeCertification = matchCertification(analysed.filter(isLike), likeRules.subjectCertified);
    const likeRows = likeCertification.rows;
    const likePrices = likeRows.map((l) => num(l.price)).filter((n): n is number => n != null && n > 0).sort((a, z) => a - z);
    const likeMedian = properMedian(likePrices);
    const likeCount = likePrices.length;
    // Price-cut signal across the full returned sample: MarketCheck rows carry
    // ref_price (prior price) and price_change_percent when a listing has
    // moved. Cuts among competitors are urgency evidence for OUR car.
    let cutTotal = 0, cutCount = 0;
    for (const l of analysed) {
      const pct = num(l.price_change_percent);
      const ref = num(l.ref_price);
      const cur = rowPrice(l);
      if (pct == null && ref == null) continue;
      cutTotal++;
      if ((pct != null && pct < 0) || (pct == null && ref != null && cur != null && cur < ref)) cutCount++;
    }
    const count = r.numFound ?? analysed.length;

    // Rank (dealer-only): how many listings in the SAME cohort geometry that
    // won the ladder are priced under ours. This is a rank query, not a
    // selection: the cohort itself never depends on our price. Numerator and
    // denominator share one geometry, so no second count call is needed.
    let cheaperCount: number | null = null;
    const rankTotal: number | null = count;
    if (listingPrice != null && listingPrice > 0 && count > 0) {
      const cp = cohortParams(tierOpts);
      cp.set("rows", "1");
      cp.set("price_range", `1-${Math.max(Math.round(listingPrice) - 1, 1)}`);
      const res = await mcFetch(`${MC_BASE}/search/car/active?${cp.toString()}`, 10000);
      if (res && res.ok) {
        // deno-lint-ignore no-explicit-any
        const cb: any = await res.json().catch(() => ({}));
        cheaperCount = num(cb?.num_found);
      }
    }
    const analysedCheaper = listingPrice != null && analysed.length
      ? analysed.filter((l) => (rowPrice(l) as number) < listingPrice).length : null;
    const cheaper = cheaperCount ?? analysedCheaper;
    const percentile = listingPrice != null && cheaperCount != null && rankTotal != null && rankTotal > 0
      ? Math.min(100, Math.round((cheaperCount / rankTotal) * 100)) : null;

    // Trim scarcity: how many of THIS trim exist in the same geometry. When
    // the winning tier already trim-matched, similar_count IS the trim count;
    // otherwise one rows=1 count call answers it.
    // When the winner keeps the year and the same mileage rule, the trim tier
    // already asked exactly that geometry on the way down, so its match count
    // is the answer and no further call is made.
    const trimTierMatches = tierOpts.useYear && (tierOpts.useMiles || !milesBandParam)
      ? ladder.attempts.find((a) => a.tier.tier === "trim_year_band")?.result.numFound ?? null
      : null;
    let trimCount: number | null = null;
    try {
      if (tier === "trim_year_band") {
        trimCount = count;
      } else if (trimTierMatches != null) {
        trimCount = trimTierMatches;
      } else if (trim) {
        const tp = cohortParams({ useYear: tierOpts.useYear, useTrim: true, useMiles: tierOpts.useMiles });
        tp.set("rows", "1");
        const tres = await mcFetch(`${MC_BASE}/search/car/active?${tp.toString()}`, 10000);
        if (tres && tres.ok) {
          // deno-lint-ignore no-explicit-any
          const tb: any = await tres.json().catch(() => ({}));
          trimCount = num(tb?.num_found);
        }
      }
    } catch { /* trim scarcity optional */ }

    const cohort = describeCohort({
      totalMatches: r.numFound, returned: r.rawCount, analysed: analysed.length, sortBasis: r.sortBasis,
      radius: zip ? 100 : null, year: tierOpts.useYear && year ? year : null,
      trim: tierOpts.useTrim && trim ? trim : null,
      milesBand: tierOpts.useMiles && milesBandParam ? { percent: likeRules.bandPercent, range: milesBandParam } : null,
      subject: r.excludedSubject, own: r.groupRows?.length ?? 0, unpriced: trimmed.unpriced, outliers: trimmed.outliers,
      outlierRule: trimmed.rule,
    });

    const meta = {
      similar_count: count,
      search_radius: zip ? 100 : null,
      price_percentile: percentile,
      cheaper_count: cheaper,
      rank_basis: cheaperCount != null ? "market" : "sample",
      rank_miles_banded: tierOpts.useMiles && milesBandParam != null,
      cohort: recordScreening(cohort, screen),
      relaxation_tier: tier,
      trim_matched: tier === "trim_year_band",
      like_count: likeCount,
      like_median: likeMedian,
      like_certification_basis: likeCertification.basis,
      miles_band_percent: likeRules.bandPercent,
      avg_dom: avgDom,
      market_days_supply: null as number | null,  // filled by fetchMds when the plan supports it
      inventory_count: count,
      price_stats: { mean, median },
      miles_mean: milesMean,
      dom_median: domMedian,
      comp_sample: {
        ...stored.diagnostics,
        ladder: ladder.attempts.map((a) => ({ tier: a.tier.tier, usable: a.usable })),
        stopped_by: ladder.stoppedBy,
      },
      ...(cutTotal > 0 ? { comp_price_cut_count: cutCount, comp_price_cut_total: cutTotal } : {}),
      ...(trimCount != null ? { trim_count: trimCount } : {}),
      checked_at: new Date().toISOString(),
    };
    // likeMedian/likeCount let the caller backfill market_value when
    // MarketCheck's price prediction has no value for an older/rare car —
    // only ever from the like-for-like subset, never the model-wide median.
    return { comparables, groupSimilar, meta, stats, debug, median: median ?? mean, likeMedian, likeCount };
  } catch { return null; }
}

// ── MarketCheck: VIN listing history ───────────────────────────
// GET /v2/history/car/{vin} → every past listing of this VIN (price, miles,
// seller_type, inventory_type, dealer, source, vdp_url, first/last seen). We
// derive an honest ownership/listing timeline, a real price+miles history, and
// an estimated in-service date (first time the VIN was ever seen new). All
// best-effort — absent data stays null and the Passport shows a pending state.
async function fetchHistory(vin: string) {
  try {
    const res = await mcFetch(`${MC_BASE}/history/car/${encodeURIComponent(vin)}?api_key=${encodeURIComponent(MC_KEY)}`, 12000);
    if (!res || !res.ok) return null;
    // deno-lint-ignore no-explicit-any
    const b: any = await res.json().catch(() => ({}));
    // deno-lint-ignore no-explicit-any
    const raw: any[] = Array.isArray(b?.listings) ? b.listings : Array.isArray(b) ? b : [];
    if (!raw.length) return { available: false, entries: [], owners: null, inServiceDate: null, firstNewListingSeen: null, firstSeen: null, checked_at: new Date().toISOString(), source: "marketcheck" };
    // deno-lint-ignore no-explicit-any
    const ts = (l: any) => Number(l.last_seen_at ?? l.first_seen_at ?? l.seen_at ?? 0) || (l.last_seen_at_date ? Date.parse(l.last_seen_at_date) / 1000 : 0);
    const entries = raw.map((l) => ({
      price: num(l.price),
      miles: num(l.miles),
      seller_type: l.seller_type ?? null,
      inventory_type: l.inventory_type ?? null,
      dealer: l.dealer?.name ?? l.seller_name ?? null,
      source: l.source ?? null,
      vdp_url: l.vdp_url ?? null,
      first_seen: l.first_seen_at_date ?? (l.first_seen_at ? new Date(Number(l.first_seen_at) * 1000).toISOString() : null),
      last_seen: l.last_seen_at_date ?? (l.last_seen_at ? new Date(Number(l.last_seen_at) * 1000).toISOString() : null),
      _ts: ts(l),
    })).sort((a, z) => a._ts - z._ts);
    // Do NOT derive an owner count from listing history. Distinct dealer/seller
    // spells count how many DEALERS relisted the VIN, not personal ownership
    // changes — a wholesale/auction chain inflates this to 12-50 "owners". A
    // true owner count only comes from a title history (CARFAX/AutoCheck), which
    // this feed is not. Leave it null so the Passport reads honestly.
    const firstSeen = entries.find((e) => e.first_seen)?.first_seen ?? null;
    // When a VIN was first advertised is not when it entered service: the
    // warranty clock starts at first retail delivery, which listing data does
    // not record. The first new-car listing is kept as advertising chronology
    // under its own name and never offered as an in-service date.
    const firstNew = entries.find((e) => String(e.inventory_type || "").toLowerCase() === "new");
    return {
      available: true,
      entries: entries.map(({ _ts, ...e }) => e),
      owners: null,
      inServiceDate: null,
      firstNewListingSeen: firstNew?.first_seen ?? null,
      firstSeen,
      checked_at: new Date().toISOString(),
      source: "marketcheck",
    };
  } catch { return null; }
}

// ── MarketCheck: Market Days Supply for this ymm in the tenant's market ──
// GET /v2/mds/car scoped by ymm + zip + radius → how fast comparable cars sell
// regionally (lower MDS = hotter demand). Shares Inventory-Search params.
async function fetchMds(ymm: string | null, condition: string, zip: string | null) {
  try {
    if (!ymm) return null;
    const { year, make, model } = parseYmm(ymm);
    // A blank make or model is rejected by the provider and billed anyway, so
    // the call is refused here rather than sent and paid for.
    if (!canQueryMakeModel({ year, make, model })) return null;
    const carType = condition === "new" ? "new" : "used";
    const run = async (opts: { useYear: boolean; useZip: boolean }) => {
      const p = new URLSearchParams({ api_key: MC_KEY, car_type: carType });
      if (opts.useYear && year) p.set("year", year);
      if (make) p.set("make", make);
      if (model) p.set("model", model);
      if (opts.useZip && zip) { p.set("zip", zip); p.set("radius", "100"); }
      const res = await mcFetch(`${MC_BASE}/mds/car?${p.toString()}`, 15000);
      if (!res || !res.ok) return null;
      // deno-lint-ignore no-explicit-any
      const b: any = await res.json().catch(() => ({}));
      const mds = num(b.mds ?? b.market_days_supply ?? b.days_supply);
      const count = num(b.count ?? b.inventory_count ?? b.total);
      return mds != null ? { mds, count } : null;
    };
    // Days supply needs a recent SALES rate, which a thin/slow local same-year
    // market may not have (a CPO model sitting 160 days, or a direct-sale brand
    // like Tesla). Broaden the basis: same-year-local → all-years-local →
    // national, so a computable figure lands wherever one exists.
    const r = (await run({ useYear: true, useZip: true }))
      ?? (await run({ useYear: false, useZip: true }))
      ?? (await run({ useYear: false, useZip: false }));
    if (!r) return null;
    return { mds: r.mds, count: r.count, checked_at: new Date().toISOString() };
  } catch { return null; }
}

// ── MarketCheck: recently-SOLD stats for this model in the dealer's state ──
// /sales/car ignores model/year/trim — it aggregates at make+state level only —
// so real model-scoped sold data comes from /search/car/recents, which honors
// year+make+model+state and returns recently-delisted (sold) listings. Ladder:
// model+year+state → model+state → make-level /sales/car (diagnostics only;
// the client never displays make scope). Only the count and medians are kept —
// market_meta ships to anonymous shoppers, so no listing rows, dealer names,
// VINs, URLs, or min/max/mean ever leave this function.
// MarketCheck rejects anything longer than two characters for `state`, and the
// dealer snapshot frequently carries the full name ("CONNECTICUT"), which is
// why every sold-stats call 400'd and sold_stats was never populated.
const USPS_BY_NAME: Record<string, string> = {
  ALABAMA: "AL", ALASKA: "AK", ARIZONA: "AZ", ARKANSAS: "AR", CALIFORNIA: "CA",
  COLORADO: "CO", CONNECTICUT: "CT", DELAWARE: "DE", "DISTRICT OF COLUMBIA": "DC",
  FLORIDA: "FL", GEORGIA: "GA", HAWAII: "HI", IDAHO: "ID", ILLINOIS: "IL",
  INDIANA: "IN", IOWA: "IA", KANSAS: "KS", KENTUCKY: "KY", LOUISIANA: "LA",
  MAINE: "ME", MARYLAND: "MD", MASSACHUSETTS: "MA", MICHIGAN: "MI", MINNESOTA: "MN",
  MISSISSIPPI: "MS", MISSOURI: "MO", MONTANA: "MT", NEBRASKA: "NE", NEVADA: "NV",
  "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ", "NEW MEXICO": "NM", "NEW YORK": "NY",
  "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", OHIO: "OH", OKLAHOMA: "OK",
  OREGON: "OR", PENNSYLVANIA: "PA", "PUERTO RICO": "PR", "RHODE ISLAND": "RI",
  "SOUTH CAROLINA": "SC", "SOUTH DAKOTA": "SD", TENNESSEE: "TN", TEXAS: "TX",
  UTAH: "UT", VERMONT: "VT", VIRGINIA: "VA", WASHINGTON: "WA",
  "WEST VIRGINIA": "WV", WISCONSIN: "WI", WYOMING: "WY",
};
function normalizeState(raw: string | null | undefined): string | null {
  const s = String(raw ?? "").trim().toUpperCase().replace(/\s+/g, " ");
  if (!s) return null;
  if (/^[A-Z]{2}$/.test(s)) return s;
  return USPS_BY_NAME[s] ?? null;
}

async function fetchSoldStats(ymm: string | null, condition: string, stateRaw: string | null, subjectVin: string) {
  const state = normalizeState(stateRaw);

  try {
    if (!ymm || !state) return null;
    const { year, make, model } = parseYmm(ymm);
    if (!canQueryMakeModel({ year, make, model })) return null;
    const carType = condition === "new" ? "new" : "used";
    const finish = (r: { count: number; price_median: number | null; dom_median: number | null; miles_median: number | null; sample_size?: number; truncated?: boolean; sample_version?: string }, scope: string) => ({
      count: r.count,
      // The medians' own sample. Null at make scope, where the provider
      // returns aggregates and no listings.
      sample_size: r.sample_size ?? null,
      truncated: r.truncated ?? null,
      ...(r.sample_version ? { sample_version: r.sample_version } : {}),
      price_median: r.price_median,
      dom_median: r.dom_median,
      miles_median: r.miles_median,
      scope,
      state,
      // No window is recorded: /search/car/recents is called without a date
      // filter or sold=true, and the response states no period, so a "90 days"
      // here was an assumption. Rows are listings that left the market (sold
      // or expired), not confirmed sales; medians are of their last advertised
      // price and listed days.
      exit_basis: "recents_listings_not_confirmed_sales",
      checked_at: new Date().toISOString(),
      source: scope === "make_state" ? "marketcheck_sales" : "marketcheck_recents",
    });
    const run = async (useYear: boolean) => {
      const p = new URLSearchParams({ api_key: MC_KEY, car_type: carType, make, model, state, rows: "50", start: "0" });
      if (useYear && year) p.set("year", year);
      const res = await mcFetch(`${MC_BASE}/search/car/recents?${p.toString()}`, 12000);
      // Log the provider's own error body. This ladder has been failing 100%
      // of the time — 60 x 400 on recents and 30 x 422 on sales in a single
      // week, ~18% of all metered calls — and `return null` threw away the
      // response that names the offending parameter, so the fault was
      // invisible for as long as it has existed. sold_stats has consequently
      // never once been populated.
      if (!res || !res.ok) {
        const body = res ? await res.text().catch(() => "") : "";
        console.warn(`sold_stats recents ${res?.status ?? "no_response"} ` +
          `make=${make} model=${model} state=${JSON.stringify(state)} year=${useYear ? year : ""} ` +
          `body=${body.slice(0, 300)}`);
        return null;
      }
      // deno-lint-ignore no-explicit-any
      const b: any = await res.json().catch(() => ({}));
      // deno-lint-ignore no-explicit-any
      const rows: any[] = Array.isArray(b?.listings) ? b.listings : [];
      // Medians come from the page, one row per VIN without the subject, and
      // are counted as such; num_found stays the cohort size. See ./soldSample.ts.
      return summarizeSoldPage(rows, num(b?.num_found), subjectVin);
    };
    const r1 = await run(true);
    if (r1 && r1.sample_size >= SOLD_MIN_SAMPLE) return finish(r1, "model_year_state");
    const r2 = await run(false);
    if (r2 && r2.sample_size >= SOLD_MIN_SAMPLE) return finish(r2, "model_state");
    // Still thin at model scope: one make-level /sales/car call. Use the
    // response's *_stats medians directly (this endpoint returns aggregates).
    const sp = new URLSearchParams({ api_key: MC_KEY, car_type: carType, make, state });
    const sres = await mcFetch(`${MC_BASE}/sales/car?${sp.toString()}`, 12000);
    if (sres && !sres.ok) {
      const body = await sres.text().catch(() => "");
      console.warn(`sold_stats sales ${sres.status} make=${make} state=${JSON.stringify(state)} body=${body.slice(0, 300)}`);
    }
    if (sres && sres.ok) {
      // deno-lint-ignore no-explicit-any
      const sb: any = await sres.json().catch(() => ({}));
      const count = num(sb?.count ?? sb?.num_found ?? sb?.sales_count);
      if (count != null && count > 0) {
        return finish({
          count,
          price_median: num(sb?.price_stats?.median),
          dom_median: num(sb?.dom_stats?.median),
          miles_median: num(sb?.miles_stats?.median),
        }, "make_state");
      }
    }
    // Make-level also failed: a thin model-scoped answer still beats nothing
    // (the estimate branch stays live because count < 5).
    if (r2 && r2.count > 0) return finish(r2, "model_state");
    if (r1 && r1.count > 0) return finish(r1, "model_year_state");
    return null;
  } catch { return null; }
}

// ── Recall lookup: TWO SCOPES, written to two different stores ─────────
// MarketCheck AutoRecalls is the VIN-level product and the only source
// allowed to clear a VIN. It answers nothing until its terms are accepted in
// the MarketCheck portal, so today every vehicle is honestly UNKNOWN at VIN
// scope — and the moment the product is switched on, the very same call
// starts producing VERIFIED_CLEAR and OPEN with no further change here.
//
// NHTSA recallsByVehicle is free and MODEL-level: it answers for a
// year/make/model, never for a VIN. Its answer is campaign context and is
// written to recall_payload alone. It can never reach recall_status,
// open_recall_count or recall_check — the types make that impossible, and
// the CHECK constraints on those columns make it impossible in the database
// too.
//
// The paid VIN call is made only when the visit plan says the AutoRecalls
// evidence is due; a skipped visit returns `vin: null` and stamps nothing, so
// the stored attempt time keeps meaning "a call was made".
async function fetchRecalls(
  vin: string,
  identitySource: IdentitySource,
  buyVin: boolean,
): Promise<{ vin: VinRecallAnswer | null; model: ModelRecallAnswer | null; identity: ResolvedIdentity }> {
  let vinAnswer: VinRecallAnswer | null = null;
  if (buyVin) {
    const at = new Date().toISOString();
    const prov = { vin, source: "marketcheck_autorecalls", checkedAt: at };
    const mcOutcome = await mcRecallOutcome(vin);
    vinAnswer = classifyMarketcheckVinRecall(mcOutcome, prov);
  }

  const identity = resolveNhtsaIdentity(identitySource);
  const model = await fetchNhtsaRecalls(identity);
  return { vin: vinAnswer, model, identity };
}

async function mcRecallOutcome(vin: string): Promise<HttpOutcome> {
  try {
    const res = await mcFetch(`${MC_BASE}/car/autorecalls/${encodeURIComponent(vin)}?api_key=${encodeURIComponent(MC_KEY)}`, 10000);
    if (!res) return { kind: "transport_error", reason: "no_response" };
    const body = await res.json().catch(() => undefined);
    return { kind: "response", status: res.status, body };
  } catch (e) {
    return { kind: "transport_error", reason: String((e as { message?: string })?.message || e) };
  }
}

// The isolate outlives one VIN, and a bulk run walks the lot one car at a
// time, so the models catalogue is cached here rather than per call. The TTL
// exists because NHTSA adds models to a year mid-season and a permanently
// cached list would keep answering "absent" for a model it has since listed.
const NHTSA_CATALOGUE_TTL_MS = 6 * 60 * 60 * 1000;

const nhtsaGet: HttpGet = async (url) => {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    const body = await res.json().catch(() => undefined);
    return { kind: "response", status: res.status, body };
  } catch (e) {
    return { kind: "transport_error", reason: String((e as { message?: string })?.message || e) };
  }
};

const nhtsaCatalogue = new NhtsaModelCatalogue(nhtsaGet, NHTSA_CATALOGUE_TTL_MS);

// ── NHTSA recallsByVehicle (free, MODEL-level) ─────────────────
// A 400 carrying {"Count":0,"Message":"Results returned successfully"} is
// returned both for a model NHTSA knows and has no campaigns for and for a
// model it has never heard of. The models catalogue separates the two, so a
// genuine zero is recorded as a zero and an unrecognised vehicle is recorded
// as MODEL_NOT_FOUND instead of being discarded. Neither is a VIN answer.
async function fetchNhtsaRecalls(identity: ResolvedIdentity): Promise<ModelRecallAnswer | null> {
  if (!identity.year || !identity.make || !identity.model) return null;
  const answer = await resolveNhtsaModelRecall(identity, { get: nhtsaGet, catalogue: nhtsaCatalogue });
  if (answer.state === "LOOKUP_FAILED") {
    console.warn(`nhtsa model recall ${answer.note} identity=${JSON.stringify(identity)}`);
  }
  return answer;
}

// ── Black Book via blackbook-values ────────────────────────────
async function fetchBlackBook(vin: string, miles: number | null, zip: string | null, tenantId: string | null) {
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/blackbook-values`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_KEY}`, "x-cron-secret": CRON_SECRET },
      body: JSON.stringify({ vin, mileage: miles ?? 0, zip, tenant_id: tenantId, caller: "vehicle-enrich" }),
      signal: AbortSignal.timeout(14000),
    });
    if (!res.ok) return null;
    const b = await res.json().catch(() => null);
    return b && b.available ? b : null;
  } catch { return null; }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "method not allowed" });

  // 503, not 200: enrich-sweep counts a 2xx as an enriched vehicle, so a
  // missing key used to drain the sweep queue without pulling any data.
  if (!MC_KEY) return json(503, { ok: false, reason: "marketcheck_not_configured" });

  const body = await req.json().catch(() => ({})) as {
    tenant_id?: string; vin?: string; zip?: string; sources?: "all" | "marketcheck" | "blackbook";
    trigger?: string; material_events?: unknown;
  };
  // Which providers to run: "all" (default), "marketcheck" (skip Black Book),
  // or "blackbook" (skip the MarketCheck chain — fills only Black Book values).
  const sources = body.sources === "marketcheck" || body.sources === "blackbook" ? body.sources : "all";
  const wantMC = sources !== "blackbook";
  const wantBB = sources !== "marketcheck";
  const tenantId = body.tenant_id;
  const vin = (body.vin || "").trim().toUpperCase();
  if (!tenantId || !/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return json(400, { error: "tenant_id and valid vin required" });

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  budgetCtx = { admin, tenantId: tenantId ?? null, vin };

  // ── Auth gate ───────────────────────────────────────────────
  // Accepted credentials, matching marketcheck-sync:
  //   - service-role bearer (the internal sync → enrich call)
  //   - x-cron-secret header (pg_cron)
  //   - a real user JWT for a platform admin OR a member of this tenant
  //     (the per-VIN "Re-pull market data" button calls this from the browser)
  // Both comparisons are against SECRETS, and JavaScript string equality
  // returns at the first differing byte — so how long it takes tells an
  // attacker how much of a guess was right. Gate 14D removed this shape from
  // the writer and 14F-B removed it from the proxy; this was the last one.
  //
  // The credential SLOTS are unchanged: still the Authorization bearer and
  // still `x-cron-secret`. Widening what may carry a service credential is not
  // a timing fix, and every caller that works today works unchanged.
  const authToken = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const secret = req.headers.get("x-cron-secret") || "";
  const isServiceRole = !!SERVICE_KEY && !!authToken
    && await constantTimeEquals(authToken, SERVICE_KEY);
  const hasCronSecret = !!CRON_SECRET && !!secret
    && await constantTimeEquals(secret, CRON_SECRET);
  if (!isServiceRole && !hasCronSecret) {
    const { data: ures, error: uerr } = await admin.auth.getUser(authToken);
    const userId = ures?.user?.id;
    if (uerr || !userId) return json(401, { error: "authentication required" });
    const { data: isAdmin } = await admin.from("user_roles")
      .select("role").eq("user_id", userId).eq("role", "admin").maybeSingle();
    if (!isAdmin) {
      const { data: membership } = await admin.from("tenant_members")
        .select("tenant_id").eq("user_id", userId).eq("tenant_id", tenantId)
        .not("accepted_at", "is", null).maybeSingle();
      if (!membership) return json(403, { error: "not a member of this tenant" });
    }
  }

  const { data: row } = await admin.from("vehicle_listings")
    .select("id, vin, ymm, trim, condition, certification, price, advertised_price_before_doc, website_sale_price, mileage, dealer_snapshot, market_meta, recall_status, recall_checked_at, recall_check, history_payload, mc_attributes, mc_raw, drivetrain:mc_attributes->>drivetrain")
    .eq("tenant_id", tenantId).eq("vin", vin).maybeSingle();
  if (!row) return json(404, { error: "listing_not_found" });
  // What is already stored, so a pass that returns only part of the picture
  // adds to it instead of replacing it.
  const priorMarketMeta = ((row.market_meta || {}) as Record<string, unknown>);

  const miles = num(row.mileage);
  const price = num(row.price);
  const condition = String(row.condition || "used");
  // Resolve a ZIP for the geo-bounded comps/MDS search. dealer_snapshot.zip is
  // empty in practice, so fall back to the dealer profile's saved zip. Without a
  // zip the search runs nationwide, and on the Basic plan (100-mile radius cap)
  // a no-geo search returns the aggregate count but ZERO listing records — which
  // is exactly why Comparables came back empty for every car.
  // deno-lint-ignore no-explicit-any
  let zip: string | null = body.zip || (row.dealer_snapshot as any)?.zip || null;
  // Operating state scopes the sold-stats (recents/sales) lookups; same
  // snapshot-then-profile fallback as zip. No state → sold stats skip entirely.
  // deno-lint-ignore no-explicit-any
  let dealerState: string | null = String((row.dealer_snapshot as any)?.state || "").trim().toUpperCase() || null;
  // Always read the profile: besides the zip/state fallback it carries the
  // dealer's comp settings, which the like-for-like value verdict honors.
  const { data: prof } = await admin.from("dealer_profiles").select("settings").eq("tenant_id", tenantId).maybeSingle();
  const pset = (prof?.settings || {}) as Record<string, unknown>;
  if (!zip) zip = String(pset.dealer_zip || pset.zip || pset.doc_fee_zip || "") || null;
  if (!dealerState) dealerState = String(pset.dealer_state || pset.doc_fee_state || "").trim().toUpperCase() || null;
  // Same keys and defaults as the Comparable Vehicles panel (compStrategy.ts):
  // ±25% mileage band, same trim / drivetrain when both sides are known.
  const cset = (pset.comp_settings || {}) as Record<string, unknown>;
  const bandPct = Number(cset.mileageBandPercent);
  const likeRules: LikeRules = {
    bandPercent: cset.requireSimilarMileageBand !== false
      ? (Number.isFinite(bandPct) && bandPct > 0 ? bandPct : 25)
      : null,
    sameTrim: cset.requireSameTrimWhenAvailable !== false,
    sameDrivetrain: cset.requireSameDrivetrainWhenAvailable !== false,
    // The listing's own certification record first (a dealer's badge outranks
    // the feed-derived condition), then the condition; unknown matches nothing.
    subjectCertified: subjectCertifiedFromState(internalCertificationFromRow({
      certification: (row.certification ?? null) as StoredCertification | null, condition: row.condition,
    }).state),
  };

  const ymm = (row.ymm as string | null) || null;
  const subjectTrim = (row.trim as string | null) || null;
  const subjectDrivetrain = ((row as unknown as { drivetrain?: string | null }).drivetrain || null);
  // The dealer's own rooftop name, so we never show the customer the dealer's
  // OWN inventory as "competition" in the comp set.
  // deno-lint-ignore no-explicit-any
  const dealerName = ((row.dealer_snapshot as any)?.name as string | null)
    || ((row.dealer_snapshot as any)?.display_name as string | null) || null;

  // ── The visit plan ────────────────────────────────────────────────────
  //
  // Which paid calls this visit may make is decided once, up front, by the
  // provider policy engine from the registry cadence, the tenant's
  // provider_policy settings and when each piece of evidence was last bought
  // for this vehicle. Before this, every visit bought every endpoint, which
  // is how a 5,000-call month ran out on the fourth day.
  //
  // Who is asking decides the trigger: the sweep is `scheduled`, the sync's
  // service-role call is `intake`, a signed-in user's re-pull is `operator`.
  // Any caller may declare a `material_event` with the events it observed.
  const materialEvents = (Array.isArray(body.material_events) ? body.material_events : [])
    .filter((e): e is MaterialEvent =>
      e === "price_change" || e === "mileage_change" || e === "certification_change"
      || e === "neovin_correction" || e === "feed_reappearance" || e === "condition_change");
  const visitTrigger: PolicyTrigger = body.trigger === "material_event" && materialEvents.length
    ? "material_event"
    : hasCronSecret ? "scheduled" : isServiceRole ? "intake" : "operator";
  const policyVehicleType: PolicyVehicleType = condition.toLowerCase() === "new"
    ? "new"
    : /cpo|certified/i.test(condition) || !!row.certification ? "cpo" : "used";
  const stampOf = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
  const priorSoldStats = (priorMarketMeta.sold_stats || {}) as Record<string, unknown>;
  const priorHistory = (row.history_payload || {}) as Record<string, unknown>;
  const priorRecallCheck = (row.recall_check || {}) as Record<string, unknown>;
  const plan = planVisit({
    vehicleType: policyVehicleType,
    trigger: visitTrigger,
    materialEvents,
    settings: pset,
    candidates: ["active_search", "mds", "sales_stats", "vin_history", "autorecalls"],
    lastChecked: {
      active_search: stampOf(priorMarketMeta.search_checked_at) ?? stampOf(priorMarketMeta.checked_at),
      mds: stampOf(priorMarketMeta.mds_checked_at),
      sales_stats: stampOf(priorSoldStats.checked_at),
      vin_history: stampOf(priorHistory.checked_at),
      autorecalls: stampOf(priorRecallCheck.attempted_at) ?? stampOf(row.recall_checked_at),
    },
    subject: { vin, zip, car_type: condition, radius: 100 },
    // Ceilings: the comps search ladders up to four requests, sold stats two.
    callsPerCapability: { active_search: 4, sales_stats: 2 },
    nowMs: Date.now(),
  });
  const planSummary = summarizePlan(plan);
  const buy = (key: string) => wantMC && plan.order.includes(key);

  // Black Book is a separate provider with its own rate limit, so it runs
  // alongside the MarketCheck chain rather than competing with it.
  const blackbookP = wantBB ? fetchBlackBook(vin, miles, zip, tenantId ?? null) : Promise.resolve(null);

  // MarketCheck calls run STRICTLY one-at-a-time. Firing them in parallel
  // bursts past MarketCheck's per-second limit and the heaviest call (comps
  // search) was the one getting throttled and dropped — the same model would
  // land comps on one VIN and not the next. Serialized + the browser's
  // one-VIN-at-a-time loop means a single MarketCheck request in flight at any
  // moment, which can't trip the RPS limit. (fetchRecalls tries MarketCheck
  // then falls back to free NHTSA.) Skipped entirely on a Black-Book-only run,
  // and each call is made only when the visit plan says it is due.
  const comps = buy("active_search") ? await fetchComps(ymm, condition, zip, price, vin, subjectTrim, dealerName, miles, subjectDrivetrain, likeRules) : null;
  const mds = buy("mds") && INCLUDE_MDS ? await fetchMds(ymm, condition, zip) : null;
  const soldStats = buy("sales_stats") ? await fetchSoldStats(ymm, condition, dealerState, vin) : null;
  const history = buy("vin_history") ? await fetchHistory(vin) : null;
  const recalls = wantMC ? await fetchRecalls(vin, { ymm, mc_attributes: row.mc_attributes, mc_raw: row.mc_raw }, buy("autorecalls")) : null;
  const blackbook = await blackbookP;

  const patch: Record<string, unknown> = { enriched_at: new Date().toISOString() };

  // ── SINGLE-WRITER BOUNDARY ────────────────────────────────────────────
  //
  // This function used to decide the market question itself: it took whichever
  // number came back, subtracted the listing price from it, and wrote
  // market_value, market_position, market_checked_at and market_payload on its
  // own nightly schedule. That made it the second writer of a decision nobody
  // owned, and its 0.97/1.03 thresholds were a third opinion about what
  // "at market" means.
  //
  // It no longer writes any of them. `market-valuation-write` is the sole
  // owner of a market decision: it resolves the price basis, sends the
  // certification flag, excludes the dealer's own inventory, applies the
  // concentration and confidence rules, and records an append-only audit row
  // that can reconstruct the answer.
  //
  // Enrichment still does its real job below — it gathers the raw comparable
  // evidence and non-market vehicle facts, which the valuation writer reads.
  //
  // See src/lib/market/writerBoundary.test.ts, which fails the suite if a
  // second writer of these columns reappears anywhere in the codebase.
  if (comps) {
    // Only overwrite comparables when this pass actually returned listings, so a
    // transient empty result never clobbers a previously-good comp set.
    if (comps.comparables.length > 0) patch.comparables = comps.comparables;
    // Stored separately from comparables on purpose. One array served both the
    // price evidence and the cars we invite the shopper to look at, so a
    // change to the pricing maths silently changed what was on offer -- which
    // is how a competitor's car 91 miles away ended up on a dealer's own
    // passport. Two names, two purposes, no shared blast radius.
    patch.group_similar = comps.groupSimilar;
    // Fold the regional Market Days Supply into market_meta so the Passport's
    // demand/trend surfaces have a real figure instead of a null placeholder.
    // Merge over what is already stored. Replacing the whole object destroyed
    // a prior market_days_supply / inventory_count / sold_stats whenever this
    // pass happened not to return them — the same "rebuilt from scratch"
    // shape as the mc_attributes bug, one field at a time. The comparables
    // guard directly above already got this right.
    patch.market_meta = { ...priorMarketMeta, ...comps.meta,
      ...(mds?.mds != null
        ? { market_days_supply: mds.mds, inventory_count: mds.count ?? comps.meta.inventory_count }
        : {}) };
  } else if (mds?.mds != null) {
    patch.market_meta = { ...priorMarketMeta, market_days_supply: mds.mds, inventory_count: mds.count, checked_at: mds.checked_at };
  }
  if (soldStats) {
    patch.market_meta = { ...((patch.market_meta as Record<string, unknown> | undefined) ?? priorMarketMeta), sold_stats: soldStats };
  }
  if (patch.market_meta) {
    // MDS = active inventory ÷ 45-day sales rate, so units sold in the last
    // 45 days ≈ inventory * 45 / MDS — a real velocity figure for the market.
    // Real model-scoped sold data (count >= 5) supersedes this estimate, and
    // the estimate only runs off the MDS call's OWN inventory count — the
    // comps-search count is a different geometry and inflates the figure.
    const mm = patch.market_meta as Record<string, unknown>;
    const realSold = soldStats != null && soldStats.count >= 5 && soldStats.scope !== "make_state";
    if (!realSold && mds?.mds != null && mds.mds > 0 && mds.count != null && mds.count > 0) {
      mm.sold_45d_estimate = Math.round((mds.count * 45) / mds.mds);
    }
  }
  // One stamp per paid capability, written only when that call answered, so
  // the next visit's plan can tell a fresh answer from a missing one. The
  // shared `checked_at` stays for its existing readers. The plan itself is
  // kept so a visit can be audited without the function logs.
  {
    const mm = { ...((patch.market_meta as Record<string, unknown> | undefined) ?? priorMarketMeta) };
    if (comps) mm.search_checked_at = comps.meta.checked_at;
    if (mds) mm.mds_checked_at = mds.checked_at;
    mm.last_visit_plan = planSummary;
    patch.market_meta = mm;
  }
  if (history) {
    patch.history_payload = history;
  }
  if (recalls) {
    // The VIN columns take a VIN answer only, and only when it answered: an
    // UNKNOWN must never replace a stored OPEN, and it must never overwrite a
    // real clearance either. The model answer goes to recall_payload, which is
    // the model-scope store and is never read as VIN clearance.
    if (recalls.vin && (isVinAnswered(recalls.vin) || mayOverwriteVinWithUnanswered(row.recall_status as string | null))) {
      Object.assign(patch, vinRecallColumns(recalls.vin));
    }
    if (recalls.model) Object.assign(patch, modelRecallColumns(recalls.model));
  }
  if (blackbook) patch.blackbook = blackbook;

  // ── CERTIFICATION SOURCE PRECEDENCE ───────────────────────────────────
  //
  // The QX50 is a CPO INFINITI whose customer-visible payload said
  // `"is_certified": false`, regenerated nightly. This is the sweep that runs
  // nightly, so this is where the regression has to be refused.
  //
  // Three states, not two. A provider that omits the field has said nothing,
  // and a provider that says `false` is not overruling the dealer who
  // certified the car. The rule is symmetric: a provider cannot confer
  // certification either, because "certified" is a warranty claim with a
  // manufacturer program behind it.
  //
  // The decision itself is in the pure, tested module — this is the call site,
  // nothing more. It is ADDITIVE: it touches `certification` only, never the
  // four market-verdict columns, and `mergeResolvedCertification` returns null
  // (write nothing) rather than downgrade, invent or rewrite an unchanged row.
  //
  // Note what is deliberately NOT changed here: `carType` above still collapses
  // cpo to `used` for the comparable search. Sending `is_certified` to the
  // provider would change which comparables come back, which is a change to
  // enrichment behaviour and a separate, priced decision.
  const priorCertification = (row.certification ?? null) as StoredCertification | null;
  const certification = resolveCertification({
    internal: internalCertificationFromRow({
      certification: priorCertification,
      condition: row.condition,
    }),
    providerValue: (row.mc_raw as Record<string, unknown> | null)?.is_certified,
  });
  const certificationPatch = mergeResolvedCertification(
    priorCertification, certification, new Date().toISOString(),
  );
  if (certificationPatch) patch.certification = certificationPatch;

  // Persist (each column already migrated; isolate so a missing column can't 500).
  let persisted = false;
  try {
    const { error } = await admin.from("vehicle_listings").update(patch).eq("id", row.id);
    persisted = !error;
  } catch { /* column not migrated yet */ }

  // ── AUTOMATIC SHADOW EVALUATION ───────────────────────────────────────
  //
  // Only after the row is actually written, and only when every one of the
  // seven conditions in `decideShadowRequest` holds: the tenant flag is a
  // literal true, this invocation came from an approved SERVER path (the
  // browser's "Re-pull market data" button is refused by name), the VIN is in
  // an explicitly configured cohort of at most 50, the listing belongs to this
  // tenant, a MATERIAL valuation input moved, and no completed evaluation
  // already exists for the same material inputs and algorithm version.
  //
  // Everything the decision needs is read here and decided there; no tenant id
  // and no VIN lives in code.
  //
  // The call is evidence-only by construction: `provider_policy: "disabled"`
  // makes the writer skip the branch that reserves and spends, so no budget is
  // consulted and no MarketCheck request is possible from this path.
  if (persisted && WRITER_AUTH_KEY) {
    const shadowSource = hasCronSecret ? "enrichment_sweep" : isServiceRole ? "ingestion" : "browser";
    const materialAfter = {
      price: patch.price ?? row.price,
      advertisedPriceBeforeDoc: row.advertised_price_before_doc,
      websiteSalePrice: row.website_sale_price,
      mileage: row.mileage,
      condition: row.condition,
      certified: certification.certified,
      trim: row.trim,
      ymm: row.ymm,
      drivetrain: row.drivetrain,
      dealerIdentity: pset.dealer_identity ?? null,
      docFee: pset.doc_fee_amount ?? null,
      advertisedIncludesDocFee: pset.advertised_includes_doc_fee ?? null,
      mandatoryAddOnsUsd: pset.mandatory_add_ons_usd ?? null,
      mandatoryAddOnsIncludedInDisplayedPrice: pset.mandatory_add_ons_included_in_displayed_price ?? null,
    };

    // The most recent evaluation's material fingerprint, out of the jsonb
    // column the writer already stores. Repeated enrichment with identical
    // inputs finds a match here and asks for nothing.
    const { data: priorEval } = await admin.from("vehicle_market_valuations")
      .select("status, algorithm_version, data_provenance")
      .eq("tenant_id", tenantId).eq("vin", vin)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();

    const decision = decideShadowRequest({
      settings: pset,
      tenantId,
      listingTenantId: tenantId,
      vin,
      source: shadowSource,
      materialChange: compareMaterialInputs(null, materialAfter),
      algorithmVersion: MARKET_ENGINE_VERSION,
      existing: priorEval
        ? {
          status: priorEval.status as string | null,
          algorithmVersion: priorEval.algorithm_version as string | null,
          materialInputFingerprint:
            ((priorEval.data_provenance ?? {}) as Record<string, unknown>)
              .material_input_fingerprint as string | null ?? null,
        }
        : null,
    });

    if (decision.invoke) {
      // Fire-and-report. A shadow evaluation is an observation; it may never
      // decide whether an inventory ingestion succeeded, so every failure is
      // caught, logged WITHOUT the credential, and dropped.
      try {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/market-valuation-write`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [WRITER_AUTH_HEADER]: WRITER_AUTH_KEY,
          },
          body: JSON.stringify({
            vin,
            tenant_id: tenantId,
            shadow: true,
            provider_policy: decision.providerPolicy,
            invocation_source: decision.source,
            material_input_fingerprint: decision.materialInputFingerprint,
          }),
          signal: AbortSignal.timeout(25_000),
        });
        if (!res.ok) console.warn("shadow_evaluation_failed", res.status, decision.source);
      } catch {
        console.warn("shadow_evaluation_unreachable", decision.source);
      }
    }
  }

  // Value-history snapshot for the price/market timeline — only when MarketCheck
  // ran (a Black-Book-only pass shouldn't append a price/market snapshot).
  // The listing PRICE timeline is an inventory fact and stays here. The market
  // value and position columns are a market VERDICT and belong to
  // market-valuation-write, so this snapshot no longer carries them.
  if (wantMC && price != null) {
    await admin.from("vehicle_value_history").insert({
      tenant_id: tenantId, vin, source: "vehicle_enrich",
      listing_price: price, market_value: null, below_market: null, position: null,
      captured_at: new Date().toISOString(),
    }).then(() => undefined, () => undefined);
  }

  return json(200, {
    ok: true, vin,
    pulled: {
      comparables: comps?.comparables.length ?? 0,
      // Raw MarketCheck comps response, to diagnose empty Comparables: if
      // num_found > 0 but listings_returned == 0, the plan is withholding the
      // listing records (aggregate-only) — not a parameter problem.
      comps_num_found: comps?.debug?.num_found ?? null,
      comps_listings_returned: comps?.debug?.listings_returned ?? null,
      comps_http: comps?.debug?.http ?? null,
      market_days_supply: mds?.mds ?? null,
      sold_stats_count: soldStats?.count ?? null,
      sold_stats_scope: soldStats?.scope ?? null,
      history: history?.available ? (history.entries?.length ?? 0) : 0,
      owners: history?.owners ?? null,
      in_service_date: history?.inServiceDate ?? null,
      recall_vin_state: recalls?.vin?.state ?? null,
      recall_vin_open_count: recalls?.vin?.openCount ?? null,
      recall_model_state: recalls?.model?.state ?? null,
      recall_model_campaign_count: recalls?.model?.campaignCount ?? null,
      recall_identity_origin: recalls?.identity.origin ?? null,
      blackbook: !!blackbook,
    },
    plan: planSummary,
  });
});
