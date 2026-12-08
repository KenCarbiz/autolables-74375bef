import { describe, expect, it } from "vitest";
import {
  clampRefreshLimit, rendererIsOlder, selectPublishedRefreshWorklist,
  type RefreshListingRow, type RefreshRecordRow,
} from "./publishedRefresh";

const rec = (over: Partial<RefreshRecordRow>): RefreshRecordRow => ({
  vehicle_id: "v1", tenant_id: "t1", vin: "VIN1", generation_status: "PUBLISHED",
  renderer_version: "1.6.0", current_document_id: "d1", updated_at: "2026-12-01T00:00:00Z", ...over,
});
const inStock = (id: string): RefreshListingRow => ({ id, status: "published", archived_at: null });

describe("rendererIsOlder", () => {
  it("compares numerically, not as text", () => {
    expect(rendererIsOlder("1.6.0", "1.7.0")).toBe(true);
    expect(rendererIsOlder("1.10.0", "1.7.0")).toBe(false);
    expect(rendererIsOlder("1.7.0", "1.7.0")).toBe(false);
    expect(rendererIsOlder(null, "1.7.0")).toBe(true);
  });
});

describe("clampRefreshLimit", () => {
  it("defaults to 10 and caps at 50", () => {
    expect(clampRefreshLimit(undefined)).toBe(10);
    expect(clampRefreshLimit(0)).toBe(10);
    expect(clampRefreshLimit(500)).toBe(50);
    expect(clampRefreshLimit(7)).toBe(7);
  });
});

describe("selectPublishedRefreshWorklist", () => {
  const opts = { currentRenderer: "1.7.0", limit: 10 };

  it("takes settled stickers on an older renderer", () => {
    const w = selectPublishedRefreshWorklist(
      [rec({}), rec({ vehicle_id: "v2", vin: "VIN2", generation_status: "APPROVED", renderer_version: null })],
      [inStock("v1"), inStock("v2")], opts);
    expect(w.total).toBe(2);
    expect(w.byStatus).toEqual({ PUBLISHED: 1, APPROVED: 1 });
    expect(w.byRenderer).toEqual({ "1.6.0": 1, unknown: 1 });
  });

  it("skips stickers already on the current renderer", () => {
    const w = selectPublishedRefreshWorklist([rec({ renderer_version: "1.7.0" })], [inStock("v1")], opts);
    expect(w.total).toBe(0);
  });

  it("skips archived or missing listings", () => {
    const w = selectPublishedRefreshWorklist(
      [rec({}), rec({ vehicle_id: "v2" }), rec({ vehicle_id: "v3" })],
      [{ id: "v1", status: "archived", archived_at: null }, { id: "v2", status: "published", archived_at: "2026-12-01" }],
      opts);
    expect(w.total).toBe(0);
  });

  it("leaves review drafts alone unless asked", () => {
    const rows = [rec({ generation_status: "REVIEW_REQUIRED" }), rec({ vehicle_id: "v2", generation_status: "REVIEW_REQUIRED", current_document_id: null })];
    const listings = [inStock("v1"), inStock("v2")];
    expect(selectPublishedRefreshWorklist(rows, listings, opts).total).toBe(0);
    const w = selectPublishedRefreshWorklist(rows, listings, { ...opts, includeReview: true });
    expect(w.batch.map((r) => r.vehicle_id)).toEqual(["v1"]);
  });

  it("never selects unfinished or terminal records", () => {
    const rows = ["PENDING_DATA", "FAILED_PERMANENT", "ARCHIVED", "SUPERSEDED", "GENERATING"]
      .map((s, i) => rec({ vehicle_id: `v${i}`, generation_status: s }));
    const w = selectPublishedRefreshWorklist(rows, rows.map((r) => inStock(r.vehicle_id)), opts);
    expect(w.total).toBe(0);
  });

  it("orders oldest first and cuts to the batch size", () => {
    const rows = [
      rec({ vehicle_id: "new", updated_at: "2026-12-07T00:00:00Z" }),
      rec({ vehicle_id: "old", updated_at: "2026-11-01T00:00:00Z" }),
      rec({ vehicle_id: "mid", updated_at: "2026-11-15T00:00:00Z" }),
    ];
    const w = selectPublishedRefreshWorklist(rows, rows.map((r) => inStock(r.vehicle_id)), { ...opts, limit: 2 });
    expect(w.total).toBe(3);
    expect(w.batch.map((r) => r.vehicle_id)).toEqual(["old", "mid"]);
  });
});
