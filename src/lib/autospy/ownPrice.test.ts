import { describe, expect, it } from "vitest";
import { ownPrice, type OwnListingRow } from "./own";

const row = (price: unknown, mc: Record<string, unknown> | null): OwnListingRow =>
  ({ id: "l1", vin: "JN8AZ3DB7V9451165", condition: "new", status: "published", archived_at: null, ymm: "2027 INFINITI QX80", trim: "SPORT", price, doc_fee: null, store_id: null, owning_store_id: null, mc_raw: mc, hero_image_url: null }) as unknown as OwnListingRow;

describe("ownPrice", () => {
  it("ranks on the advertised headline from the syndication feed, not MSRP", () => {
    expect(ownPrice(row(107035, { price: 93876, msrp: 107035 })).advertisedCents).toBe(9387600);
  });
  it("falls back to the listing price when the feed has no price", () => {
    expect(ownPrice(row(107035, { msrp: 107035 })).advertisedCents).toBe(10703500);
    expect(ownPrice(row(107035, null)).advertisedCents).toBe(10703500);
    expect(ownPrice(row(107035, { price: 0 })).advertisedCents).toBe(10703500);
  });
});
