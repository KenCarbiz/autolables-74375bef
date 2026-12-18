import { describe, expect, it } from "vitest";
import {
  applyPriceProof, derivePriceProof, readPriceProof, resolvePriceMismatchPolicy,
  PRICE_SOURCE_DEALER_LISTING, PRICE_SOURCE_INVENTORY_RECORD, WITHHELD_PRICE_FIELDS,
} from "../../../supabase/functions/_shared/priceProof";
import { projectPublicListing } from "../../../supabase/functions/_shared/publicListingProjection";
import { shapeLotRow } from "../../../supabase/functions/_shared/lotFeedRow";
import { buildMarketPassPageView } from "@/lib/marketPass/pageView";
import { pageViewFixtures, NOW } from "@/lib/marketPass/__fixtures__/pageViewRows";
import { priceProofLine, checkSourceDisplay } from "@/lib/passport/priceProofView";

type Row = Record<string, unknown>;

const CHECKED = "2026-11-30T06:15:00.000Z";
const SOURCE_URL = "https://dealer.example/used/vdp-1";

const priced = (over: Row = {}): Row => ({
  ...(pageViewFixtures().usedFee as Row),
  price_parse_status: "ok",
  price_last_verified_at: CHECKED,
  price_source_url: SOURCE_URL,
  ...over,
});

describe("derivePriceProof", () => {
  it("is verified only for a matched, dated check of the dealer's listing", () => {
    expect(derivePriceProof(priced(), "show")).toEqual({ state: "verified", source_label: PRICE_SOURCE_DEALER_LISTING, checked_at: CHECKED });
    expect(derivePriceProof(priced({ price_last_verified_at: null }), "show").state).toBe("unverified");
    expect(derivePriceProof(priced({ price_source_url: null }), "show")).toEqual({ state: "unverified", source_label: PRICE_SOURCE_INVENTORY_RECORD, checked_at: null });
    for (const status of ["pending", "error", null, "something-new"]) {
      expect(derivePriceProof(priced({ price_parse_status: status }), "show").state).toBe("unverified");
    }
  });

  it("never calls a mismatched price verified, under either policy", () => {
    const show = derivePriceProof(priced({ price_parse_status: "warning" }), "show");
    expect(show).toEqual({ state: "unverified", source_label: PRICE_SOURCE_DEALER_LISTING, checked_at: null });
    const withhold = derivePriceProof(priced({ price_parse_status: "warning" }), "withhold");
    expect(withhold).toEqual({ state: "conflict", source_label: null, checked_at: null });
  });

  it("is hidden when there is no publishable price; zero is not a price", () => {
    const none = { ...priced(), price: null, website_sale_price: null, advertised_price_before_doc: null };
    expect(derivePriceProof(none, "withhold").state).toBe("hidden");
    expect(derivePriceProof({ ...none, price: 0 }, "show").state).toBe("hidden");
  });
});

describe("resolvePriceMismatchPolicy", () => {
  it("defaults to show, honours the tenant value, and a store entry wins", () => {
    expect(resolvePriceMismatchPolicy(null, "s1")).toBe("show");
    expect(resolvePriceMismatchPolicy({ price_mismatch_policy: "withhold" }, "s1")).toBe("withhold");
    expect(resolvePriceMismatchPolicy({ price_mismatch_policy: "withhold", price_mismatch_policy_by_store: { s1: "show" } }, "s1")).toBe("show");
    expect(resolvePriceMismatchPolicy({ price_mismatch_policy_by_store: { s1: "withhold" } }, "s2")).toBe("show");
    expect(resolvePriceMismatchPolicy({ price_mismatch_policy: "hide-everything" }, "s1")).toBe("show");
  });
});

describe("applyPriceProof", () => {
  it("leaves every price figure in place unless the policy withholds a mismatch", () => {
    const row = applyPriceProof(priced({ price_parse_status: "warning" }), "show");
    expect(row.price).toBe(priced().price);
    expect((row.price_proof as Row).state).toBe("unverified");
  });

  it("removes every price figure on a withheld mismatch", () => {
    const row = applyPriceProof(priced({ price_parse_status: "warning", value_history: [{ captured_at: CHECKED, listing_price: 30000 }], payment_estimator: { enabled: true } }), "withhold");
    for (const k of WITHHELD_PRICE_FIELDS) expect(k in row, k).toBe(false);
    expect(row.payment_estimator).toEqual({ enabled: false });
    expect((row.price_proof as Row).state).toBe("conflict");
  });
});

