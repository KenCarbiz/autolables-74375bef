import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodedFactsFrom, diffSheets, isStaleSheet, planRecovery, rebuildFromSnapshot, recoverListingFromSnapshots,
  selectSnapshot, type SnapshotRow,
} from "../../../supabase/functions/_shared/neovinRecovery.ts";
import { NEOVIN_PARSER_VERSION } from "../../../supabase/functions/_shared/neovinExtract.ts";
import { structuredSheet } from "../../../supabase/functions/_shared/neovinSheet.ts";
import { isUsableBuildSheet } from "../../../supabase/functions/_shared/factorySticker/lib/autoGeneration.ts";
import { fakeAdmin } from "./__fixtures__/fakeAdmin.ts";
import { FACTS_ONLY, QX80_PARTIAL_BUILD_SPECS } from "../../../supabase/functions/_shared/__fixtures__/neovinResponses.ts";
import {
  LISTING_ID, OTHER_TENANT, QX80_OLD_SHEET, QX80_SNAPSHOT_CA, QX80_SNAPSHOT_US, QX80_VIN, TENANT,
} from "./__fixtures__/neovinRecovery.ts";

const NOW = "2026-12-01T23:00:00.000Z";
const OVERRIDES = { reviewed_by: "user-7", reviewed_at: "2026-11-30T10:00:00Z", notes: "kick plates confirmed on the car", fields: { "options.N10.msrp": 580 } };

afterEach(() => vi.unstubAllGlobals());

describe("isStaleSheet", () => {
  it("names every reason a saved sheet is stale", () => {
    expect(isStaleSheet(null).reasons).toEqual(["missing_sheet"]);
    expect(isStaleSheet(QX80_OLD_SHEET).reasons).toEqual(["missing_parser_version", "missing_source_snapshot"]);
    expect(isStaleSheet({ ...QX80_OLD_SHEET, parser_version: 1, source_snapshot: { id: "s", payload_hash: "h" } }).reasons)
      .toEqual(["older_parser_version"]);
    const current = { ...QX80_OLD_SHEET, parser_version: NEOVIN_PARSER_VERSION, source_snapshot: { id: "snap-us-0906", payload_hash: "not-the-saved-hash" } };
    expect(isStaleSheet(current).stale).toBe(false);
    expect(isStaleSheet(current, [QX80_SNAPSHOT_US]).reasons).toEqual(["payload_hash_mismatch"]);
    expect(isStaleSheet({ ...current, source_snapshot: { id: "snap-us-0906", payload_hash: "hash-us-0906" } }, [QX80_SNAPSHOT_US]).stale).toBe(false);
  });
});

describe("selectSnapshot", () => {
  it("QX80: picks the US record at confidence 95 over the Canadian record, whatever the order or age", () => {
    for (const rows of [[QX80_SNAPSHOT_CA, QX80_SNAPSHOT_US], [QX80_SNAPSHOT_US, QX80_SNAPSHOT_CA]]) {
      const s = selectSnapshot(rows, { vin: QX80_VIN });
      expect(s.chosen?.id).toBe("snap-us-0906");
      expect(s.ranked.map((r) => r.row.id)).toEqual(["snap-us-0906", "snap-ca-0728"]);
      expect(s.reasons).toEqual(["listing_market_assumed_us", "record_market: USA (match) over CA (mismatch)"]);
    }
    // Newer is not better: a Canadian record saved later still loses for a US listing.
    const newerCa = { ...QX80_SNAPSHOT_CA, id: "snap-ca-1130", fetched_at: "2026-11-30T00:00:00Z" };
    expect(selectSnapshot([newerCa, QX80_SNAPSHOT_US], { vin: QX80_VIN, listingCountry: "US" }).chosen?.id).toBe("snap-us-0906");
    expect(selectSnapshot([newerCa, QX80_SNAPSHOT_US], { vin: QX80_VIN, listingCountry: "CA" }).chosen?.id).toBe("snap-ca-1130");
  });

  it("ranks strict over include_generic over the basic decoder, then completeness, then newest, then id", () => {
    const strict = { ...QX80_SNAPSHOT_US, id: "b-strict" };
    const generic = { ...QX80_SNAPSHOT_US, id: "a-generic", endpoint: `${QX80_SNAPSHOT_US.endpoint}&include_generic=true`, fetched_at: "2026-11-01T00:00:00Z" };
    const basic = { ...QX80_SNAPSHOT_US, id: "c-basic", endpoint: `https://api.marketcheck.com/v2/decode/car/${QX80_VIN}/specs`, fetched_at: "2026-11-02T00:00:00Z" };
    expect(selectSnapshot([basic, generic, strict], { vin: QX80_VIN }).ranked.map((r) => r.row.id)).toEqual(["b-strict", "a-generic", "c-basic"]);
    const twinA = { ...QX80_SNAPSHOT_US, id: "z" };
    const twinB = { ...QX80_SNAPSHOT_US, id: "y" };
    expect(selectSnapshot([twinA, twinB], { vin: QX80_VIN }).chosen?.id).toBe("y");
  });

  it("never chooses a response whose payload VIN is another vehicle", () => {
    const wrong = { ...QX80_SNAPSHOT_US, id: "wrong", payload: { ...QX80_PARTIAL_BUILD_SPECS, vin: "5N1AL1FS0SC000001" } };
    const noVin = { ...QX80_SNAPSHOT_US, id: "novin", payload: { ...QX80_PARTIAL_BUILD_SPECS, vin: undefined } };
    const s = selectSnapshot([wrong, noVin, QX80_SNAPSHOT_CA], { vin: QX80_VIN });
    expect(s.chosen?.id).toBe("snap-ca-0728");
    expect(s.excluded.map((e) => e.excluded).sort()).toEqual(["payload_vin_mismatch", "payload_vin_missing"]);
  });
});

