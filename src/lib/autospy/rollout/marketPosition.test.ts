import { describe, expect, it } from "vitest";
import { classifyMatch, colorFor, computeMarketPosition, normalizePrice, POSITION_POLICY_V1, summarizeByModelTrim, summarizeDealership, type VinPosition } from "./marketPosition.ts";
import { VinRegistry, type FactoryConfiguration } from "./vinRegistry.ts";
import { NATIONAL_AS_OF, NATIONAL_COMPETITORS, NATIONAL_OWN_ROOFTOP, nationalBackendInputs } from "./nationalFixture.ts";
import { POSITIONS as PREVIEW_POSITIONS, positionByStock as previewByStock } from "../../autospyNational/fixture";
import { summarize as previewSummary } from "../../autospyNational/engine";
import type { NormalizedObservation } from "./types.ts";

const D = (d: number) => Math.round(d * 100);

function backendPositions(opts: Parameters<typeof nationalBackendInputs>[0] = { withPackageCodes: true }) {
  const inp = nationalBackendInputs(opts);
  const reg = new VinRegistry({ retentionDays: null, reuseScope: ["autospy", "marketpass"] });
  for (const e of inp.evidence) reg.admit(e, NATIONAL_AS_OF);
  const vins = computeMarketPosition({
    asOf: NATIONAL_AS_OF,
    own: inp.own.map((o) => ({ observation: o, config: reg.get(o.vin, "autospy", NATIONAL_AS_OF), ageDays: inp.ages[o.vin] })),
    competitors: inp.competitors.map((o) => ({ observation: o, config: reg.get(o.vin, "autospy", NATIONAL_AS_OF) })),
    watchlistRooftopIds: new Set(NATIONAL_COMPETITORS),
    sisterRooftopIds: new Set(),
    crossRooftopVins: new Set(),
    coverage: Object.fromEntries(NATIONAL_COMPETITORS.map((r) => [r, "complete" as const])),
    policy: POSITION_POLICY_V1,
  });
  return { vins, inp };
}

