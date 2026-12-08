import { describe, expect, it } from "vitest";
import { policyErrorMessage, toPayload, validatePolicy, type GetReadyPolicy } from "./policyModel";

const base = (): GetReadyPolicy => ({
  configured: false,
  timezone: "America/New_York",
  business_hours: { mon: ["08:00", "18:00"], sat: ["08:00", "14:00"] },
  holidays: ["2026-12-25", "2026-12-25"],
  targets: {
    service: { hours: 48, basis: "calendar" },
    approval: { hours: 4, basis: "business" },
    detail: { hours: 24, basis: "calendar", after: "service_release" },
    vendor: { hours: 72, basis: "calendar" },
  },
  assignees: { service: ["u1"], detail: [] },
  escalation: { level2_after_hours: 24, level2_basis: "business", level2_roles: ["general_manager", "gsm"], level1_users: {}, level2_users: [] },
  install_before_delivery: true,
  can_edit: true,
  members: [],
});

describe("Get Ready policy model", () => {
  it("accepts the defaults and builds only the keys the server allows", () => {
    expect(validatePolicy(base())).toBeNull();
    const p = toPayload(base());
    expect(Object.keys(p).sort()).toEqual(["assignees", "business_hours", "escalation", "holidays", "install_before_delivery", "targets", "timezone"]);
    expect(p.holidays).toEqual(["2026-12-25"]);
    expect(p.assignees).toEqual({ service: ["u1"] });
    expect((p.targets as Record<string, unknown>).detail).toEqual({ hours: 24, basis: "calendar", after: "service_release" });
    expect((p.targets as Record<string, unknown>).approval).toEqual({ hours: 4, basis: "business" });
  });

  it("refuses inverted hours, a closed week, bad targets and no level-2 recipient", () => {
    expect(validatePolicy({ ...base(), business_hours: { mon: ["18:00", "08:00"] } })).toMatch(/Monday/);
    expect(validatePolicy({ ...base(), business_hours: {} })).toMatch(/at least one day/);
    expect(validatePolicy({ ...base(), targets: { ...base().targets, approval: { hours: 0, basis: "business" } } })).toMatch(/Manager approval/);
    expect(validatePolicy({ ...base(), escalation: { ...base().escalation, level2_after_hours: 500 } })).toMatch(/168/);
    expect(validatePolicy({ ...base(), escalation: { ...base().escalation, level2_roles: [] } })).toMatch(/second escalation/);
  });

  it("maps server refusals to plain sentences and never echoes raw codes", () => {
    expect(policyErrorMessage("not_authorized")).toMatch(/owner, an admin or the general manager/);
    expect(policyErrorMessage("invalid_target: service")).toBe("One of the settings is not valid. Nothing was saved.");
    expect(policyErrorMessage("boom")).toBe("The policy could not be saved. Nothing was changed.");
  });
});
