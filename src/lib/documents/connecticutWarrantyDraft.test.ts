import { describe, expect, it } from "vitest";
import { canMarkConnecticutK208AsIs } from "./connecticutWarrantyDraft";

describe("K-208 As-Is calendar eligibility", () => {
  it("rolls at Connecticut midnight, not UTC midnight", () => {
    expect(canMarkConnecticutK208AsIs(2017, new Date("2027-01-01T04:59:59Z"))).toBe(false);
    expect(canMarkConnecticutK208AsIs(2017, new Date("2027-01-01T05:00:00Z"))).toBe(true);
    expect(canMarkConnecticutK208AsIs(2018, new Date("2027-01-01T05:00:00Z"))).toBe(false);
  });
  it("fails closed when the model year cannot be verified", () => {
    for (const year of [null, "", "MY2016", "2016x", 9999]) {
      expect(canMarkConnecticutK208AsIs(year, new Date("2027-01-01T05:00:00Z"))).toBe(false);
    }
  });
});
