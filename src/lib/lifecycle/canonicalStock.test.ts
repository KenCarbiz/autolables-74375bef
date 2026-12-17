import { describe, expect, it } from "vitest";
import { canonicalStockNumber, stockMissingReason } from "./canonicalStock";

describe("canonicalStockNumber", () => {
  it("prefers the rooftop vehicle file stock that Inventory shows", () => {
    expect(canonicalStockNumber({ fileStock: "4664N", listingStock: null, marketStock: "X1" })).toBe("4664N");
  });
  it("falls back to the listing then the market feed", () => {
    expect(canonicalStockNumber({ fileStock: "  ", listingStock: "L9" })).toBe("L9");
    expect(canonicalStockNumber({ marketStock: "M2" })).toBe("M2");
  });
  it("returns null only when every source is empty", () => {
    expect(canonicalStockNumber({})).toBeNull();
  });
});

describe("stockMissingReason", () => {
  it("explains a true missing stock and a missing VIN separately", () => {
    expect(stockMissingReason(null, "1N4BL4CV0RN000001")).toMatch(/No stock number is recorded/);
    expect(stockMissingReason("4664N", "")).toMatch(/no VIN/);
    expect(stockMissingReason("4664N", "1N4BL4CV0RN000001")).toBeNull();
  });
});
