import { describe, expect, it } from "vitest";
import { AUTOSPY_SCHEMA, type PricePosition } from "./contracts";
import { projectVehicle } from "./projection";

const base: PricePosition = {
  schemaVersion: AUTOSPY_SCHEMA, resultVersion: "x", subject: { tenantId: "t", rooftopId: "r", oem: "INFINITI", listingInstanceId: "L1", vin: "5N1AL1F94VC330815", condition: "new" },
  state: "ready", basis: "verified_comparable_total", ownComparableCents: 6_677_500, lowestCompetitorComparableCents: 6_590_000, lowestCompetitorRooftopId: "dA", gapCents: 87_500,
  rank: { kind: "vin", position: 4, denominatorIncludesSubject: 8, tiedCount: 0 }, dealerRank: { position: 2, denominatorIncludesSubjectDealer: 3, tiedCount: 0 },
  matchTier: "same_required_specs", selectedDealerCount: 3, freshDealerCount: 3, eligibleCompetitorVinCount: 7, evidenceQuality: "current_verified",
  sourceWindow: { from: null, to: null }, calculatedAt: "2026-12-09T12:00:00Z", evidenceRefs: [], reasons: [],
};

describe("AutoFilm staff projection row", () => {
  it("keeps VIN rank, dealer position and evidence as separate fields", () => {
    expect(projectVehicle(base, { dA: "Example INFINITI A" }, null)).toEqual({
      vin: "5N1AL1F94VC330815", state: "ready", basis: "verified_comparable_total", ownCents: 6_677_500, lowCents: 6_590_000, lowDealerName: "Example INFINITI A",
      gapCents: 87_500, vinRank: { position: 4, of: 8, tied: 0 }, dealerPosition: { position: 2, of: 3 }, evidenceQuality: "current_verified", latestDrop: null,
    });
  });
  it("gives no gap when the engine did not rank, and never names a customer or listing id", () => {
    const row = projectVehicle({ ...base, state: "stale", rank: null, dealerRank: null, evidenceQuality: undefined }, {}, null);
    expect(row).toMatchObject({ gapCents: null, vinRank: null, dealerPosition: null, evidenceQuality: "stale", lowDealerName: null });
    expect(Object.keys(row)).not.toContain("listingInstanceId");
  });
});
