import { describe, expect, it } from "vitest";
import {
  LEGACY_OPTION, MAX_COMPARE, SHAPES, initialDraft, isDirty, parseBrandingState, retiredChoice, saveErrorKind,
  shownChoice, toggleCompare, variantsForShape, type BrandingState,
} from "./marketpassBranding";

const state = (over: Partial<BrandingState> = {}): BrandingState => ({
  tenantId: "t1", overrideId: null, overrideRevision: 0, systemId: null, systemRevision: 0,
  effectiveId: LEGACY_OPTION.id, source: "legacy", canEditDealership: true, canEditSystem: false, ...over,
});

describe("MarketPASS Branding admin model", () => {
  it("lists every design once, grouped by shape in the catalog's style order", () => {
    const all = SHAPES.flatMap((s) => variantsForShape(s).map((v) => v.id));
    expect(all).toHaveLength(25);
    expect(new Set(all).size).toBe(25);
    expect(variantsForShape("vertical").map((v) => v.style)).toEqual(
      ["OEM Style", "OEM Style", "Modern", "Modern", "National Brand Focus", "National Brand Focus", "Dealership Spotlight", "Clean & Minimal"]);
  });

  it("parses the server read and refuses a malformed one", () => {
    expect(parseBrandingState({ tenant_id: "t", override_id: "s-oem", override_revision: 3, system_id: null, effective_id: "s-oem", source: "dealership", can_edit_dealership: true }))
      .toMatchObject({ overrideId: "s-oem", overrideRevision: 3, source: "dealership", canEditSystem: false });
    expect(parseBrandingState(null)).toBeNull();
    expect(parseBrandingState({ override_id: "s-oem" })).toBeNull();
  });

  it("keeps the staged choice across shape filters and shows inheritance on reset", () => {
    const s = state({ overrideId: "s-oem", systemId: "w-oem-board" });
    let d = initialDraft(s);
    expect(d.shape).toBe("square");
    d = { ...d, pending: "v-oem-admin" };
    d = { ...d, shape: "wide" };
    expect(shownChoice(s, d)).toBe("v-oem-admin");
    expect(isDirty(s, d)).toBe(true);
    d = { ...d, pending: null };
    expect(shownChoice(s, d)).toBe("w-oem-board");
    expect(isDirty(s, { ...d, pending: "s-oem" })).toBe(false);
  });

  it("compares at most three designs", () => {
    let c: string[] = [];
    for (const id of ["v-oem-admin", "s-oem", "w-oem-board"]) c = toggleCompare(c, id).compare;
    expect(toggleCompare(c, "s-dealer")).toEqual({ compare: c, refused: true });
    expect(toggleCompare(c, "s-oem").compare).toHaveLength(MAX_COMPARE - 1);
  });

  it("names a retired saved id instead of swapping it", () => {
    expect(retiredChoice(state({ overrideId: "v-gone" }))).toBe("v-gone");
    expect(retiredChoice(state({ overrideId: LEGACY_OPTION.id }))).toBeNull();
  });

  it("classifies server refusals", () => {
    expect(saveErrorKind({ code: "40001", message: "stale_revision" })).toBe("stale");
    expect(saveErrorKind({ code: "42501", message: "not authorized" })).toBe("forbidden");
    expect(saveErrorKind({ message: 'violates check constraint "marketpass_branding_variant_known"' })).toBe("unknown_design");
    expect(saveErrorKind({ code: "PGRST202", message: "Could not find the function" })).toBe("missing_backend");
  });
});
