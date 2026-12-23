import { describe, expect, it } from "vitest";
import { instantStickerAccess } from "./access";
import { INSTANT_STICKER_FLAGS, instantVinLookupsOn } from "./flags";

const allowed = { featureEnabled: true, rooftopPermitted: true, autolabelsStatus: "active", canCreateDocuments: true } as const;

describe("instantStickerAccess", () => {
  it("allows a dealership with a standalone AutoLabels subscription", () => {
    expect(instantStickerAccess(allowed)).toEqual({ denial: null });
    expect(instantStickerAccess({ ...allowed, autolabelsStatus: "trial" })).toEqual({ denial: null });
  });

  it("refuses when AutoLabels is missing, cancelled, paused or past due", () => {
    for (const autolabelsStatus of [null, "canceled", "paused", "past_due"]) {
      expect(instantStickerAccess({ ...allowed, autolabelsStatus })).toEqual({ denial: "no_entitlement" });
    }
  });

  it("refuses a rooftop known not to be permitted, and leaves an unknown one to instant-vin", () => {
    expect(instantStickerAccess({ ...allowed, rooftopPermitted: false })).toEqual({ denial: "rooftop_not_permitted" });
    expect(instantStickerAccess({ ...allowed, rooftopPermitted: null })).toEqual({ denial: null });
  });

  it("refuses a role that cannot create documents", () => {
    expect(instantStickerAccess({ ...allowed, canCreateDocuments: false })).toEqual({ denial: "no_capability" });
  });

  it("is off before anything else is considered", () => {
    expect(instantStickerAccess({ ...allowed, featureEnabled: false })).toEqual({ denial: "feature_off" });
  });

  it("ships with both production switches off", () => {
    expect(INSTANT_STICKER_FLAGS).toEqual({ enabled: false, liveProvider: false });
  });
});

describe("instantVinLookupsOn", () => {
  it("is off in this build, so publishing the frontend starts no lookup from /scan or /instant-sticker", () => {
    expect(instantVinLookupsOn()).toBe(false);
  });

  it("needs both the screen and live lookups on", () => {
    expect(instantVinLookupsOn({ enabled: true, liveProvider: true })).toBe(true);
    expect(instantVinLookupsOn({ enabled: true, liveProvider: false })).toBe(false);
    expect(instantVinLookupsOn({ enabled: false, liveProvider: true })).toBe(false);
  });
});