describe("rebuildFromSnapshot", () => {
  it("rebuilds with zero network calls, names its source and carries reviewed overrides verbatim", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const r = rebuildFromSnapshot(QX80_SNAPSHOT_US, { previousSheet: { ...QX80_OLD_SHEET, reviewed_overrides: OVERRIDES }, now: NOW });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(isUsableBuildSheet(r.sheet)).toBe(true);
    expect(r.sheet).toMatchObject({
      parser_version: NEOVIN_PARSER_VERSION, request_tier: "neovin_strict", decoded_at: "2026-09-06T14:02:11Z", extracted_at: NOW,
      source_snapshot: {
        id: "snap-us-0906", payload_hash: "hash-us-0906", request_tier: "neovin_strict", fetched_at: "2026-09-06T14:02:11Z",
        capture_status: "legacy_unknown", endpoint: `https://api.marketcheck.com/v2/decode/car/neovin/${QX80_VIN}/specs`,
      },
    });
    expect(r.sheet!.reviewed_overrides).toBe(OVERRIDES);
    expect(r.state).toBe("provider_coverage_incomplete");
    expect(r.decodedFacts).toMatchObject({ source: "neovin", source_snapshot_id: "snap-us-0906", parser_version: NEOVIN_PARSER_VERSION });
    expect(rebuildFromSnapshot({ ...QX80_SNAPSHOT_US, request_tier: "neovin_strict" }).sheet!.source_snapshot).toMatchObject({ capture_status: "stored" });
  });

  it("separates unreadable, unextractable and facts-only responses", () => {
    expect(rebuildFromSnapshot({ id: "x", payload: "not json" }).state).toBe("raw_unreadable");
    const rich = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`unknown_key_${i}`, { nested: i }]));
    expect(rebuildFromSnapshot({ id: "x", payload: rich }).state).toBe("extraction_failed");
    const facts = rebuildFromSnapshot({ id: "x", payload: FACTS_ONLY });
    expect(facts.state).toBe("provider_coverage_incomplete");
    expect(facts.sheet!.sticker_sufficient).toBe(false);
    expect(isUsableBuildSheet(facts.sheet)).toBe(false);
  });

  it("decoded facts keep the decoder's own values and nothing else", () => {
    const f = decodedFactsFrom({ engine: "3.5L V6", transmission_description: "9-Speed Automatic", seating_capacity: 8, city_mpg: "", doors: 4 },
      { snapshotId: "s1", decodedAt: NOW });
    expect(f).toMatchObject({ engine: "3.5L V6", transmission: "9-Speed Automatic", seating_capacity: 8, std_seating: 8, city_mpg: null, doors: 4, source: "neovin", source_snapshot_id: "s1" });
  });
});

