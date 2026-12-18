import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  getStateRule,
  validateAddendum,
  summarizeFindings,
  STATE_RULES,
  resolveBuyersGuideWarranty,
  type ComplianceDraft,
} from "./stateCompliance";

// ──────────────────────────────────────────────────────────────
// Compliance coverage: every failing path here represents a
// bright-line statutory violation. When these tests break it
// means a dealer just got less protected, so the fix is either
// (a) update the test because the law changed, or (b) fix the
// engine because it regressed. Never silence.
// ──────────────────────────────────────────────────────────────

describe("getStateRule", () => {
  it("resolves a known state by upper case", () => {
    expect(getStateRule("CA")?.code).toBe("CA");
    expect(getStateRule("ca")?.code).toBe("CA");
  });

  it("returns null for unknown / blank codes", () => {
    expect(getStateRule("")).toBeNull();
    expect(getStateRule(undefined)).toBeNull();
    expect(getStateRule("ZZ")).toBeNull();
  });

  it("has an entry for all 50 states + DC (51 total)", () => {
    expect(Object.keys(STATE_RULES).length).toBe(51);
  });

  it("CA keeps the $85 doc-fee cap (SB 791 vetoed)", () => {
    expect(getStateRule("CA")?.docFee.cap).toBe(85);
  });

  it("TX doc-fee cap is $225", () => {
    expect(getStateRule("TX")?.docFee.cap).toBe(225);
  });

  it("NY doc-fee cap is $175 (raised 2023)", () => {
    expect(getStateRule("NY")?.docFee.cap).toBe(175);
  });

  it("CA has SB 766 3-day return enabled with $50k threshold", () => {
    const ca = getStateRule("CA")!;
    expect(ca.threeDayReturn.applicable).toBe(true);
    expect(ca.threeDayReturn.priceThreshold).toBe(50000);
    expect(ca.threeDayReturn.effectiveDate).toBe("2026-10-01");
  });

  it("CA requires separate sign-off on add-ons (SB 766)", () => {
    expect(getStateRule("CA")?.addOnRules.separateSignoffRequired).toBe(true);
  });
});

describe("validateAddendum — unknown state", () => {
  it("warns when the state rule isn't registered", () => {
    const findings = validateAddendum({ state: "XX" } as ComplianceDraft);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe("warn");
    expect(findings[0].id).toBe("state-unknown");
  });
});

describe("validateAddendum — doc fee cap (CA $85)", () => {
  const base: ComplianceDraft = { state: "CA" };

  it("FAILS when doc fee exceeds the cap", () => {
    const findings = validateAddendum({ ...base, docFeeAmount: 600 });
    const fail = findings.find((f) => f.id === "docfee-over-cap");
    expect(fail?.severity).toBe("fail");
    expect(fail?.message).toMatch(/\$600/);
    expect(fail?.message).toMatch(/\$85/);
  });

  it("PASSES at the cap exactly", () => {
    const findings = validateAddendum({ ...base, docFeeAmount: 85 });
    expect(findings.find((f) => f.id === "docfee-cap-ok")?.severity).toBe("pass");
  });

  it("PASSES under the cap", () => {
    const findings = validateAddendum({ ...base, docFeeAmount: 50 });
    expect(findings.find((f) => f.id === "docfee-cap-ok")?.severity).toBe("pass");
  });
});

describe("validateAddendum — required disclosure verbiage", () => {
  it("WARNS when statutory phrases are missing", () => {
    const findings = validateAddendum({
      state: "CA",
      docFeeAmount: 80,
      stickerText: "nothing about voluntary charges here",
    });
    const missing = findings.find((f) => f.id === "docfee-verbiage-missing");
    expect(missing?.severity).toBe("warn");
    expect(missing?.message).toMatch(/Not a government fee/i);
  });

  it("PASSES when all required phrases are present", () => {
    const findings = validateAddendum({
      state: "CA",
      docFeeAmount: 80,
      stickerText:
        "Not a government fee. This is a voluntary charge by the dealer for document preparation services.",
    });
    expect(findings.find((f) => f.id === "docfee-verbiage-ok")?.severity).toBe("pass");
  });
});

describe("validateAddendum — mandatory add-ons ban", () => {
  it("FAILS a CA deal that has a mandatory product", () => {
    const findings = validateAddendum({
      state: "CA",
      products: [
        {
          id: "vin-etch", name: "VIN Etching",
          price: 199, badge_type: "installed", mandatory: true,
        },
      ],
    });
    const flag = findings.find((f) => f.id === "mandatory-addon-prohibited");
    expect(flag?.severity).toBe("fail");
    expect(flag?.message).toMatch(/VIN Etching/);
  });

  it("is silent when no products are mandatory", () => {
    const findings = validateAddendum({
      state: "CA",
      products: [
        {
          id: "paint", name: "Paint Protection",
          price: 799, badge_type: "optional", mandatory: false,
        },
      ],
    });
    expect(findings.find((f) => f.id === "mandatory-addon-prohibited")).toBeUndefined();
  });
});

