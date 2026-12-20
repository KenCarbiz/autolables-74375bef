import { describe, expect, it } from "vitest";
import { rooftopAddressLine, tenantRooftops } from "./rooftops";

const T = "3f0f97f5-4151-4e32-88ef-e2d6fc5a3142";
const hartford = { id: "45cdc1e0-7e88-4b44-9d07-27369d74ab21", display_name: "Harte INFINITI", street: "150 Weston St", city: "Hartford", state: "CT", zip: "06120", status: "active" };

describe("tenantRooftops", () => {
  it("uses each active physical store as its own rooftop", () => {
    const r = tenantRooftops(T, [hartford, { ...hartford, id: "e400e636-0909-4b36-822e-caa2b5ae7381", display_name: "George Harte INFINITI" }, { ...hartford, id: "closed", status: "inactive" }], [{ id: "profile-store" }]);
    expect(r.map((x) => x.id)).toEqual([hartford.id, "e400e636-0909-4b36-822e-caa2b5ae7381"]);
    expect(r[0]).toMatchObject({ name: "Harte INFINITI", zip: "06120", source: "dealer_store", point: null });
    expect(r.map((x) => x.id)).not.toContain(T);
    expect(rooftopAddressLine(r[0])).toBe("150 Weston St, Hartford, CT 06120");
  });
  it("falls back to the profile, then to one tenant rooftop", () => {
    expect(tenantRooftops(T, [], [{ slug: "a", name: "A", lat: 41.7, lng: -72.6, zip: "06103-1234" }, {}])).toEqual([
      { id: "a", name: "A", street: null, city: null, state: null, zip: "06103", point: { lat: 41.7, lng: -72.6 }, source: "profile" },
      { id: "store-1", name: null, street: null, city: null, state: null, zip: null, point: null, source: "profile" },
    ]);
    expect(tenantRooftops(T, [{ ...hartford, status: "inactive" }], null).map((x) => [x.id, x.source])).toEqual([[T, "tenant"]]);
    expect(tenantRooftops(T, null, undefined)[0].source).toBe("tenant");
  });
  it("never invents a location", () => {
    expect(tenantRooftops(T, [], [{ id: "x", lat: 0, lng: 0 }])[0].point).toBeNull();
    expect(tenantRooftops(T, [], [{ id: "x", lat: "abc", lng: 2 }])[0].point).toBeNull();
  });
});
