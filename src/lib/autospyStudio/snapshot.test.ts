import { describe, expect, it } from "vitest";
import { buildSnapshot, snapshotProblems } from "./snapshot";
import { DEFAULT_COMPETITOR_IDS, DEFAULT_VINS, FIXTURE_COMPETITORS, FIXTURE_DEALERS, FIXTURE_OFFERS, FIXTURE_VEHICLES, SILVERADO_VIN } from "./fixture";
import { dealerSafeSnapshot } from "../../../supabase/functions/autospy-studio/policy.ts";

const dealer = FIXTURE_DEALERS[0];
const input = (over: Partial<Parameters<typeof buildSnapshot>[0]> = {}) => ({
  dealer,
  competitors: FIXTURE_COMPETITORS.filter((c) => DEFAULT_COMPETITOR_IDS.includes(c.id)),
  vehicles: FIXTURE_VEHICLES.filter((v) => DEFAULT_VINS.includes(v.vin)),
  offers: FIXTURE_OFFERS,
  outputs: { png: { executive: true, vin: true, morning: true }, site: true },
  createdAt: "2026-12-11T12:00:00Z",
  sample: true,
  ...over,
});

describe("Demo Studio snapshot: Scranton Chevrolet of Norwich", () => {
  const snap = buildSnapshot(input());
  const silverado = snap.comparisons.find((c) => c.vin === SILVERADO_VIN)!;

  it("ranks the Silverado LT 4WD #3 of 5 with 4 of 5 rivals matched", () => {
    expect(silverado.subjectCents).toBe(4_999_500);
    expect(silverado.rank).toBe(3);
    expect(silverado.denominator).toBe(5);
    expect(silverado.matchedRivals).toBe(4);
    expect(silverado.watchedRivals).toBe(5);
  });

  it("puts Your Store inside the sorted list and Cargill after it, unranked", () => {
    expect(silverado.rows.map((r) => [r.name, r.rank, r.cents])).toEqual([
      ["Colonial Chevrolet", 1, 4_890_000],
      ["Bob Valenti Chevrolet", 2, 4_950_000],
      ["Scranton Chevrolet of Norwich", 3, 4_999_500],
      ["Vachon Chevrolet", 4, 5_049_000],
      ["Grossman Chevrolet", 5, 5_099_500],
      ["Cargill Chevrolet", null, 4_780_000],
    ]);
    const cargill = silverado.rows.at(-1)!;
    expect(cargill.matched).toBe(false);
    expect(cargill.noMatchReason).toBe("Drivetrain differs");
  });

  it("reports Colonial's drop from $50,400 to $48,900, now $1,095 below", () => {
    expect(silverado.headlineChange).toEqual({ rivalName: "Colonial Chevrolet", change: { fromCents: 5_040_000, toCents: 4_890_000, at: "2026-12-11T06:10:00Z" }, belowSubjectCents: 109_500 });
    expect(silverado.gapToLowestCents).toBe(109_500);
    expect(silverado.basis).toBe("advertised_headline");
  });

  it("is immutable, fingerprinted and carries no prospect contact", () => {
    expect(Object.isFrozen(snap)).toBe(true);
    expect(Object.isFrozen(snap.comparisons[0].rows[0])).toBe(true);
    expect(buildSnapshot(input()).fingerprint).toBe(snap.fingerprint);
    expect(buildSnapshot(input({ createdAt: "2026-12-11T12:00:01Z" })).fingerprint).not.toBe(snap.fingerprint);
    const text = JSON.stringify(snap);
    expect(text).not.toContain("prospect@example.com");
    expect(text).not.toContain("Sample Contact");
    expect(JSON.stringify(dealerSafeSnapshot({ ...snap, contact: dealer.contact } as unknown as Record<string, unknown>))).not.toContain("prospect@example.com");
  });

  it("refuses to generate outside 5-10 competitors and 5-10 VINs or without confirmation", () => {
    expect(snapshotProblems(input({ competitors: FIXTURE_COMPETITORS.slice(0, 4) }))).toContain("competitor_count");
    expect(snapshotProblems(input({ vehicles: FIXTURE_VEHICLES.slice(0, 4) }))).toContain("vin_count");
    expect(snapshotProblems(input({ dealer: { ...dealer, rooftopConfirmed: false } }))).toContain("rooftop_unconfirmed");
    expect(snapshotProblems(input({ outputs: { png: { executive: false, vin: false, morning: false }, site: false } }))).toContain("no_output");
    expect(() => buildSnapshot(input({ competitors: FIXTURE_COMPETITORS.slice(0, 4) }))).toThrow(/snapshot_blocked/);
  });

  it("says partial coverage when a watched dealer was not observed", () => {
    const withStale = buildSnapshot(input({ competitors: [...FIXTURE_COMPETITORS.filter((c) => DEFAULT_COMPETITOR_IDS.includes(c.id)), FIXTURE_COMPETITORS.find((c) => c.id === "rv-sample-f")!] }));
    expect(withStale.morning.coverageNote).toMatch(/^Partial coverage: 5 of 6/);
    expect(snap.morning.coverageNote).toBe("5 of 5 watched dealers observed");
    expect(snap.morning.drops.map((d) => d.rivalName)).toContain("Colonial Chevrolet");
  });
});