describe("national rollout fixture through the backend engine", () => {
  const { vins, inp } = backendPositions();
  it("42 own vehicles, 210 competing offers, 8 material, 32 competitive, $8,750", () => {
    expect(inp.own).toHaveLength(42);
    expect(inp.competitors).toHaveLength(210);
    const s = summarizeDealership(vins, "price");
    expect(s.eligible).toBe(42);
    expect(s.material).toBe(8);
    expect(s.competitive).toBe(32);
    expect(s.potentialGrossRetentionCents).toBe(D(8750));
  });

  it("matches on configuration, never on a pre-assigned pair, and every VIN sees five rooftops", () => {
    for (const v of vins) {
      expect(v.qualifyingVehicles).toBe(5);
      expect(v.qualifyingRooftops).toBe(5);
      expect(v.matches.filter((m) => m.cls === "A_exact")).toHaveLength(5);
    }
  });

  it("canonical N8142 numbers", () => {
    const n = vins.find((v) => v.stock === "N8142") as VinPosition;
    expect(n.ownAdvertisedCents).toBe(D(54995));
    expect(n.ownDiscountCents).toBe(D(5005));
    expect(n.matches.filter((m) => m.cls === "A_exact").map((m) => m.comparableCents).sort((a, b) => (a as number) - (b as number))).toEqual([55695, 56495, 57995, 58495, 59495].map(D));
    expect(Math.min(...n.matches.filter((m) => m.cls === "A_exact").map((m) => m.discountCents as number))).toBe(D(505));
    expect(n.priceAdvantageCents).toBe(D(700));
    expect(n.proposalCents).toBe(D(500));
    expect((n.ownAdvertisedCents as number) + n.proposalCents).toBe(D(55495));
    expect((n.priceAdvantageCents as number) - n.proposalCents).toBe(D(200));
    expect(n.priceColor).toBe("gold");
    expect(n.priceRank).toBe(1);
  });

  it("every VIN agrees with the preview engine the dealer screens use (same numbers, one truth)", () => {
    for (const v of vins) {
      const p = previewByStock(v.stock as string);
      expect(p).not.toBeNull();
      expect(v.priceAdvantageCents).toBe(p!.priceGap);
      expect(v.discountAdvantageCents).toBe(p!.discountGap);
      expect(v.proposalCents).toBe(p!.proposal);
    }
    const prev = previewSummary(PREVIEW_POSITIONS, "price");
    const s = summarizeDealership(vins, "price");
    expect([s.material, s.slight, s.competitive, s.potentialGrossRetentionCents]).toEqual([prev.material, prev.mild, prev.competitive, prev.grossOpportunity]);
  });

  it("model-and-trim rows carry the worst VIN without copying it onto other vehicles", () => {
    const rows = summarizeByModelTrim(vins, "price", POSITION_POLICY_V1);
    const luxe = rows.find((r) => r.key === "QX60 LUXE")!;
    const group = vins.filter((v) => v.model === "QX60" && v.trim === "LUXE");
    expect(luxe.worstGapCents).toBe(Math.min(...group.map((v) => v.priceAdvantageCents as number)));
    expect(group.find((v) => v.stock === "N8142")!.priceColor).toBe("gold");
  });

  it("same model and trim without installed codes is never an exact match", () => {
    const { vins: trimOnly } = backendPositions({ withPackageCodes: false });
    expect(trimOnly.every((v) => v.qualifyingVehicles === 0 && v.priceColor === "blue")).toBe(true);
    expect(trimOnly.flatMap((v) => v.matches).some((m) => m.cls === "A_exact")).toBe(false);
    expect(trimOnly.flatMap((v) => v.matches).filter((m) => m.cls === "C_insufficient").length).toBeGreaterThanOrEqual(210);
  });

  it("INFINITI decoder package codes are not exact-build evidence", () => {
    const { vins: decoded } = backendPositions({ withPackageCodes: true, competitorSource: "neovin_installed" });
    expect(decoded.every((v) => v.qualifyingVehicles === 0)).toBe(true);
  });

  it("stale, off-watchlist, sister, cross-rooftop and conflicting observations are excluded with reasons", () => {
    const inp = nationalBackendInputs();
    const reg = new VinRegistry({ retentionDays: null, reuseScope: ["autospy"] });
    for (const e of inp.evidence) reg.admit(e, NATIONAL_AS_OF);
    const own = inp.own.find((o) => o.stock === "N8142")!;
    const comps = inp.competitors.filter((c) => c.vin.endsWith(own.vin.slice(-11)));
    comps[0] = { ...comps[0], observedAt: "2027-01-10T00:00:00.000Z" };
    comps[1] = { ...comps[1], duplicateConflict: true };
    const [r] = computeMarketPosition({
      asOf: NATIONAL_AS_OF,
      own: [{ observation: own, config: reg.get(own.vin, "autospy", NATIONAL_AS_OF), ageDays: 10 }],
      competitors: comps.map((o) => ({ observation: o, config: reg.get(o.vin, "autospy", NATIONAL_AS_OF) })),
      watchlistRooftopIds: new Set(NATIONAL_COMPETITORS.slice(0, 4)),
      sisterRooftopIds: new Set([NATIONAL_COMPETITORS[3]]),
      crossRooftopVins: new Set([comps[2].vin]),
      coverage: {}, policy: POSITION_POLICY_V1,
    });
    expect(r.qualifyingVehicles).toBe(0);
    expect(r.exclusions).toMatchObject({ stale_observation: 1, equal_time_duplicate_conflict: 1, cross_rooftop_conflict: 1, own_or_sister_rooftop: 1, rooftop_not_on_watchlist: 1 });
    expect(r.priceColor).toBe("blue");
  });

  it("does no provider work: the engine has no transport and is deterministic", () => {
    const a = backendPositions().vins, b = backendPositions().vins;
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(NATIONAL_OWN_ROOFTOP).toBe("ROOFTOP-SYN-HARTFORD");
  });
});

