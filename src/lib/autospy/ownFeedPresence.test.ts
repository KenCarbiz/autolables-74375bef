import { describe, expect, it } from "vitest";
import { feedHeldListingIds } from "./own";
import { readFileSync } from "node:fs";

describe("feedHeldListingIds", () => {
  it("holds a listing whose every feed row is not present", () => {
    const held = feedHeldListingIds([
      { listing_id: "retired", presence: "retirement_review" },
      { listing_id: "live", presence: "present" },
      { listing_id: "moved", presence: "missing" },
      { listing_id: "moved", presence: "retired" },
    ]);
    expect([...held].sort()).toEqual(["moved", "retired"]);
  });
  it("keeps a listing that has any present row, and ignores rows without a listing", () => {
    const held = feedHeldListingIds([
      { listing_id: "dup", presence: "retirement_review" },
      { listing_id: "dup", presence: "present" },
      { listing_id: null, presence: "retirement_review" },
    ]);
    expect(held.size).toBe(0);
  });
  it("is applied by every V1 own-inventory read that ranks or shows stock", () => {
    for (const f of ["supabase/functions/autospy-jobs/collectJob.ts", "supabase/functions/autospy/ops.ts", "supabase/functions/autospy/staffProjection.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).toMatch(/from\("store_inventory"\)\.select\(FEED_PRESENCE_COLUMNS\)/);
      expect(src, f).toMatch(/!held\.has\(/);
    }
  });
});
