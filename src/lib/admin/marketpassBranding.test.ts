import { describe, expect, it } from "vitest";
import {
  LEGACY_OPTION, MAX_COMPARE, SHAPES, initialDraft, isDirty, parseBrandingState, retiredChoice, saveErrorKind,
  shownChoice, toggleCompare, variantsForShape, type BrandingState,
  levelView, parseBrandingScopes, pickRooftop, retiredInScopes, scopesFromGroupState, shownAtLevel,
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

describe("MarketPASS Branding levels", () => {
  const raw = {
    tenant_id: "g", system_id: "s-modern", system_revision: 2, group_id: null, group_revision: 0,
    stores: [
      { store_id: "a", name: "Hartford", city: "Hartford", state: "CT", override_id: "w-oem-board", override_revision: 1, effective_id: "w-oem-board", source: "rooftop" },
      { store_id: "b", name: "Wallingford", override_id: null, override_revision: 0, effective_id: "s-modern", source: "system" },
      { name: "no id" },
    ],
    can_edit_rooftop: true, can_edit_group: true, can_edit_system: false,
  };

  it("parses every level and drops a rooftop without an id", () => {
    const s = parseBrandingScopes(raw)!;
    expect(s.stores.map((x) => x.storeId)).toEqual(["a", "b"]);
    expect(s.stores[0]).toMatchObject({ place: "Hartford, CT", overrideId: "w-oem-board", source: "rooftop" });
    expect(s.rooftopsInstalled).toBe(true);
    expect(parseBrandingScopes({ tenant_id: "g" })).toBeNull();
  });

  it("inherits rooftop, then group, then platform default, then the current panel", () => {
    const s = parseBrandingScopes(raw)!;
    expect(levelView(s, "rooftop", "a")).toMatchObject({ saved: "w-oem-board", revision: 1, inheritedFrom: "system", inherited: "s-modern", canEdit: true });
    expect(shownAtLevel(levelView(s, "rooftop", "b"), undefined)).toBe("s-modern");
    const withGroup = { ...s, groupId: "v-oem-admin" };
    expect(levelView(withGroup, "rooftop", "b")).toMatchObject({ saved: null, inherited: "v-oem-admin", inheritedFrom: "group" });
    expect(shownAtLevel(levelView(withGroup, "rooftop", "a"), null)).toBe("v-oem-admin");
    expect(levelView(s, "system", null)).toMatchObject({ saved: "s-modern", inheritedFrom: "legacy", canEdit: false });
    expect(levelView({ ...s, systemId: null }, "group", null)).toMatchObject({ inherited: LEGACY_OPTION.id, inheritedFrom: "legacy" });
    expect(levelView(s, "rooftop", "missing").canEdit).toBe(false);
  });

  it("opens on the rooftop already in use, else the first", () => {
    const s = parseBrandingScopes(raw)!;
    expect(pickRooftop(s.stores, null, "b")).toBe("b");
    expect(pickRooftop(s.stores, "gone")).toBe("a");
    expect(pickRooftop([], "a")).toBeNull();
  });

  it("reads a server without rooftop settings as group and platform levels", () => {
    const s = scopesFromGroupState(state({ overrideId: "v-oem-admin", overrideRevision: 4, canEditDealership: true }));
    expect(s).toMatchObject({ groupId: "v-oem-admin", groupRevision: 4, stores: [], rooftopsInstalled: false, canEditRooftop: false });
    expect(retiredInScopes({ ...s, stores: [{ storeId: "a", name: "x", place: null, overrideId: "v-gone", overrideRevision: 1, effectiveId: "v-gone", source: "rooftop" }] })).toBe("v-gone");
  });
});
