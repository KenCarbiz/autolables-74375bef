import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { instantStickerAccess, mayRepurchaseLookup } from "./access";
import { dealerRoleCapabilityMap, hasDealerCapability } from "@/lib/permissions/dealerRoleCapabilities";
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

  it("ships with both production switches on (owner decision 2026-12-23)", () => {
    expect(INSTANT_STICKER_FLAGS).toEqual({ enabled: true, liveProvider: true });
  });
});

describe("instantVinLookupsOn", () => {
  it("is on in this build: /scan and /instant-sticker may ask instant-vin, which still decides every request", () => {
    expect(instantVinLookupsOn()).toBe(true);
  });

  it("needs both the screen and live lookups on", () => {
    expect(instantVinLookupsOn({ enabled: true, liveProvider: true })).toBe(true);
    expect(instantVinLookupsOn({ enabled: true, liveProvider: false })).toBe(false);
    expect(instantVinLookupsOn({ enabled: false, liveProvider: true })).toBe(false);
  });
});

describe("mayRepurchaseLookup (COR2-07)", () => {
  // The server's own list, read from its source so a change there fails here.
  const listed = /INSTANT_VIN_REPURCHASE_ROLES: readonly string\[\] = \[([^\]]+)\]/.exec(readFileSync("supabase/functions/instant-vin/service.ts", "utf8"));
  const SERVER_REPURCHASE_ROLES = (listed?.[1] ?? "").split(",").map((r) => r.trim().replace(/"/g, "")).filter(Boolean);

  it("reads the server's list", () => {
    expect(SERVER_REPURCHASE_ROLES).toEqual(["owner", "general_manager", "gsm", "admin", "manager", "sales_manager", "used_car_manager", "inventory_manager"]);
  });

  it("offers a confirmed repurchase to exactly the roles the server lets confirm one", () => {
    const roles = [...Object.keys(dealerRoleCapabilityMap), "staff", "sales", "viewer", "", "unknown_role", "OWNER", " Sales_Manager "];
    for (const role of roles) {
      expect(mayRepurchaseLookup(role), role).toBe(SERVER_REPURCHASE_ROLES.includes(role.trim().toLowerCase()));
    }
    expect(mayRepurchaseLookup(null)).toBe(false);
    expect(mayRepurchaseLookup(undefined)).toBe(false);
  });

  it("does not offer it to roles that may look a VIN up but not buy it twice", () => {
    for (const role of ["salesperson", "staff", "sales", "office", "finance", "compliance"]) {
      expect(hasDealerCapability(role, "can_create_documents"), role).toBe(true);
      expect(mayRepurchaseLookup(role), role).toBe(false);
    }
  });
});