describe("public projection", () => {
  it("ships the proof narrowed to its public keys, never the source URL or parse status", () => {
    const row = applyPriceProof(priced(), "show");
    (row.price_proof as Row).source_url = SOURCE_URL;
    const shipped = projectPublicListing(row);
    expect(shipped.price_proof).toEqual({ state: "verified", source_label: PRICE_SOURCE_DEALER_LISTING, checked_at: CHECKED });
    const text = JSON.stringify(shipped);
    expect(text).not.toContain(SOURCE_URL);
    expect("price_parse_status" in shipped).toBe(false);
    expect("price_last_verified_at" in shipped).toBe(false);
    expect("price_source_url" in shipped).toBe(false);
  });

  it("downgrades a forged verified proof with no date", () => {
    expect(readPriceProof({ state: "verified", source_label: "x", checked_at: null })).toEqual({ state: "unverified", source_label: "x", checked_at: null });
    expect(readPriceProof({ state: "conflict", source_label: "x", checked_at: CHECKED })).toEqual({ state: "conflict", source_label: null, checked_at: null });
    expect(readPriceProof({ state: "made-up" })).toBeNull();
  });
});

describe("AutoFilm inventory feed", () => {
  it("applies the rooftop policy without touching the caller's row", () => {
    const source = priced({ price_parse_status: "warning" });
    const shaped = shapeLotRow(source, null, { dealerSettings: { price_mismatch_policy: "withhold" } });
    expect(shaped.price ?? null).toBeNull();
    expect(shaped.savings ?? null).toBeNull();
    expect((shaped.price_proof as Row).state).toBe("conflict");
    expect(source.price).toBe(priced().price);
    const kept = shapeLotRow(source, null, {});
    expect(kept.price).toBe(priced().price);
    expect((kept.price_proof as Row).state).toBe("unverified");
  });
});

describe("MarketPass page view", () => {
  const view = (row: Row) => buildMarketPassPageView(row, { nowMs: NOW });

  it("carries a verified proof with its date and the tax note", () => {
    const v = view(applyPriceProof(priced(), "show"));
    expect(v.priceProof).toEqual({
      state: "verified", sourceLabel: PRICE_SOURCE_DEALER_LISTING, checkedAt: CHECKED,
      checkedDisplay: "Nov 30, 2026", governmentChargesNote: v.actionCenter?.taxNote ?? null,
    });
    expect(v.priceProof?.governmentChargesNote).toBeTruthy();
  });

  it("has no price figure anywhere when a mismatch is withheld", () => {
    const base = priced({ price_parse_status: "warning" });
    const shown = view(applyPriceProof({ ...base }, "show"));
    const v = view(applyPriceProof({ ...base }, "withhold"));
    expect(v.priceProof?.state).toBe("conflict");
    expect(v.priceProof?.checkedDisplay).toBeNull();
    const price = v.actionCenter?.price;
    expect(price && price.mode === "headline" ? price.total : null).toBeNull();
    expect(v.actionCenter?.payment.monthly).toBeNull();
    expect(v.marketComparison?.thisVehicle ?? null).toBeNull();
    expect(v.marketIntelligence?.pricePosition ?? null).toBeNull();
    // The figure the show-policy page prints appears nowhere in the withheld one.
    const shownPrice = shown.actionCenter?.price;
    const display = shownPrice && shownPrice.mode !== "last_advertised" ? shownPrice.total?.display : null;
    expect(display).toBeTruthy();
    expect(JSON.stringify(v)).not.toContain(String(display));
  });

  it("keeps the existing shape for a producer row with no proof", () => {
    const v = view(pageViewFixtures().usedFee as Row);
    expect(v.priceProof).toBeNull();
  });

  it("gives every check its source and the source's own date", () => {
    const v = view(applyPriceProof(priced(), "show"));
    for (const c of v.verification?.checks ?? []) {
      expect(typeof c.sourceLabel).toBe("string");
      expect(c.sourceLabel).not.toMatch(/^https?:/);
      expect(c.checkedDisplay === null || /\w{3} \d{1,2}, \d{4}/.test(c.checkedDisplay ?? "")).toBe(true);
    }
  });
});

describe("Passport price line", () => {
  it("says checked only for a verified proof", () => {
    expect(priceProofLine({ state: "verified", source_label: PRICE_SOURCE_DEALER_LISTING, checked_at: CHECKED })).toBe("Price checked Nov 30, 2026 against the dealer's advertised price");
    expect(priceProofLine({ state: "unverified", source_label: PRICE_SOURCE_INVENTORY_RECORD, checked_at: null })).toBe("Price source: Dealer inventory record");
    expect(priceProofLine({ state: "conflict", source_label: null, checked_at: null })).toBeNull();
    expect(priceProofLine({ state: "hidden", source_label: null, checked_at: null })).toBeNull();
    expect(priceProofLine(null)).toBeNull();
  });

  it("falls back to the family name when a check states no source", () => {
    expect(checkSourceDisplay({ family: "nhtsa", evidence: [], checkedAt: null })).toEqual({ sourceLabel: "NHTSA recalls", checkedDisplay: null });
    expect(checkSourceDisplay({ family: "nhtsa", evidence: [{ label: "Source", value: "NHTSA VIN lookup" }], checkedAt: CHECKED })).toEqual({ sourceLabel: "NHTSA VIN lookup", checkedDisplay: "Nov 30, 2026" });
  });
});
