import { describe, it, expect, vi } from "vitest";
import { handleAutocurbHandoff, signHandoffRequest, verifyHandoffSignature } from "../../functions/_shared/autocurbHandoff";
import { assembleHandoffParts, type HandoffListingRow } from "../../functions/_shared/autocurbHandoffAssemble";
import { AUTOCURB_CONTRACT_VERSION, validateAutocurbHandoff, buildAutocurbHandoff } from "../../functions/_shared/factorySticker/lib/intelligence/autocurbContract";

const SECRET = "test-secret";
const NOW = 1_796_600_000;
const VIN = "5N1AL1F83VC332076";
const TENANT = "c5100000-0000-4000-8000-000000000001";
const OTHER_TENANT = "c5100000-0000-4000-8000-000000000002";
const search = (t = TENANT, v = VIN) => `?tenant_id=${t}&vin=${v}`;

const row = (over: Partial<HandoffListingRow> = {}): HandoffListingRow => ({
  vin: VIN, tenant_id: TENANT, ymm: "2022 Honda Civic", trim: "EX", mileage: 31200, feed_source: "files_com",
  market_value: 21900, market_checked_at: "2026-12-05T00:00:00Z",
  history_payload: {
    checked_at: "2026-12-04T00:00:00Z",
    entries: [
      { price: 24000, miles: 20100, seller_type: "dealer", first_seen: "2025-06-01T00:00:00Z", last_seen: "2025-07-01T00:00:00Z", dealer: "Alpha Honda" },
      { price: 22500, miles: 31000, seller_type: "dealer", first_seen: "2026-10-01T00:00:00Z", last_seen: "2026-12-01T00:00:00Z", dealer: "Beta Auto" },
    ],
  },
  market_meta: { market_days_supply: 38, mds_cohort: { value: 38, checked_at: "2026-12-05T00:00:00Z", match_level: "VIN_EXACT" }, sold_stats: { count: 12, price_median: 22100, dom_median: 31, scope: "model_state", checked_at: "2026-12-05T00:00:00Z" } },
  ...over,
});

const deps = (r: HandoffListingRow | null = row(), now = NOW) => {
  const loadListing = vi.fn(async (tenantId: string, vin: string) => ({ row: r && r.tenant_id === tenantId && r.vin === vin ? r : null, error: false }));
  return { loadListing, d: { secret: SECRET, nowSeconds: () => now, loadListing } };
};
const sign = (s: string, t = NOW) => signHandoffRequest(SECRET, "GET", s, t);

describe("autocurb-handoff transport", () => {
  it("serves a validated payload to a correctly signed request", async () => {
    const { d } = deps();
    const r = await handleAutocurbHandoff("GET", await sign(search()), search(), d);
    expect(r.status).toBe(200);
    expect(r.body.contractVersion).toBe(AUTOCURB_CONTRACT_VERSION);
    expect(validateAutocurbHandoff(r.body as never)).toEqual({ ok: true, problems: [] });
  });

  it("refuses unsigned, tampered, stale and malformed requests before reading the database", async () => {
    const { loadListing, d } = deps();
    expect((await handleAutocurbHandoff("GET", null, search(), d)).body.error).toBe("signature_missing");
    expect((await handleAutocurbHandoff("GET", await sign(search()), search(OTHER_TENANT), d)).body.error).toBe("signature_mismatch");
    expect((await handleAutocurbHandoff("GET", await sign(search(), NOW - 301), search(), d)).body.error).toBe("signature_stale");
    expect((await handleAutocurbHandoff("GET", await sign(search(), NOW + 301), search(), d)).body.error).toBe("signature_stale");
    expect((await handleAutocurbHandoff("GET", "t=abc,v1=zz", search(), d)).body.error).toBe("signature_malformed");
    expect(await verifyHandoffSignature(await sign(search()), "GET", search(), "other-secret", NOW)).toBe("mismatch");
    expect(await verifyHandoffSignature(await sign(search()), "POST", search(), SECRET, NOW)).toBe("mismatch");
    expect(loadListing).not.toHaveBeenCalled();
  });

  it("accepts the edge of the 300 second window", async () => {
    const { d } = deps();
    expect((await handleAutocurbHandoff("GET", await sign(search(), NOW - 300), search(), d)).status).toBe(200);
  });

  it("answers 503 when no secret is configured and 405 for other methods", async () => {
    const { d } = deps();
    expect((await handleAutocurbHandoff("GET", await sign(search()), search(), { ...d, secret: undefined })).status).toBe(503);
    expect((await handleAutocurbHandoff("POST", await sign(search()), search(), d)).status).toBe(405);
  });

  it("answers 503 when the store fails and 400 on bad parameters", async () => {
    const { d } = deps();
    const failing = { ...d, loadListing: async () => ({ row: null, error: true }) };
    expect((await handleAutocurbHandoff("GET", await sign(search()), search(), failing)).status).toBe(503);
    const bad = "?tenant_id=nope&vin=SHORT";
    const r = await handleAutocurbHandoff("GET", await sign(bad), bad, d);
    expect(r.status).toBe(400);
    expect(r.body.problems).toEqual(["tenant_id_invalid", "vin_invalid"]);
  });

  it("returns 404 for another tenant's VIN, and for a loader that ignores the tenant", async () => {
    const { d } = deps();
    const s = search(OTHER_TENANT);
    const r = await handleAutocurbHandoff("GET", await sign(s), s, d);
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toContain(VIN);
    const leaky = { ...d, loadListing: async () => ({ row: row(), error: false }) };
    expect((await handleAutocurbHandoff("GET", await sign(s), s, leaky)).status).toBe(404);
  });

  it("sends nothing partial when the assembled payload fails validation", async () => {
    const { d } = deps();
    const assemble = (r: HandoffListingRow, n: number) => ({ ...assembleHandoffParts(r, n), suggested_offer: 39000 }) as never;
    const r = await handleAutocurbHandoff("GET", await sign(search()), search(), { ...d, assemble });
    expect(r.status).toBe(422);
    expect(r.body.error).toBe("contract_violation");
    expect(r.body.problems).toContain("acquisition_or_uninferable_key_suggested_offer");
    expect(r.body.identity).toBeUndefined();
    expect(r.body.vin).toBeUndefined();
  });
});

