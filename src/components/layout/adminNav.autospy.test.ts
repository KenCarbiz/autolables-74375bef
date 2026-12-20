import { describe, expect, it } from "vitest";
import { autospyNavSection, navSectionsForViewer } from "./adminNav";
import { NO_CAPABILITIES, type StaffCapabilities } from "@/lib/autospy/contracts";

const badges = { workQueue: 0, leads: 0, reconApprovals: 0, priceChangeReview: 0, complianceTasks: 0, returns: 0 };
const caps = (over: Partial<StaffCapabilities> = {}): StaffCapabilities => ({
  ...NO_CAPABILITIES, available: true, plan: "autospy", oems: ["INFINITI"],
  canViewComparisons: true, canViewReports: true, canManageCompetitors: true, canManageRecipients: true, canRequestReview: true, ...over,
});
const keys = (autospy: StaffCapabilities | null | undefined, role = "general_manager", isAdmin = false) =>
  navSectionsForViewer({ role, isAdmin, badges, hasFeature: () => true, autospy }).map((s) => s.key);

describe("AutoSpy navigation", () => {
  it("draws no AutoSpy row for an unpaid or unresolved dealer", () => {
    expect(keys(undefined)).not.toContain("autospy");
    expect(keys(null)).not.toContain("autospy");
    expect(keys(NO_CAPABILITIES)).not.toContain("autospy");
  });
  it("does not let the platform-admin bypass surface it", () => {
    expect(keys(null, "general_manager", true)).not.toContain("autospy");
  });
  it("places the paid module right after Vehicles", () => {
    const k = keys(caps());
    expect(k.indexOf("autospy")).toBe(k.indexOf("vehicles") + 1);
  });
  it("shows a salesperson only the overview", () => {
    const s = autospyNavSection(caps({ canViewReports: false, canManageCompetitors: false, canManageRecipients: false }));
    expect(s?.items.map((i) => i.label)).toEqual(["Overview"]);
  });
  it("adds Territory only for Premium territory managers", () => {
    expect(autospyNavSection(caps())?.items.map((i) => i.label)).not.toContain("Territory");
    expect(autospyNavSection(caps({ plan: "autospy_premium", canManageTerritory: true }))?.items.map((i) => i.label)).toContain("Territory");
  });
});

describe("AutoSpy Demo Studio navigation", () => {
  const studio = (isAdmin: boolean, autospy: StaffCapabilities | null = null) =>
    navSectionsForViewer({ role: "general_manager", isAdmin, badges, hasFeature: () => true, autospy }).find((s) => s.key === "autospy-studio");
  it("draws the Studio row for a platform admin whose store has no AutoSpy", () => {
    const s = studio(true);
    expect(s?.items.map((i) => [i.label, i.path])).toEqual([["auto(SPY)", "/autospy-studio"]]);
  });
  it("never draws it for a dealer role, paid or not", () => {
    expect(studio(false)).toBeUndefined();
    expect(studio(false, caps())).toBeUndefined();
  });
  it("keeps the paid module separate and renames the Studio row beside it", () => {
    const k = keys(caps(), "general_manager", true);
    expect(k.indexOf("autospy-studio")).toBe(k.indexOf("autospy") + 1);
    expect(studio(true, caps())?.items[0].label).toBe("auto(SPY) Studio");
  });
});