const cfg = (over: Partial<FactoryConfiguration> = {}): FactoryConfiguration => ({
  vin: "5N1AL1FS0RC000001", modelYear: 2027, make: "INFINITI", model: "QX60", trim: "LUXE", oemVersion: null, body: null, engine: null, transmission: null, drivetrain: "AWD",
  exteriorColor: null, interiorColor: null, standardEquipment: null, installedEquipment: null, optionCodes: ["A1"], packageCodes: null, factoryAccessories: null,
  baseMsrpCents: null, optionMsrpCents: null, destinationCents: null, totalMsrpCents: 6_000_000, fieldSources: {}, decoderRevision: null, conflicts: [],
  verifiedAt: "2027-01-01T00:00:00Z", retainUntil: null, reuseScope: ["autospy"], ...over,
});

describe("four comparison classes", () => {
  const other = (o: Partial<FactoryConfiguration>) => cfg({ vin: "5N1AL1FS0RC000002", ...o });
  it("A exact, B similar, C insufficient, D not comparable", () => {
    expect(classifyMatch(cfg(), other({})).cls).toBe("A_exact");
    expect(classifyMatch(cfg(), other({ optionCodes: ["A1", "B2"] }))).toMatchObject({ cls: "B_similar", reasons: ["factory_packages_differ"] });
    expect(classifyMatch(cfg(), other({ drivetrain: "FWD" })).cls).toBe("B_similar");
    expect(classifyMatch(cfg(), other({ optionCodes: null }))).toMatchObject({ cls: "C_insufficient", basicComparable: true });
    expect(classifyMatch(cfg(), other({ drivetrain: null })).cls).toBe("C_insufficient");
    expect(classifyMatch(cfg(), other({ trim: "PURE" })).cls).toBe("D_not_comparable");
    expect(classifyMatch(cfg(), other({ make: "LEXUS" })).cls).toBe("D_not_comparable");
    expect(classifyMatch(cfg(), other({ modelYear: 2026 })).cls).toBe("D_not_comparable");
    expect(classifyMatch(cfg(), cfg()).cls).toBe("D_not_comparable");
  });
});

describe("price normalization", () => {
  const obs = (o: Partial<NormalizedObservation>) => ({ ...nationalBackendInputs().competitors[0], ...o });
  it("MSRP never substitutes for a missing advertised price", () => {
    const n = normalizePrice(obs({ advertisedCents: null }), 6_000_000);
    expect(n).toMatchObject({ advertisedCents: null, discountCents: null, comparableCents: null });
  });
  it("fees and embedded conditional rebates are added exactly once", () => {
    const n = normalizePrice(obs({ advertisedCents: 5_000_000, mandatoryFeesOutsideCents: 50_000, conditionalIncentivesEmbeddedCents: 100_000, dealerAddOnsOutsideCents: 0 }), 6_000_000);
    expect(n.comparableCents).toBe(5_150_000);
    expect(n.discountCents).toBe(1_000_000);
  });
  it("unknown charges or incentive conditions remove the comparable price and disclose why", () => {
    expect(normalizePrice(obs({ mandatoryFeesOutsideCents: null }), null)).toMatchObject({ comparableCents: null, disclosures: expect.arrayContaining(["mandatory_charges_unknown"]) });
    expect(normalizePrice(obs({ conditionalIncentivesEmbeddedCents: null }), null).comparableCents).toBeNull();
  });
  it("discount and comparable-price rankings stay separate", () => {
    const { vins } = backendPositions();
    expect(vins.some((v) => v.priceColor !== v.discountColor)).toBe(true);
  });
  it("versioned colour thresholds; a positive advantage alone is not gold", () => {
    const p = POSITION_POLICY_V1;
    expect([colorFor(-30000, 0, p), colorFor(-10001, 0, p), colorFor(0, 0, p), colorFor(20000, 0, p), colorFor(40000, 1, p), colorFor(40000, 0, p), colorFor(null, 0, p)])
      .toEqual(["red", "light_red", "gray", "green", "gold", "green", "blue"]);
    expect(p.version).toBe("market-position-policy-1");
  });
});
