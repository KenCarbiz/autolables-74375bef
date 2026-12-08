// F&I workbench arithmetic. Money is integer cents throughout; a rate is the
// only fractional input. Interest is rounded half-up to the cent each month
// and the last payment absorbs the remainder, the way lenders close a loan.
// Leases use lease arithmetic (depreciation plus rent charge), never a loan
// formula. Figures here are worksheet figures, not credit disclosures.

export type Cents = number;

export const toCents = (dollars: number | string | null | undefined): Cents | null => {
  if (dollars === null || dollars === undefined || dollars === "") return null;
  const n = typeof dollars === "number" ? dollars : Number(String(dollars).replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
};

export const formatCents = (c: Cents | null | undefined): string => {
  if (c === null || c === undefined || !Number.isFinite(c)) return "Unknown";
  const sign = c < 0 ? "-" : "";
  const abs = Math.abs(Math.round(c));
  return `${sign}$${Math.floor(abs / 100).toLocaleString("en-US")}.${String(abs % 100).padStart(2, "0")}`;
};

const roundHalfUp = (x: number): number => Math.sign(x) * Math.floor(Math.abs(x) + 0.5 + 1e-9);

export interface LoanResult {
  principalCents: Cents;
  aprPercent: number;
  termMonths: number;
  paymentCents: Cents;
  finalPaymentCents: Cents;
  totalPaidCents: Cents;
  interestCents: Cents;
}

export function loanSchedule(principalCents: Cents, aprPercent: number, termMonths: number): LoanResult {
  if (!Number.isInteger(principalCents) || principalCents < 0) throw new Error("principal_cents_invalid");
  if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > 120) throw new Error("term_invalid");
  if (!Number.isFinite(aprPercent) || aprPercent < 0 || aprPercent > 36) throw new Error("apr_invalid");
  const r = aprPercent / 1200;
  const payment = r === 0
    ? Math.ceil(principalCents / termMonths)
    : roundHalfUp((principalCents * r) / (1 - Math.pow(1 + r, -termMonths)));
  let balance = principalCents;
  let total = 0;
  let last = 0;
  for (let m = 1; m <= termMonths; m++) {
    const interest = roundHalfUp(balance * r);
    const due = m === termMonths ? balance + interest : Math.min(payment, balance + interest);
    balance = balance + interest - due;
    total += due;
    last = due;
  }
  return {
    principalCents, aprPercent, termMonths,
    paymentCents: payment, finalPaymentCents: last,
    totalPaidCents: total, interestCents: total - principalCents,
  };
}

export interface LeaseInput {
  /** Agreed value plus capitalized items, less cap cost reductions. */
  adjustedCapCostCents: Cents;
  residualCents: Cents;
  moneyFactor: number;
  termMonths: number;
}

export interface LeaseResult extends LeaseInput {
  depreciationCents: Cents;
  rentChargeCents: Cents;
  basePaymentCents: Cents;
  totalBasePaymentsCents: Cents;
}

export function leasePayment(input: LeaseInput): LeaseResult {
  const { adjustedCapCostCents: cap, residualCents: res, moneyFactor: mf, termMonths: n } = input;
  if (!Number.isInteger(cap) || !Number.isInteger(res) || cap < 0 || res < 0 || res > cap) throw new Error("lease_amounts_invalid");
  if (!Number.isInteger(n) || n < 1 || n > 120) throw new Error("term_invalid");
  if (!Number.isFinite(mf) || mf < 0 || mf > 0.02) throw new Error("money_factor_invalid");
  const depreciation = roundHalfUp((cap - res) / n);
  const rent = roundHalfUp((cap + res) * mf);
  const base = depreciation + rent;
  return { ...input, depreciationCents: depreciation, rentChargeCents: rent, basePaymentCents: base, totalBasePaymentsCents: base * n };
}

export interface ProductLine { id: string; name: string; priceCents: Cents }

export interface ProductCostRow {
  id: string;
  name: string;
  priceCents: Cents;
  addedMonthlyCents: Cents;
  addedTotalCents: Cents;
}

export interface ProductComparison {
  without: { monthlyCents: Cents; totalCents: Cents };
  rows: ProductCostRow[];
  combined: { monthlyCents: Cents; totalCents: Cents; addedMonthlyCents: Cents; addedTotalCents: Cents };
}

/** Monthly and total cost with and without each optional product, financed. */
export function compareFinancedProducts(baseFinancedCents: Cents, products: ProductLine[], aprPercent: number, termMonths: number): ProductComparison {
  const base = loanSchedule(baseFinancedCents, aprPercent, termMonths);
  const rows = products.map((p) => {
    const w = loanSchedule(baseFinancedCents + p.priceCents, aprPercent, termMonths);
    return {
      id: p.id, name: p.name, priceCents: p.priceCents,
      addedMonthlyCents: w.paymentCents - base.paymentCents,
      addedTotalCents: w.totalPaidCents - base.totalPaidCents,
    };
  });
  const all = loanSchedule(baseFinancedCents + products.reduce((s, p) => s + p.priceCents, 0), aprPercent, termMonths);
  return {
    without: { monthlyCents: base.paymentCents, totalCents: base.totalPaidCents },
    rows,
    combined: {
      monthlyCents: all.paymentCents, totalCents: all.totalPaidCents,
      addedMonthlyCents: all.paymentCents - base.paymentCents,
      addedTotalCents: all.totalPaidCents - base.totalPaidCents,
    },
  };
}

export type ReconciliationOutcome = "matches_advertised" | "below_advertised" | "above_advertised" | "no_website_evidence";

export const RECONCILIATION_REASON_MIN = 20;

/** Mirrors fi_record_price_reconciliation so the screen can say what will be recorded. */
export function classifyReconciliation(advertisedCents: Cents | null, agreedCents: Cents, reason: string | null): {
  outcome: ReconciliationOutcome; differenceCents: Cents | null; blocksFinalization: boolean;
} {
  if (advertisedCents === null) {
    return { outcome: "no_website_evidence", differenceCents: null, blocksFinalization: (reason ?? "").trim().length < RECONCILIATION_REASON_MIN };
  }
  const diff = agreedCents - advertisedCents;
  if (diff === 0) return { outcome: "matches_advertised", differenceCents: 0, blocksFinalization: false };
  if (diff < 0) return { outcome: "below_advertised", differenceCents: diff, blocksFinalization: false };
  return { outcome: "above_advertised", differenceCents: diff, blocksFinalization: true };
}
