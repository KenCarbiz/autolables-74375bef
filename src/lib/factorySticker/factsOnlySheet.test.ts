import { describe, expect, it } from "vitest";
import { autoFetchDecision, isUsableBuildSheet } from "./autoGeneration";
import { hasStickerSourceData, MAX_SPEC_ATTEMPTS, shouldDecodeVin } from "./sourceData";
import { structuredSheet } from "../../../supabase/functions/_shared/neovinSheet";
import { FACTS_ONLY, QX80_PARTIAL_BUILD_SPECS } from "../../../supabase/functions/_shared/__fixtures__/neovinResponses";

// A facts-only sheet keeps warranty, colors and ratings from a response that
// carried no equipment and no factory pricing. It is worth keeping and is not
// a decoded build: no sticker is generated from it and the VIN is asked again
// while attempts remain.
const factsOnly = structuredSheet(FACTS_ONLY)!;
const full = structuredSheet(QX80_PARTIAL_BUILD_SPECS)!;

describe("a facts-only sheet is neither usable nor already decoded", () => {
  it("is marked sticker_sufficient: false by the parser and rejected as a sticker source", () => {
    expect(factsOnly.sticker_sufficient).toBe(false);
    expect(isUsableBuildSheet(factsOnly)).toBe(false);
    expect(isUsableBuildSheet(full)).toBe(true);
    expect(hasStickerSourceData({ build_sheet: factsOnly })).toBe(false);
    expect(hasStickerSourceData({ build_sheet: full })).toBe(true);
  });

  it("asks again while attempts remain, then stops at the cap", () => {
    expect(shouldDecodeVin({ build_sheet: factsOnly })).toEqual({ decode: true, reason: "facts_only_sheet", attempts: 0 });
    expect(shouldDecodeVin({ build_sheet: factsOnly, specs_attempts: MAX_SPEC_ATTEMPTS }))
      .toEqual({ decode: false, reason: "attempt_cap_reached", attempts: MAX_SPEC_ATTEMPTS });
    expect(shouldDecodeVin({ build_sheet: full }).reason).toBe("already_decoded");
  });

  it("does not stop the automatic decode the way a usable sheet does", () => {
    expect(autoFetchDecision({ build_sheet: factsOnly }, Date.now())).toEqual({ fetch: true, reason: "no_usable_build_sheet" });
    expect(autoFetchDecision({ build_sheet: full }, Date.now())).toEqual({ fetch: false, reason: "usable_sheet_saved" });
  });

  it("legacy sheets without the flag keep their old meaning", () => {
    const legacy = { packages: [{ name: "Essential Package", contents: [] }], options: [], generic: false };
    expect(isUsableBuildSheet(legacy)).toBe(true);
    expect(shouldDecodeVin({ build_sheet: legacy }).decode).toBe(false);
  });
});
