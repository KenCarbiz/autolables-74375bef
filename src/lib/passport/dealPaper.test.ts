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

describe("public listing projection", () => {
  const documents = [
    { type: "purchase_agreement", name: "Purchase Agreement", url: "https://x/p.pdf" },
    { type: "retail_installment", name: "Retail Installment Contract", url: "https://x/r.pdf" },
    { type: "addendum_signed", name: "Signed Addendum", url: "https://x/s.pdf" },
    { type: "manufacturer_warranty", name: "Manufacturer Warranty", url: "https://x/w.pdf" },
    { type: "window_sticker", name: "Window Sticker", url: "https://x/m.pdf" },
  ];

  it("never ships signed or deal paper to a shopper or a sister-app feed", async () => {
    const { projectPublicListing } = await import("../../../supabase/functions/_shared/publicListingProjection.ts");
    for (const opts of [undefined, { forFeed: true }]) {
      const out = projectPublicListing({ vin: "1HGCM82633A004352", documents }, opts) as { documents?: { type: string }[] };
      expect((out.documents ?? []).map((d) => d.type)).toEqual(["manufacturer_warranty", "window_sticker"]);
    }
  });
});