describe("assembleHandoffParts honesty", () => {
  const parts = assembleHandoffParts(row(), NOW * 1000);

  it("maps only what the row stores", () => {
    expect(parts.vin).toBe(VIN);
    expect(parts.identity).toMatchObject({ year: 2022, make: "Honda", model: "Civic", trim: "EX", mileage: 31200, factoryVerified: false });
    expect(parts.mileage).toMatchObject({ current: 31200, authority: "provider_listing", chronologyConsistent: true });
    expect(parts.vinHistory.episodes).toHaveLength(2);
    expect(parts.vinHistory.relistedCount).toBe(1);
    expect(parts.mds).toMatchObject({ days: 38, checkedAt: "2026-12-05T00:00:00Z" });
    expect(parts.salesStats).toMatchObject({ inferredSoldCount: 12, medianLastAdvertisedPrice: 22100, medianDaysToSell: 31, wording: "inferred_sold" });
  });

  it("states unknown for sections AutoLabels stores no data for", () => {
    expect(parts.titleOdometer.state).toBe("NOT_VERIFIED");
    expect(parts.titleOdometer.freshness.state).toBe("unknown");
    expect(parts.condition).toMatchObject({ state: "unknown", source: "none" });
    expect(parts.provenance).toMatchObject({ designation: "unknown", source: "none", soldHere: null });
    expect(parts.reconEstimate).toMatchObject({ state: "none", source: "none", estimatedCents: null });
    expect(parts.recall.vinState).toBe("UNKNOWN");
    expect(parts.marketValue).toMatchObject({ estimatedValue: null, confidence: "unavailable", publishable: false });
    expect(parts.marketValue.signals[0]).toMatchObject({ key: "provider_estimate", used: false });
  });

  it("never invents a value for an empty row", () => {
    const empty = assembleHandoffParts({ vin: VIN, tenant_id: TENANT }, NOW * 1000);
    const h = buildAutocurbHandoff(empty, { generatedAt: "2026-12-06T00:00:00Z" });
    expect(validateAutocurbHandoff(h)).toEqual({ ok: true, problems: [] });
    expect(empty.mileage).toMatchObject({ current: null, authority: "unknown", source: null });
    expect(empty.vinHistory.freshness.state).toBe("unknown");
    expect(empty.marketValue.signals).toEqual([]);
    expect(empty.salesStats.inferredSoldCount).toBeNull();
  });

  it("drops make-wide sold figures and carries no forbidden key", () => {
    const wide = assembleHandoffParts(row({ market_meta: { sold_stats: { count: 50, price_median: 1, dom_median: 2, scope: "make_state" } } }), NOW * 1000);
    expect(wide.salesStats.inferredSoldCount).toBeNull();
    const text = JSON.stringify(parts).toLowerCase();
    for (const k of ["suggested_offer", "max_acquisition", "owner_count", "accident_count", "mc_raw", "tenant_id"]) expect(text).not.toContain(`"${k}"`);
  });
});
