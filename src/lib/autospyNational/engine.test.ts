import { describe, expect, it } from "vitest";
import {
  DEFAULT_POLICY,
  ageBuckets,
  barGeometry,
  classify,
  dollars,
  groupPositions,
  positionVehicle,
  summarize,
  symmetricScale,
  type Dealer,
  type Observation,
  type OwnVehicle,
} from "./engine";
import { AS_OF, DEALERS, OBSERVATIONS, POSITIONS, RAW, VEHICLES, positionByStock } from "./fixture";
import { buildCustomerProjection, compareOffer } from "./projection";
import { transition, type Actor, type Decision } from "./decisions";

const D = dollars;

describe("MP01 fixture summary is computed from records", () => {
  it("42 vehicles, 210 offers, 8 material, 2 mild, 32 competitive, $8,750", () => {
    expect(VEHICLES).toHaveLength(42);
    expect(OBSERVATIONS).toHaveLength(210);
    const s = summarize(POSITIONS, "price");
    expect(s.material).toBe(8);
    expect(s.mild).toBe(2);
    expect(s.competitive).toBe(32);
    expect(s.eligible).toBe(42);
    expect(Math.round((s.competitiveShare as number) * 10000) / 100).toBe(76.19);
    expect(s.grossOpportunity).toBe(D(8750));
    expect(s.material).toBe(RAW.summary.material_review);
  });
  it("every recomputed gap and proposal matches the fixture's stated values", () => {
    for (const v of RAW.vehicles) {
      const p = POSITIONS.find((x) => x.vehicle.id === v.id)!;
      expect(p.priceGap).toBe(D(v.gap));
      expect(p.discountGap).toBe(D(v.gap));
      expect(p.proposal).toBe(D(v.proposed_increase));
    }
  });
});

describe("MP02 group worst eligible VIN", () => {
  it("worst gaps in order and N8142 sits inside QX60 LUXE", () => {
    const rows = groupPositions(POSITIONS, "price");
    expect(rows.map((r) => [r.key, r.worstGap])).toEqual([
      ["QX65 SPORT", D(-1150)],
      ["QX60 LUXE", D(-800)],
      ["QX80 SPORT", D(-400)],
      ["QX65 LUXE", D(-150)],
      ["QX60 PURE", D(-50)],
      ["QX60 SPORT", D(200)],
      ["QX80 AUTOGRAPH", D(700)],
      ["QX65 AUTOGRAPH", D(1200)],
    ]);
    expect(rows.map((r) => r.status)).toEqual(["behind", "behind", "behind", "slight", "inline", "competitive", "gross", "gross"]);
    expect(positionByStock("N8142")!.priceGap).toBe(D(700));
    expect(rows.find((r) => r.key === "QX60 LUXE")!.eligible).toBe(5);
  });
});

describe("MP03 N8142", () => {
  const p = positionByStock("N8142")!;
  it("prices, discounts and proposal", () => {
    expect(p.vehicle.msrp).toBe(D(60000));
    expect(p.ownComparable).toBe(D(54995));
    expect(p.ownDiscount).toBe(D(5005));
    expect(p.qualifying.map((q) => q.comparable)).toEqual([55695, 56495, 57995, 58495, 59495].map(D));
    // The handoff lists the fifth discount as 1005; 60000 - 59495 is 505.
    expect(p.qualifying.map((q) => q.discount)).toEqual([4305, 3505, 2005, 1505, 505].map(D));
    expect(p.qualifying.map((q) => q.priceDifference)).toEqual([700, 1500, 3000, 3500, 4500].map(D));
    expect(p.proposal).toBe(D(500));
    expect(p.ownComparable! + p.proposal).toBe(D(55495));
    expect(D(55695) - (p.ownComparable! + p.proposal)).toBe(D(200));
  });
});

const baseOwn = (over: Partial<OwnVehicle> = {}): OwnVehicle => ({
  id: "CASE-1",
  stock: "CASE-1",
  vinRef: "Synthetic case",
  rooftopId: "R1",
  oem: "INFINITI",
  modelYear: 2027,
  model: "QX60",
  trim: "LUXE",
  drivetrain: "AWD",
  condition: "new",
  status: "active",
  msrp: D(45000),
  advertised: D(43000),
  mandatoryFeesNotIncluded: 0,
  ageDays: 10,
  art: "qx60_graphite",
  equipment: { awd: "included" },
  ...over,
});
const baseObs = (over: Partial<Observation> = {}): Observation => ({
  id: "O1",
  dealerId: "A",
  providerListingId: "L1",
  forVehicleId: "CASE-1",
  oem: "INFINITI",
  modelYear: 2027,
  model: "QX60",
  trim: "LUXE",
  drivetrain: "AWD",
  condition: "new",
  available: true,
  msrp: D(48000),
  advertised: D(44000),
  mandatoryFeesNotIncluded: 0,
  includedIneligibleRebate: 0,
  conditionalIncentivesKnown: true,
  equipment: { awd: "included" },
  observedAt: AS_OF,
  sourceUri: null,
  rights: "none",
  contentHash: "sha256:case",
  ...over,
});
const dealers: Dealer[] = [
  { id: "A", name: "A", distanceMiles: 1, approved: true },
  { id: "B", name: "B", distanceMiles: 2, approved: true },
  { id: "S", name: "Sister", distanceMiles: 3, approved: true, sister: true },
];

