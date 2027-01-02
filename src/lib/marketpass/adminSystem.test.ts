import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  MARKETPASS_LAYOUTS, MODE_OPTIONS, money, parseApprovalHistory, parseArtworkControls, parseCalibration, parseDeliveryCandidates, parseGenerationHistory, parseGroupSettings,
  parsePhotographs, parseReviewQueue, parseScope, parseScopeAssignments, parseStoreSettings, when,
} from "./adminSystem";

describe("administration reads", () => {
  it("lists exactly the registered layouts", () => {
    const registry = JSON.parse(readFileSync("services/marketpass-media-storage/marketpass-layout-registry-v1.json", "utf8")) as { layouts: unknown };
    expect([...MARKETPASS_LAYOUTS]).toEqual(registry.layouts);
  });
  it("never offers representative imagery for used or CPO", () => {
    expect([...MODE_OPTIONS.usedMode, ...MODE_OPTIONS.cpoMode]).toEqual(["original", "actual-enhanced", "original", "actual-enhanced"]);
  });
  it("an absent figure is Not recorded, and zero stays zero", () => {
    expect(money(null)).toBe("Not recorded");
    expect(money(undefined)).toBe("Not recorded");
    expect(money(0)).toBe("$0.00");
    expect(when(null)).toBe("Not recorded");
  });
  it.each([parseScope, parseStoreSettings, parseGroupSettings, parseArtworkControls, parseScopeAssignments, parseDeliveryCandidates, parsePhotographs, parseCalibration, parseReviewQueue, parseApprovalHistory, parseGenerationHistory])(
    "%o refuses a malformed answer", (parse) => {
      for (const raw of [null, undefined, "x", 5, {}]) expect(parse(raw)).toBeNull();
    });
});