describe("planRecovery", () => {
  const listing = (mc: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
    id: LISTING_ID, vin: QX80_VIN, tenant_id: TENANT, condition: "new", updated_at: "2026-12-01T21:34:00Z", mc_attributes: mc, ...over,
  });

  it("QX80: rebuilds the old-parser sheet from the US record and reports what changes", () => {
    const report = planRecovery([listing({ build_sheet: QX80_OLD_SHEET })], { [QX80_VIN]: [QX80_SNAPSHOT_CA, QX80_SNAPSHOT_US] }, { now: NOW });
    expect(report.summary).toMatchObject({ listings: 1, actions: { rebuild: 1, keep: 0, blocked: 0 }, states: { provider_coverage_incomplete: 1 } });
    const p = report.listings[0];
    expect(p).toMatchObject({
      action: "rebuild", chosen_snapshot_id: "snap-us-0906", state: "provider_coverage_incomplete",
      stale_reasons: ["missing_parser_version", "missing_source_snapshot"],
      current: { usable: true, parser_version: null, source_snapshot_id: null },
    });
    expect(p.ranking.reasons).toContain("record_market: USA (match) over CA (mismatch)");
    expect(p.ranking.candidates.map((c) => [c.id, c.record_country, c.record_confidence])).toEqual([["snap-us-0906", "USA", 95], ["snap-ca-0728", "CA", 0]]);
    expect(p.diff).toEqual({
      packages: { added: [], removed: [] },
      options: { added: [], removed: [] },
      rerouted: [],
      item_prices_changed: [],
      sections_added: ["warranty", "canonical", "parser_version", "source_snapshot"],
      sections_removed: [],
      standard_categories: { added: ["Comfort & Convenience", "Exterior", "Infotainment"], removed: ["N10", "STANDARD"] },
      key_feature_categories: { added: ["Exterior"], removed: ["STANDARD"] },
    });
    expect(p.price_differences).toEqual([]);
    // The 3,300 the itemization does not explain is reported, not reconciled away.
    expect(p.msrp_reference).toEqual({ total_msrp: 98205, label: "build_specs_msrp", reference_msrp: 101505, gap: 3300 });
    expect(report.summary.with_msrp_reference_gap).toBe(1);
    expect(p.detail).toContain("provider_record_partial");
    expect(p.planned).toBeUndefined();
  });

  it("choosing the Canadian record would have changed the price and the equipment, which the diff shows", () => {
    const fromCa = rebuildFromSnapshot(QX80_SNAPSHOT_CA).sheet;
    const d = diffSheets(QX80_OLD_SHEET, fromCa);
    expect(d.options.removed).toEqual(["E10", "H92", "N10"]);
    expect(d.packages.added).toEqual(["P10"]);
  });

  it("keeps a current sheet, and blocks when nothing saved rebuilds into a usable sheet", () => {
    const current = rebuildFromSnapshot(QX80_SNAPSHOT_US, { now: NOW }).sheet!;
    const r = planRecovery([
      listing({ build_sheet: current }),
      listing({ build_sheet: QX80_OLD_SHEET }, { id: "l-no-raw" }),
      listing({}, { id: "l-facts", vin: FACTS_ONLY.vin }),
    ], { [QX80_VIN]: [QX80_SNAPSHOT_US], [FACTS_ONLY.vin]: [{ id: "f1", tenant_id: TENANT, vin: FACTS_ONLY.vin, payload: FACTS_ONLY }] }, { now: NOW });
    const by = Object.fromEntries(r.listings.map((p) => [p.listing_id, p]));
    expect(by[LISTING_ID]).toMatchObject({ action: "keep", stale_reasons: [] });
    expect(by["l-no-raw"]).toMatchObject({ action: "rebuild" });
    expect(by["l-facts"]).toMatchObject({ action: "blocked", state: "provider_coverage_incomplete", blockers: ["no_usable_rebuild"] });
    const none = planRecovery([listing({ build_sheet: QX80_OLD_SHEET })], {}, { now: NOW }).listings[0];
    expect(none).toMatchObject({ action: "blocked", state: "raw_absent", blockers: ["no_usable_rebuild_kept_current"] });
  });

  it("never reads another tenant's response for the same VIN, however good it looks", () => {
    const foreign = { ...QX80_SNAPSHOT_US, id: "foreign", tenant_id: OTHER_TENANT, fetched_at: "2026-11-30T00:00:00Z" };
    const p = planRecovery([listing({ build_sheet: QX80_OLD_SHEET })], { [QX80_VIN]: [foreign, QX80_SNAPSHOT_CA] }, { now: NOW }).listings[0];
    expect(p.ranking.candidates.map((c) => c.id)).toEqual(["snap-ca-0728"]);
    expect(p.chosen_snapshot_id).not.toBe("foreign");
  });

  it("carries reviewed overrides into the planned sheet verbatim", () => {
    const p = planRecovery([listing({ build_sheet: { ...QX80_OLD_SHEET, reviewed_overrides: OVERRIDES } })],
      { [QX80_VIN]: [QX80_SNAPSHOT_US] }, { now: NOW, includePlanned: true }).listings[0];
    expect(p.planned!.sheet.reviewed_overrides).toEqual(OVERRIDES);
  });

  it("does not replace a sheet whose own response failed to archive with a different saved response", () => {
    const fresh = { ...structuredSheet(QX80_PARTIAL_BUILD_SPECS)!, source_snapshot: { id: null, payload_hash: "unarchived", capture_status: "failed" } };
    const p = planRecovery([listing({ build_sheet: fresh })], { [QX80_VIN]: [QX80_SNAPSHOT_US] }, { now: NOW }).listings[0];
    expect(p).toMatchObject({ action: "blocked", stale_reasons: ["missing_source_snapshot"], blockers: ["no_usable_rebuild_kept_current"] });
  });
});

