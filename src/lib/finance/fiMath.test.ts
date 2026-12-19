import { describe, expect, it } from "vitest";
import { classifyReconciliation, compareFinancedProducts, formatCents, leasePayment, loanSchedule, toCents } from "./fiMath";

describe("loanSchedule", () => {
  it("matches the handoff worked example: $500 at 8% for 60 months", () => {
    const r = loanSchedule(50000, 8, 60);
    expect(r.paymentCents).toBe(1014);
    // The handoff's ~$608.29 is the unrounded 60 x $10.138; with interest
    // rounded to the cent each month the loan closes at $608.28.
    expect(Math.abs(r.totalPaidCents - 60829)).toBeLessThanOrEqual(1);
    expect(r.interestCents).toBe(r.totalPaidCents - 50000);
  });

  it("closes the loan to the cent: payments sum to principal plus interest", () => {
    for (const [p, apr, n] of [[3299500, 6.49, 72], [1850000, 0, 36], [4512345, 11.9, 84], [100, 3, 12]] as const) {
      const r = loanSchedule(p, apr, n);
      expect(r.paymentCents * (n - 1) + r.finalPaymentCents).toBe(r.totalPaidCents);
      expect(Math.abs(r.finalPaymentCents - r.paymentCents)).toBeLessThanOrEqual(n);
      if (apr === 0) expect(r.totalPaidCents).toBe(p);
    }
  });

  it("refuses inputs it cannot honour", () => {
    expect(() => loanSchedule(100.5, 5, 60)).toThrow();
    expect(() => loanSchedule(1000, 40, 60)).toThrow();
    expect(() => loanSchedule(1000, 5, 0)).toThrow();
  });
});

describe("leasePayment", () => {
  it("uses depreciation plus rent charge, not a loan formula", () => {
    const r = leasePayment({ adjustedCapCostCents: 3600000, residualCents: 2000000, moneyFactor: 0.0025, termMonths: 36 });
    expect(r.depreciationCents).toBe(44444);
    expect(r.rentChargeCents).toBe(14000);
    expect(r.basePaymentCents).toBe(58444);
    const loan = loanSchedule(3600000 - 2000000, 0.0025 * 2400, 36);
    expect(r.basePaymentCents).not.toBe(loan.paymentCents);
  });
});

describe("compareFinancedProducts", () => {
  it("shows the added monthly and total for each product and combined", () => {
    const c = compareFinancedProducts(3000000, [{ id: "vsc", name: "Service contract", priceCents: 250000 }, { id: "gap", name: "GAP", priceCents: 79500 }], 7.5, 60);
    expect(c.rows[0].addedMonthlyCents).toBeGreaterThan(0);
    expect(c.rows[0].addedTotalCents).toBeGreaterThan(250000);
    expect(Math.abs(c.combined.addedTotalCents - (c.rows[0].addedTotalCents + c.rows[1].addedTotalCents))).toBeLessThanOrEqual(60);
  });
});

describe("classifyReconciliation", () => {
  it("allows a negotiated reduction and blocks any unexplained increase", () => {
    expect(classifyReconciliation(3299500, 3299500, null)).toMatchObject({ outcome: "matches_advertised", blocksFinalization: false });
    expect(classifyReconciliation(3299500, 3199500, null)).toMatchObject({ outcome: "below_advertised", differenceCents: -100000, blocksFinalization: false });
    expect(classifyReconciliation(3299500, 3299600, "manager approved")).toMatchObject({ outcome: "above_advertised", blocksFinalization: true });
    expect(classifyReconciliation(null, 3299500, null).blocksFinalization).toBe(true);
    expect(classifyReconciliation(null, 3299500, "Website down at sale; dealer printout on file").blocksFinalization).toBe(false);
  });
});

describe("money helpers", () => {
  it("converts and formats exactly", () => {
    expect(toCents("$32,995.10")).toBe(3299510);
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(formatCents(3299510)).toBe("$32,995.10");
    expect(formatCents(-5)).toBe("-$0.05");
  });
});