describe("MP04 unequal MSRP separates modes", () => {
  it("discount gap -2000, price advantage +1000", () => {
    const p = positionVehicle(baseOwn(), [baseObs()], dealers, AS_OF);
    expect(p.discountGap).toBe(D(-2000));
    expect(p.priceGap).toBe(D(1000));
  });
});

describe("MP05 thresholds", () => {
  it.each([
    [-300, "behind"],
    [-299, "slight"],
    [-101, "slight"],
    [-100.01, "slight"],
    [-100, "inline"],
    [0, "inline"],
    [100, "inline"],
    [100.01, "competitive"],
    [101, "competitive"],
    [299, "competitive"],
    [300, "competitive"],
  ])("gap %s without proposal -> %s", (gap, status) => {
    expect(classify(D(gap), 0)).toBe(status);
  });
  it("gold only with a positive proposal; missing is never zero", () => {
    expect(classify(D(300), D(100))).toBe("gross");
    expect(classify(D(299), D(100))).toBe("competitive");
    expect(classify(null, 0)).toBe("missing");
  });
});

describe("MP06 chart geometry", () => {
  it("symmetric domain, zero centered, proportional bars", () => {
    const s = symmetricScale(groupPositions(POSITIONS, "price").map((r) => r.worstGap));
    expect(s.maxAbs).toBe(D(1500));
    expect(s.ticks[0]).toBe(-s.maxAbs);
    expect(s.ticks[s.ticks.length - 1]).toBe(s.maxAbs);
    expect(barGeometry(D(-1150), s, 600)).toEqual({ x: 300 - 230, w: 230 });
    expect(barGeometry(D(1200), s, 600)).toEqual({ x: 300, w: 240 });
    expect(barGeometry(0, s, 600)).toEqual({ x: 300, w: 0 });
    expect(symmetricScale([D(-4100)]).maxAbs).toBe(D(4500));
  });
});

describe("MP07 eligibility cases", () => {
  it.each([
    [{ trim: "PURE" }, "different_trim"],
    [{ drivetrain: "FWD" }, "different_drivetrain"],
    [{ condition: "used" as const }, "competitor_used"],
    [{ condition: "demo" as const }, "competitor_demo"],
    [{ observedAt: "2027-01-10T06:00:00-05:00" }, "stale_observation"],
    [{ equipment: { awd: "absent" as const } }, "factory_equipment_differs"],
    [{ equipment: {} }, "factory_equipment_unknown"],
  ])("%o excluded with %s", (over, reason) => {
    const p = positionVehicle(baseOwn(), [baseObs(over)], dealers, AS_OF);
    expect(p.qualifying).toHaveLength(0);
    expect(p.excluded[0].match.reasons).toContain(reason);
    expect(p.priceGap).toBeNull();
  });
  it("unknown MSRP blocks discount math but keeps price comparison", () => {
    const p = positionVehicle(baseOwn({ msrp: null }), [baseObs()], dealers, AS_OF);
    expect(p.discountGap).toBeNull();
    expect(p.priceGap).toBe(D(1000));
  });
  it("duplicate listing and sister store are excluded", () => {
    const p = positionVehicle(baseOwn(), [baseObs(), baseObs({ id: "O2" }), baseObs({ id: "O3", dealerId: "S", providerListingId: "LS" })], dealers, AS_OF);
    expect(p.qualifying).toHaveLength(1);
    expect(p.excluded.map((e) => e.match.reasons[0]).sort()).toEqual(["duplicate_listing", "sister_store"]);
  });
  it("retired own vehicle never qualifies", () => {
    const p = positionVehicle(baseOwn({ status: "retired" }), [baseObs()], dealers, AS_OF);
    expect(p.priceGap).toBeNull();
  });
});

