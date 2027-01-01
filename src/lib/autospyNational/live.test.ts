import { describe, expect, it } from "vitest";
import { positionVehicle } from "./engine";
import { toEngineInputs, type NationalSnapshotResponse } from "./live";

const now = "2026-12-31T12:00:00.000Z";
const price = (cents: number | null, basis: "verified" | "ambiguous" = "verified") => ({
  currency: "USD" as const, advertisedCents: cents, comparableTotalCents: cents, scenario: "cash" as const,
  mandatoryChargesOutsideHeadlineCents: 0, conditionalDiscountsEmbeddedCents: 0, basis, basisVersion: "1", reasons: [], governmentFeesIncluded: false as const,
});
const build = (trim = "LUXE", options: string[] | null = null) => ({ year: 2027, make: "INFINITI", model: "QX60", trim, drivetrain: "AWD", powertrain: null, body: null, options });

const res = (over: Partial<NationalSnapshotResponse> = {}): NationalSnapshotResponse => ({
  snapshot: { oem: "INFINITI", rooftopId: "r-hartford", rooftopName: "Harte INFINITI", watchlistActive: true, generatedAt: now },
  own: [
    { id: "own-1", vin: "5N1DL1FS0RC000001", stockNumber: "N100", build: build(), price: price(5_500_000), heroImageUrl: null },
    { id: "own-2", vin: "5N1DL1FS0RC000002", stockNumber: "N101", build: build(), price: price(null), heroImageUrl: null },
  ],
  dealers: [
    { id: "d1", name: "INFINITI of Norwood", distanceMiles: 95, lastRun: { status: "fresh", reason: null, completedAt: "2026-12-31T06:00:00.000Z" } },
    { id: "d2", name: "INFINITI of Warwick", distanceMiles: 70, lastRun: { status: "failed", reason: "refused_syndication_paused", completedAt: "2026-12-31T06:00:00.000Z" } },
  ],
  observations: [
    { id: "o1", dealerId: "d1", vin: "5N1DL1FS0RC000009", observedAt: "2026-12-31T05:00:00.000Z", price: price(5_400_000), build: build(), sourceUrl: "https://example.test/o1", msrpCents: null },
    { id: "o2", dealerId: "d2", vin: "5N1DL1FS0RC000008", observedAt: "2026-12-31T05:00:00.000Z", price: price(5_000_000), build: build(), sourceUrl: null, msrpCents: null },
  ],
  ...over,
});

describe("live national snapshot adapter", () => {
  it("uses only checked dealers and reports partial coverage", () => {
    const live = toEngineInputs(res());
    expect(live.quality).toBe("partial");
    expect(live).toMatchObject({ checked: 1, approved: 2, failed: ["d2"], unpriced: 1 });
    expect(live.observations.map((o) => o.id)).toEqual(["o1"]);
  });

  it("leaves a vehicle without a verified price out instead of guessing", () => {
    expect(toEngineInputs(res()).vehicles.map((v) => v.id)).toEqual(["own-1"]);
  });

  it("marks factory equipment unknown when options are not known", () => {
    const live = toEngineInputs(res());
    const p = positionVehicle(live.vehicles[0], live.observations, live.dealers, live.asOf);
    expect(p.qualifying[0]?.match.tier ?? p.excluded[0]?.match.tier).toBe("unknown");
  });

  it("is stale when no dealer was checked in 36 hours", () => {
    const old = res({ dealers: res().dealers.map((d) => ({ ...d, lastRun: { status: "fresh", reason: null, completedAt: "2026-12-16T06:00:00.000Z" } })) });
    const live = toEngineInputs(old);
    expect(live.quality).toBe("stale");
    expect(live.observations).toEqual([]);
  });

  it("is empty without an active watchlist", () => {
    expect(toEngineInputs(res({ snapshot: { ...res().snapshot, watchlistActive: false } })).quality).toBe("empty");
  });

  it("treats an ambiguous competitor price as not comparable", () => {
    const live = toEngineInputs(res({ observations: [{ ...res().observations[0], price: price(5_400_000, "ambiguous") }] }));
    expect(live.observations[0].conditionalIncentivesKnown).toBe(false);
  });
});
