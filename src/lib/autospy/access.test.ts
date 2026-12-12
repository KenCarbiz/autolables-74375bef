import { describe, expect, it } from "vitest";
import { capabilitiesFor, decideAccess, isAutospyEligibleListing, isAutospyNewCondition, type AccessInput, type EntitlementRecord } from "./access";
import { NO_CAPABILITIES } from "./contracts";

const NOW = new Date("2026-12-09T12:00:00Z");
const ent = (over: Partial<EntitlementRecord> = {}): EntitlementRecord => ({
  tenantId: "t1", rooftopId: "store-1", oem: "INFINITI", plan: "autospy", status: "active",
  paidThrough: "2027-01-09T00:00:00Z", cancelAtPeriodEnd: false, source: "billing", ...over,
});
const input = (over: Partial<AccessInput> = {}): AccessInput => ({
  now: NOW, releaseEnabled: true, tenantId: "t1", rooftopId: "store-1", tenantRooftopIds: ["store-1", "store-2"],
  memberRole: "sales_manager", entitlements: [ent()], ...over,
});

describe("decideAccess", () => {
  it("grants a live paid entitlement for the exact rooftop", () => {
    expect(decideAccess(input())).toMatchObject({ kind: "granted", plan: "autospy", oems: ["INFINITI"] });
  });
  it("is absent with no entitlement row (unpaid dealer)", () => {
    expect(decideAccess(input({ entitlements: [] }))).toEqual({ kind: "absent", reason: "no_entitlement" });
  });
  it("is absent while the release switch is off, even when paid", () => {
    expect(decideAccess(input({ releaseEnabled: false }))).toEqual({ kind: "absent", reason: "release_off" });
  });
  it("fails closed when the entitlement or membership read failed", () => {
    expect(decideAccess(input({ entitlements: null }))).toEqual({ kind: "absent", reason: "lookup_failed" });
    expect(decideAccess(input({ memberLookupFailed: true }))).toEqual({ kind: "absent", reason: "lookup_failed" });
  });
  it("does not let a paid store grant an unpaid sibling store", () => {
    expect(decideAccess(input({ rooftopId: "store-2" })).kind).toBe("absent");
  });
  it("refuses a rooftop that is not the tenant's", () => {
    expect(decideAccess(input({ rooftopId: "other", entitlements: [ent({ rooftopId: "other" })] }))).toEqual({ kind: "absent", reason: "rooftop_not_in_tenant" });
  });
  it("refuses another tenant's row", () => {
    expect(decideAccess(input({ entitlements: [ent({ tenantId: "t2" })] })).kind).toBe("absent");
  });
  it("refuses non-members", () => {
    expect(decideAccess(input({ memberRole: null }))).toEqual({ kind: "absent", reason: "not_member" });
  });
  it.each([
    ["pending_payment", "pending_payment"],
    ["past_due", "past_due"],
    ["revoked", "revoked"],
    ["expired", "expired"],
  ] as const)("status %s is absent", (status, reason) => {
    expect(decideAccess(input({ entitlements: [ent({ status })] }))).toEqual({ kind: "absent", reason });
  });
  it("needs a verified paid-through date; no trial or grace", () => {
    expect(decideAccess(input({ entitlements: [ent({ paidThrough: null })] }))).toEqual({ kind: "absent", reason: "no_paid_period" });
    expect(decideAccess(input({ entitlements: [ent({ paidThrough: "2026-12-09T11:59:59Z" })] }))).toEqual({ kind: "absent", reason: "expired" });
    expect(decideAccess(input({ entitlements: [ent({ paidThrough: "2026-12-09T12:00:00Z" })] })).kind).toBe("absent");
  });
  it("keeps a cancel-at-period-end subscription live through its paid-through instant only", () => {
    const canceled = ent({ status: "canceled", cancelAtPeriodEnd: true, paidThrough: "2026-12-20T00:00:00Z" });
    expect(decideAccess(input({ entitlements: [canceled] })).kind).toBe("granted");
    expect(decideAccess(input({ now: new Date("2026-12-20T00:00:01Z"), entitlements: [canceled] })).kind).toBe("absent");
    expect(decideAccess(input({ entitlements: [ent({ status: "canceled", cancelAtPeriodEnd: false })] })).kind).toBe("absent");
  });
  it("reports the higher plan when both are live", () => {
    const d = decideAccess(input({ entitlements: [ent(), ent({ oem: "NISSAN", plan: "autospy_premium" })] }));
    expect(d).toMatchObject({ kind: "granted", plan: "autospy_premium", oems: ["INFINITI", "NISSAN"] });
  });
});

describe("capabilitiesFor", () => {
  const granted = decideAccess(input());
  it("gives nothing when access is absent, whatever the role", () => {
    expect(capabilitiesFor({ kind: "absent", reason: "no_entitlement" }, "owner", false)).toEqual(NO_CAPABILITIES);
  });
  it("gives a manager management and reports", () => {
    expect(capabilitiesFor(granted, "sales_manager", true)).toMatchObject({ available: true, setupRequired: true, canManageCompetitors: true, canViewReports: true, canManageTerritory: false });
  });
  it("gives a salesperson comparisons only", () => {
    expect(capabilitiesFor(granted, "salesperson", false)).toMatchObject({ available: true, canViewComparisons: true, canViewReports: false, canManageCompetitors: false, canRequestReview: true });
  });
  it("gives roles outside the list nothing", () => {
    expect(capabilitiesFor(granted, "third_party_vendor", false)).toEqual(NO_CAPABILITIES);
    expect(capabilitiesFor(granted, "technician", false)).toEqual(NO_CAPABILITIES);
    expect(capabilitiesFor(granted, undefined, false)).toEqual(NO_CAPABILITIES);
  });
  it("offers territory management only on Premium", () => {
    const premium = decideAccess(input({ entitlements: [ent({ plan: "autospy_premium" })] }));
    expect(capabilitiesFor(premium, "owner", false).canManageTerritory).toBe(true);
    expect(capabilitiesFor(granted, "owner", false).canManageTerritory).toBe(false);
  });
});

describe("new-vehicle eligibility", () => {
  it.each(["new", "New", " NEW "])("%s is new", (c) => expect(isAutospyNewCondition(c)).toBe(true));
  it.each(["used", "CPO", "Certified", "demo", "loaner", "New Demo", "", null, undefined])("%s is not", (c) => expect(isAutospyNewCondition(c)).toBe(false));
  it("drops sold and archived own listings", () => {
    expect(isAutospyEligibleListing({ condition: "new" })).toBe(true);
    expect(isAutospyEligibleListing({ condition: "new", archived: true })).toBe(false);
    expect(isAutospyEligibleListing({ condition: "new", status: "sold" })).toBe(false);
  });
});