describe("MP08 normalization and leaders", () => {
  it("fee and rebate counted once; unknown condition is incomplete", () => {
    const r = compareOffer({ ourPrice: D(54995), advertised: D(53995), mandatoryFee: D(899), ineligibleRebate: D(1000), equipmentKnown: false });
    expect(r.adjusted).toBe(D(55894));
    expect(r.difference).toBe(D(899));
    expect(r.priceOnly).toBe(true);
    expect(compareOffer({ ourPrice: D(54995), advertised: D(53995), mandatoryFee: null, ineligibleRebate: 0, equipmentKnown: true }).adjusted).toBeNull();
    const u = compareOffer({ ourPrice: D(54995), advertised: D(53995), mandatoryFee: 0, ineligibleRebate: 0, equipmentKnown: true });
    expect(u.difference).toBe(D(-1000));
  });
  it("price leader and discount leader can differ; ties sort by dealer id", () => {
    const p = positionVehicle(
      baseOwn(),
      [baseObs({ id: "OA", msrp: D(48000), advertised: D(44000) }), baseObs({ id: "OB", dealerId: "B", providerListingId: "LB", msrp: D(45000), advertised: D(43500) })],
      dealers,
      AS_OF,
    );
    expect(p.priceLeaderId).toBe("OB");
    expect(p.discountLeaderId).toBe("OA");
    const t = positionVehicle(baseOwn(), [baseObs({ id: "OB2", dealerId: "B", providerListingId: "LB" }), baseObs({ id: "OA2" })], dealers, AS_OF);
    expect(t.priceLeaderId).toBe("OA2");
  });
});

describe("MP10 empty / partial", () => {
  it("no comparisons stay unknown and are excluded from the denominator", () => {
    const p = positionVehicle(baseOwn(), [], dealers, AS_OF);
    const s = summarize([p, ...POSITIONS]);
    expect(p.priceGap).toBeNull();
    expect(s.eligible).toBe(42);
    expect(s.excludedNoEvidence).toBe(1);
    expect(summarize([]).competitiveShare).toBeNull();
  });
  it("partial coverage suppresses the customer claim", () => {
    const proj = buildCustomerProjection(positionByStock("N8142")!, { revision: 1, capturedAt: AS_OF, checked: 3, approved: 5, quality: "partial" });
    expect(proj.claim.kind).toBe("unavailable");
    expect(proj.offers).toHaveLength(5);
  });
});

describe("AGE01", () => {
  it("24/10/0/5/3 and 8 over 90", () => {
    expect(ageBuckets(VEHICLES)).toEqual({ counts: [24, 10, 0, 5, 3], over90: 8, unknown: 0 });
  });
});

describe("MC16 customer projection", () => {
  it("carries no internal fields and keeps cheaper offers", () => {
    const proj = buildCustomerProjection(positionByStock("N8142")!, { revision: 1, capturedAt: AS_OF, checked: 5, approved: 5, quality: "complete" });
    const json = JSON.stringify(proj);
    for (const k of ["proposal", "gross", "policy", "assignee", "note", "discountGap", "msrp"]) expect(json).not.toContain(k);
    expect(proj.claim).toMatchObject({ kind: "lowest", amount: D(700) });
    const p = positionVehicle(baseOwn({ advertised: D(54995) }), [baseObs({ advertised: D(53995) })], dealers, AS_OF);
    const unf = buildCustomerProjection(p, { revision: 1, capturedAt: AS_OF, checked: 1, approved: 1, quality: "complete" });
    expect(unf.claim.kind).toBe("higher");
    expect(unf.offers[0].differenceFromOurs).toBe(D(-1000));
  });
});

const manager: Actor = { id: "M1", name: "Manager", role: "manager", rooftopIds: ["R1"] };
const analyst: Actor = { id: "A1", name: "Analyst", role: "analyst", rooftopIds: ["R1"] };
const seller: Actor = { id: "S1", name: "Salesperson", role: "salesperson", rooftopIds: ["R1"] };
const other: Actor = { id: "X1", name: "Other store", role: "manager", rooftopIds: ["R2"] };
const system: Actor = { id: "SYS", name: "Independent observation", role: "system", rooftopIds: ["R1"] };
const decision = (): Decision => ({
  id: "DEC-1",
  vehicleId: "SYN-012",
  stock: "N8142",
  vinRef: "Synthetic VIN 012",
  rooftopId: "R1",
  snapshotRevision: 1,
  currentPrice: D(54995),
  proposedPrice: D(55495),
  approvedPrice: null,
  competitorPrice: D(55695),
  grossFloor: D(53000),
  state: "recommended",
  approvedAt: null,
  assigneeId: null,
  dueAt: null,
  events: [],
});
const T = (h: number) => `2027-01-12T${String(h).padStart(2, "0")}:00:00-05:00`;
const unwrap = (r: ReturnType<typeof transition>) => {
  if (!r.ok) throw new Error(r.error);
  return r.decision;
};

