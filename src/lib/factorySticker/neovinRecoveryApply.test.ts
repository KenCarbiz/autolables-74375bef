import { afterEach, describe, expect, it, vi } from "vitest";
import { applyListing } from "../../../scripts/neovin-recovery/apply.ts";
import { fakeAdmin } from "./__fixtures__/fakeAdmin.ts";
import { NEOVIN_PARSER_VERSION } from "../../../supabase/functions/_shared/neovinExtract.ts";
import { LISTING_ID, OTHER_TENANT, QX80_OLD_SHEET, QX80_SNAPSHOT_CA, QX80_SNAPSHOT_US, QX80_VIN, TENANT } from "./__fixtures__/neovinRecovery.ts";

type Row = Record<string, unknown>;
const NOW = "2026-12-02T01:00:00.000Z";

afterEach(() => vi.unstubAllGlobals());

const world = (mc: Row) => ({
  vehicle_listings: [{ id: LISTING_ID, tenant_id: TENANT, vin: QX80_VIN, condition: "new", updated_at: "2026-12-01T21:34:00Z", mc_attributes: mc }],
  neovin_snapshots: [QX80_SNAPSHOT_CA, QX80_SNAPSHOT_US] as Row[],
});

describe("recovery apply (one listing)", () => {
  it("writes the planned sheet once, conditional on updated_at, and a rerun is a no-op", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const db = world({ build_sheet: QX80_OLD_SHEET, feed_note: "kept" });
    const admin = fakeAdmin(db);
    const first = await applyListing(admin, TENANT, { ...db.vehicle_listings[0] }, NOW);
    expect(first).toEqual({ outcome: "rebuilt", detail: "snap-us-0906" });
    const update = admin.log.find((o) => o.op === "update")!;
    expect(update.filters).toEqual([["eq", "id", LISTING_ID], ["eq", "tenant_id", TENANT], ["eq", "updated_at", "2026-12-01T21:34:00Z"]]);
    const mc = db.vehicle_listings[0].mc_attributes as Row;
    expect(mc).toMatchObject({ feed_note: "kept", build_sheet: { parser_version: NEOVIN_PARSER_VERSION }, specs_last_outcome: { code: "rebuilt_from_snapshot", at: NOW } });

    const again = await applyListing(admin, TENANT, { ...db.vehicle_listings[0] }, NOW);
    expect(again.outcome).toBe("kept");
    expect(admin.log.filter((o) => o.op === "update")).toHaveLength(1);
    expect(new Set(admin.log.map((o) => o.table))).toEqual(new Set(["neovin_snapshots", "vehicle_listings"]));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a listing changed since it was read is left alone and reported as a conflict", async () => {
    const db = world({ build_sheet: QX80_OLD_SHEET });
    const admin = fakeAdmin(db);
    const stale = { ...db.vehicle_listings[0], updated_at: "2026-11-01T00:00:00Z" };
    expect((await applyListing(admin, TENANT, stale, NOW)).outcome).toBe("conflict");
    expect((db.vehicle_listings[0].mc_attributes as Row).build_sheet).toEqual(QX80_OLD_SHEET);
  });

  it("refuses a listing of another tenant", async () => {
    const db = world({ build_sheet: QX80_OLD_SHEET });
    const admin = fakeAdmin(db);
    expect((await applyListing(admin, OTHER_TENANT, db.vehicle_listings[0], NOW)).outcome).toBe("blocked");
    expect(admin.log).toHaveLength(0);
  });
});
