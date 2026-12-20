import { describe, expect, it } from "vitest";
import { isSignedOrDealPaper } from "./dealPaper";

describe("isSignedOrDealPaper", () => {
  it("keeps deal and signed paper off a public read", () => {
    for (const t of ["purchase_agreement", "buyers_order", "retail_installment", "credit_application", "finance_contract", "addendum_signed", "disclosure"]) {
      expect(isSignedOrDealPaper(t)).toBe(true);
    }
  });

  it("leaves pre-sale and ownership records public", () => {
    for (const t of ["window_sticker", "carfax", "manufacturer_warranty", "extended_warranty", "maintenance_records", "inspection_checklist", "", null, undefined]) {
      expect(isSignedOrDealPaper(t)).toBe(false);
    }
  });
});

describe("agreement with the market pass document list", () => {
  it("drops exactly the records this rule drops", async () => {
    const { collectDocumentLinks } = await import("@/lib/marketPass/pageView");
    const types = ["purchase_agreement", "buyers_order", "retail_installment", "addendum_signed", "credit_application", "carfax", "manufacturer_warranty", "maintenance_records", "inspection_checklist"];
    const listing = { documents: types.map((type) => ({ type, name: type, url: `https://x/${type}.pdf` })) };
    const kept = collectDocumentLinks(listing as never, {} as never)
      .filter((l) => l.key.startsWith("stored:"))
      .map((l) => l.key.split(":")[1]);
    expect(kept).toEqual(types.filter((t) => !isSignedOrDealPaper(t)));
  });
});
