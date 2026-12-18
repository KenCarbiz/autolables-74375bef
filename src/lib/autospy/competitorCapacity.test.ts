import { describe, expect, it } from "vitest";
import { capacityLine, parseCompetitorCapacity } from "./competitorCapacity";

const base = { tier: "standard", commercialAllowance: 5, certifiedMaximum: 10, effectiveAllowance: 5, selectedCount: 3, remaining: 2, overLimit: false };
describe("competitor capacity display", () => {
  it("reads the server allowance", () => {
    expect(parseCompetitorCapacity(base)).toMatchObject({ effectiveAllowance: 5, selectedCount: 3, overLimit: false });
    expect(capacityLine(base)).toBe("3 of 5 competitor slots used at this store.");
  });
  it("says monitoring is paused when over the allowance", () => {
    expect(capacityLine({ ...base, selectedCount: 7, remaining: 0, overLimit: true })).toBe("7 of 5 competitor slots used at this store. Monitoring is paused until you remove 2.");
  });
  it("shows nothing for a missing or inconsistent allowance", () => {
    for (const bad of [null, undefined, [], {}, { ...base, overLimit: true }, { ...base, effectiveAllowance: 0 }, { ...base, selectedCount: -1 }, { ...base, tier: 5 }]) {
      expect(capacityLine(bad)).toBeNull();
    }
  });
});