describe("recoverListingFromSnapshots", () => {
  const world = (sheet: unknown, extraSnapshots: SnapshotRow[] = []) => ({
    vehicle_listings: [{ id: LISTING_ID, tenant_id: TENANT, vin: QX80_VIN, mc_attributes: { build_sheet: sheet, engine: "feed engine" } }],
    neovin_snapshots: [QX80_SNAPSHOT_CA, QX80_SNAPSHOT_US, ...extraSnapshots] as Record<string, unknown>[],
  });
  const run = (admin: ReturnType<typeof fakeAdmin>, mc: Record<string, unknown>) =>
    recoverListingFromSnapshots(admin, { tenantId: TENANT, vehicleId: LISTING_ID, vin: QX80_VIN, mc, now: NOW });

  it("rebuilds a stale sheet from the best saved response, writes decoded facts and verifies the write", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const db = world({ ...QX80_OLD_SHEET, reviewed_overrides: OVERRIDES }, [
      { ...QX80_SNAPSHOT_US, id: "foreign", tenant_id: OTHER_TENANT, payload: { ...QX80_PARTIAL_BUILD_SPECS, msrp: "1" } },
    ]);
    const admin = fakeAdmin(db);
    const r = await run(admin, db.vehicle_listings[0].mc_attributes as Record<string, unknown>);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(r.status).toBe("rebuilt");
    expect(r.evidence).toMatchObject({ snapshot_id: "snap-us-0906", capture_status: "legacy_unknown", parser_version: NEOVIN_PARSER_VERSION, stale_reasons: ["missing_parser_version", "missing_source_snapshot"] });
    const mc = db.vehicle_listings[0].mc_attributes as Record<string, unknown>;
    expect(mc.build_sheet).toMatchObject({ reviewed_overrides: OVERRIDES, pricing: { base_msrp: 94590 } });
    expect(mc.decoded_facts).toMatchObject({ source: "neovin", source_snapshot_id: "snap-us-0906" });
    expect(mc.specs_last_outcome).toMatchObject({ code: "rebuilt_from_snapshot" });
    expect(mc.engine).toBe("feed engine");
    for (const op of admin.log.filter((o) => o.table === "neovin_snapshots" || o.table === "vehicle_listings")) {
      expect(op.filters).toContainEqual(["eq", "tenant_id", TENANT]);
    }
    expect(admin.log.filter((o) => o.table === "neovin_snapshots").every((o) => o.filters.some((f) => f[1] === "vin" && f[2] === QX80_VIN))).toBe(true);
  });

  it("returns a current sheet without reading anything", async () => {
    const current = rebuildFromSnapshot({ ...QX80_SNAPSHOT_US, request_tier: "neovin_strict" }).sheet;
    const admin = fakeAdmin(world(current));
    const r = await run(admin, { build_sheet: current });
    expect(r.status).toBe("current");
    expect(admin.log).toHaveLength(0);
  });

  it("keeps the old usable sheet when the rebuild cannot be written", async () => {
    const db = world(QX80_OLD_SHEET);
    const admin = fakeAdmin(db, { update: () => ({ data: null, error: { message: "write refused" } }) });
    const r = await run(admin, { build_sheet: QX80_OLD_SHEET });
    expect(r.status).toBe("kept_stale");
    expect(r.sheet).toEqual(QX80_OLD_SHEET);
    expect(r.evidence).toMatchObject({ state: "persistence_failed" });
    expect(r.evidence.detail).toContain("write refused");
  });

  it("a missing sheet that cannot be written is a persistence failure", async () => {
    const db = world(null);
    const admin = fakeAdmin(db, { update: () => ({ data: null, error: { message: "write refused" } }) });
    const r = await run(admin, {});
    expect(r).toMatchObject({ status: "persistence_failed", sheet: null });
  });

  it("reads saved responses on a database where request_tier is not migrated yet", async () => {
    const db = world(QX80_OLD_SHEET);
    let first = true;
    const admin = fakeAdmin(db, {
      select: (table, _f, cols) => {
        if (table === "neovin_snapshots" && cols.includes("request_tier") && first) {
          first = false;
          return { data: null, error: { code: "42703", message: "column neovin_snapshots.request_tier does not exist" } };
        }
        return undefined;
      },
    });
    expect((await run(admin, { build_sheet: QX80_OLD_SHEET })).status).toBe("rebuilt");
  });
});