describe("DEC01-03 lifecycle", () => {
  const approved = () => {
    let d = unwrap(transition(decision(), analyst, { kind: "submit" }, T(8), 1));
    d = unwrap(transition(d, manager, { kind: "approve", revision: 1 }, T(9), 1));
    return d;
  };
  it("rejects illegal, unauthorized, stale and out-of-policy actions", () => {
    expect(transition(decision(), manager, { kind: "approve", revision: 1 }, T(8), 1)).toEqual({ ok: false, error: "illegal_transition" });
    const sub = unwrap(transition(decision(), analyst, { kind: "submit" }, T(8), 1));
    expect(transition(sub, seller, { kind: "approve", revision: 1 }, T(9), 1)).toEqual({ ok: false, error: "role_not_allowed" });
    expect(transition(sub, other, { kind: "approve", revision: 1 }, T(9), 1)).toEqual({ ok: false, error: "rooftop_not_granted" });
    expect(transition(sub, manager, { kind: "approve", revision: 1 }, T(9), 2)).toEqual({ ok: false, error: "stale_revision" });
    expect(transition(sub, manager, { kind: "modify", revision: 1, price: D(52000), reason: "x" }, T(9), 1)).toEqual({ ok: false, error: "below_gross_floor" });
    expect(transition(sub, manager, { kind: "modify", revision: 1, price: D(55700), reason: "x" }, T(9), 1)).toEqual({ ok: false, error: "would_lose_price_advantage" });
    expect(transition(sub, manager, { kind: "hold", reason: " " }, T(9), 1)).toEqual({ ok: false, error: "reason_required" });
    const held = unwrap(transition(sub, manager, { kind: "hold", reason: "Wait for tomorrow's scan" }, T(9), 1));
    expect(held.events.at(-1)).toMatchObject({ action: "hold", reason: "Wait for tomorrow's scan" });
  });
  it("completion is reported only and verification needs a later independent observation", () => {
    let d = approved();
    expect(d.approvedPrice).toBe(D(55495));
    d = unwrap(transition(d, manager, { kind: "assign", assignee: seller, dueAt: T(12) }, T(9), 1));
    expect(transition(d, manager, { kind: "complete" }, T(10), 1)).toEqual({ ok: false, error: "not_assignee" });
    d = unwrap(transition(d, seller, { kind: "complete" }, T(10), 1));
    expect(d.state).toBe("completed");
    expect(transition(d, manager, { kind: "selfVerify" }, T(10), 1)).toEqual({ ok: false, error: "self_verification_not_allowed" });
    expect(transition(d, manager, { kind: "verify", observation: { id: "x", source: "dealer_feed", capturedAt: T(11), rooftopId: "R1", stock: "N8142", vinRef: "Synthetic VIN 012", advertised: D(55495) } }, T(11), 1)).toEqual({ ok: false, error: "only_independent_observation_verifies" });
    const obs = (over: object) => ({ id: "OB", source: "dealer_feed" as const, capturedAt: T(11), rooftopId: "R1", stock: "N8142", vinRef: "Synthetic VIN 012", advertised: D(55495), ...over });
    const cases: [object, string][] = [
      [{ capturedAt: T(8) }, "observation_not_after_approval"],
      [{ rooftopId: "R2" }, "wrong_rooftop"],
      [{ stock: "N8143" }, "wrong_vehicle"],
      [{ advertised: D(54995) }, "price_does_not_match_approved_target"],
      [{ source: "employee_report" }, "observation_not_independent"],
      [{ source: "copied_assignment" }, "observation_not_independent"],
    ];
    for (const [over, reason] of cases) {
      const r = unwrap(transition(d, system, { kind: "verify", observation: obs(over) }, T(11), 1));
      expect(r.state).toBe("exception");
      expect(r.events.at(-1)!.reason).toBe(reason);
    }
    const v = unwrap(transition(d, system, { kind: "verify", observation: obs({}) }, T(11), 1));
    expect(v.state).toBe("verified");
    expect(v.events.map((e) => e.to)).toEqual(["submitted", "approved", "assigned", "completed", "verified"]);
  });
  it("reassignment from exception needs a reason and keeps history", () => {
    let d = approved();
    d = unwrap(transition(d, manager, { kind: "assign", assignee: seller, dueAt: T(12) }, T(9), 1));
    expect(transition(d, manager, { kind: "assign", assignee: seller, dueAt: T(13) }, T(10), 1)).toEqual({ ok: false, error: "reason_required" });
    expect(transition(d, manager, { kind: "assign", assignee: other, dueAt: T(13), reason: "x" }, T(10), 1)).toEqual({ ok: false, error: "assignee_not_in_rooftop" });
    d = unwrap(transition(d, manager, { kind: "assign", assignee: seller, dueAt: T(13), reason: "Out today" }, T(10), 1));
    expect(d.events.map((e) => e.action)).toEqual(["submit", "approve", "assign", "reassign"]);
  });
});

describe("policy defaults", () => {
  it("documented thresholds", () => {
    expect(DEFAULT_POLICY).toMatchObject({ behindAtOrBelow: -30000, inlineWithin: 10000, grossAtOrAbove: 30000 });
    expect(DEALERS).toHaveLength(5);
  });
});