describe("validateAddendum — CA SB 766 3-day ack", () => {
  // The 3-day ack finding is gated on SB 766's 10/1/2026 effective
  // date. Pin the clock past it so the "post-effective" cases assert
  // the live behavior instead of the pre-effective no-op.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-01T00:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("FAILS when under-$50k CA sale is post-effective and ack is missing", () => {
    const findings = validateAddendum({
      state: "CA",
      vehiclePrice: 32000,
      threeDayAck: false,
    });
    const ack = findings.find((f) => f.id === "three-day-return-ack-missing");
    expect(ack?.severity).toBe("fail");
  });

  it("PASSES when the ack is checked", () => {
    const findings = validateAddendum({
      state: "CA",
      vehiclePrice: 32000,
      threeDayAck: true,
    });
    expect(findings.find((f) => f.id === "three-day-return-ack-missing")).toBeUndefined();
  });

  it("doesn't fire for vehicles over the $50k threshold", () => {
    const findings = validateAddendum({
      state: "CA",
      vehiclePrice: 72000,
      threeDayAck: false,
    });
    expect(findings.find((f) => f.id === "three-day-return-ack-missing")).toBeUndefined();
  });
});

describe("resolveBuyersGuideWarranty — per-state Buyers Guide front", () => {
  it("defaults to the As-Is front where state law permits it", () => {
    // Majority of states allow as-is; TX and FL are classic examples.
    expect(resolveBuyersGuideWarranty("TX", {}).box).toBe("as-is");
    expect(resolveBuyersGuideWarranty("FL", {}).box).toBe("as-is");
    expect(resolveBuyersGuideWarranty("TX", {}).forced).toBe(false);
  });

  it("forces the Implied Warranties Only front in as-is-prohibited states", () => {
    for (const st of ["CA", "DC", "KS", "LA", "MD", "MN", "MS", "OR", "WA", "RI", "VT", "WV"]) {
      const r = resolveBuyersGuideWarranty(st, {});
      expect(r.box, st).toBe("implied");
      expect(r.forced, st).toBe(true);
      expect(r.needsVerification, st).toBe(true);
    }
  });

  it("routes Maine and Wisconsin to their own state form (forced, flagged)", () => {
    for (const st of ["ME", "WI"]) {
      const r = resolveBuyersGuideWarranty(st, {});
      expect(r.box, st).toBe("implied");
      expect(r.forced, st).toBe(true);
      expect(r.reason, st).toMatch(/own state Buyers Guide/i);
    }
  });

  it("returns statutory-warranty floors keyed to the vehicle in mandate states", () => {
    // Massachusetts: under 40k miles → 90 day / 3,750 mi / 100% floor.
    const ma = resolveBuyersGuideWarranty("MA", { mileage: 20000 });
    expect(ma.box).toBe("warranty");
    expect(ma.forced).toBe(true);
    expect(ma.minDurationDays).toBe(90);
    // ...but As-Is is allowed again once the car is old enough.
    expect(resolveBuyersGuideWarranty("MA", { mileage: 130000 }).box).toBe("as-is");
  });

  it("applies Connecticut’s effective date and model-year boundary without a price floor", () => {
    const december = new Date("2026-12-31T23:00:00-05:00");
    const january = new Date("2027-01-01T00:00:00-05:00");
    for (const price of [0, 2999, 4999, 6000]) {
      expect(resolveBuyersGuideWarranty("CT", { modelYear: 2017, asOf: december, price }))
        .toMatchObject({ box: "warranty", minDurationDays: 60, minMiles: 3000, minPct: 100, forced: true });
    }
    expect(resolveBuyersGuideWarranty("CT", { modelYear: 2017, asOf: january }))
      .toMatchObject({ box: "implied", needsVerification: true, minMiles: 0 });
    expect(resolveBuyersGuideWarranty("CT", { modelYear: 2018, asOf: january }).minMiles).toBe(3000);
    expect(resolveBuyersGuideWarranty("CT", { asOf: january }).box).toBe("implied");
    expect(resolveBuyersGuideWarranty("CT", { modelYear: 2024, asOf: new Date("2026-10-01T03:59:59Z") }).box)
      .toBe("implied");
  });
  it("leaves New York’s price and mileage rules unchanged", () => {
    expect(resolveBuyersGuideWarranty("NY", { price: 1000 }).box).toBe("as-is");
    expect(resolveBuyersGuideWarranty("NY", { price: 20000, mileage: 20000 }).box).toBe("warranty");
  });
});

describe("summarizeFindings", () => {
  it("counts and resolves to fail when any fail present", () => {
    const summary = summarizeFindings([
      { id: "a", severity: "fail", rule: "r", message: "m", citation: "c" },
      { id: "b", severity: "warn", rule: "r", message: "m", citation: "c" },
      { id: "c", severity: "pass", rule: "r", message: "m", citation: "c" },
    ]);
    expect(summary.fails).toBe(1);
    expect(summary.warns).toBe(1);
    expect(summary.passes).toBe(1);
    expect(summary.status).toBe("fail");
  });

  it("resolves to warn when no fails and at least one warn", () => {
    const summary = summarizeFindings([
      { id: "b", severity: "warn", rule: "r", message: "m", citation: "c" },
    ]);
    expect(summary.status).toBe("warn");
  });

  it("resolves to pass when everything passes", () => {
    const summary = summarizeFindings([
      { id: "c", severity: "pass", rule: "r", message: "m", citation: "c" },
    ]);
    expect(summary.status).toBe("pass");
  });
});
