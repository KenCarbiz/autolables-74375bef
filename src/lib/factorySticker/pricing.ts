import type { PriceStatus, ReconciliationStatus, StickerPricing } from "./types.ts";

export class PricingInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PricingInputError";
  }
}

// ── Factory MSRP audit ───────────────────────────────────────────────
//
// One reading of a manufacturer price record, shared by every sticker path:
// the orchestrator (normalize.ts → autoPublish.reconcileMsrp) and the library
// normalizer (normalizeNeovin → reconcileMsrp below). Every source figure is
// checked on its own and reported under its own label:
//
//   1. the sum of unique installed items: a package counts once and its
//      contents are never priced, a credit is negative, an explicit $0 stays
//      0, an unknown price is listed and never zeroed, an item the provider
//      did not verify on this VIN is listed and left out, and a
//      dealer-installed item is listed and kept out of the factory subtotal;
//   2. the provider's installed-options subtotal;
//   3. the calculated total: base + itemized + destination (+ a labelled,
//      source-stated gas-guzzler or import charge);
//   4. the provider's combined total;
//   5. each labelled reference total (build_specs_msrp, mc_msrp, oem_msrp,
//      original_msrp), compared one by one and never merged or chosen to
//      make the arithmetic agree.
//
// The provider's combined total is normally built from the same itemization
// the audit sums, so agreeing with it proves only that the provider can add.
// A total is MATCHED only when every comparison agrees and nothing in the
// itemization is unknown; a calculated total with nothing to check it against
// is CALCULATED_UNVERIFIED, never MATCHED. Provider confidence and a
// successful decode are not evidence of agreement and are not read here.
// Inventory-feed prices (mc_attributes.msrp / price) are never an input.

export type MsrpAuditStatus =
  | "MATCHED"
  | "MINOR_VARIANCE"
  | "REVIEW_REQUIRED"
  | "INSUFFICIENT_DATA"
  | "CALCULATED_UNVERIFIED";

export type MsrpReasonCode =
  | "base_msrp_missing"
  | "destination_missing"
  | "installed_item_unpriced"
  | "installed_code_without_detail"
  | "installed_item_conflict"
  | "options_subtotal_differs"
  | "combined_total_differs"
  | `reference_total_differs:${string}`
  | "provider_record_partial"
  | "provider_record_non_us_market"
  | "paint_charge_not_itemized"
  | "unverified_items_present";

/** Reasons that leave the itemization itself unproven: any one holds the total for review. */
const ITEMIZATION_GAPS: ReadonlySet<string> = new Set([
  "provider_record_non_us_market",
  "installed_item_unpriced",
  "installed_code_without_detail",
  "installed_item_conflict",
  "paint_charge_not_itemized",
]);

export const REFERENCE_TOTAL_LABELS = ["build_specs_msrp", "mc_msrp", "oem_msrp", "original_msrp"] as const;

/** Exact-match tolerance, in cents. */
export const MSRP_MATCH_TOLERANCE_CENTS = 500;
/** Above this a difference is a discrepancy a person has to look at. */
export const MSRP_MINOR_TOLERANCE_CENTS = 10_000;

export interface MsrpAuditItem {
  code?: string | null;
  name: string;
  /** package | option | paint | interior | credit | other, as the extractor classified it. */
  kind?: string | null;
  providerType?: string | null;
  /** Original MSRP as supplied: null unknown, 0 explicit no charge, negative a credit. */
  msrp: number | null;
  /** Sale price as separately supplied; never substituted for msrp. */
  salePrice?: number | null;
  verified?: boolean | null;
  dealerInstalled?: boolean;
  /** Explicitly included with the vehicle: neither priced nor unknown. */
  included?: boolean;
  /** The source prints this item on the sticker without a price; not a gap. */
  unpricedOnSticker?: boolean;
  /** Package contents; never priced. */
  contents?: string[];
}

export interface MsrpAuditInput {
  baseMsrp?: number | null;
  destinationCharge?: number | null;
  /** Installed items. When absent, `itemizedMsrp` stands in for their sum. */
  items?: MsrpAuditItem[];
  itemizedMsrp?: number | null;
  /** Port-installed accessories, itemized separately and part of the total. */
  portOptionsTotal?: number | null;
  /** Charges the manufacturer price record states as part of the total (gas-guzzler tax, import charge), by label. */
  charges?: Record<string, number | null | undefined>;
  /** Other labelled taxes and discounts on the record: reported, never applied to MSRP. */
  otherTaxes?: Record<string, number>;
  discounts?: Record<string, number>;
  /** Provider installed-options subtotal (installed_options_msrp). */
  providerOptionsTotal?: number | null;
  /** Provider combined total (combined_msrp / build_sheet.pricing.total_msrp). */
  providerCombinedTotal?: number | null;
  /** Labelled provider reference totals, keyed by the provider's own names. */
  referenceTotals?: Record<string, number | null | undefined>;
  /** The provider's msrp_label: which figure it presents as the MSRP. */
  msrpLabel?: string | null;
  /** exterior_color.msrp: a reference to an installed paint charge, never added. */
  exteriorColorMsrp?: number | null;
  /** Installed codes the provider lists without a detail row. */
  codesWithoutDetail?: string[];
  /** Items the extractor saw with disagreeing values across collections. */
  conflictedItems?: string[];
  /** The provider marks its record partial (record_source partial_*). */
  recordPartial?: boolean;
  /** The decode record's market ("USA", "CA"). A record from another market
   *  can carry another currency and that market's equipment, so it never
   *  prints as this vehicle's US MSRP without review. */
  recordCountry?: string | null;
}

export type ComparisonStatus = "MATCHED" | "MINOR_VARIANCE" | "REVIEW_REQUIRED";

export interface MsrpComparison {
  label: string;
  role: "options_subtotal" | "combined_total" | "reference_total";
  stated: number;
  calculated: number;
  /** stated − calculated. */
  difference: number;
  status: ComparisonStatus;
  /** The provider's msrp_label names this figure. */
  msrpLabel?: true;
  /** Options subtotal only, when sale prices differ from MSRP: the sale-price sum. */
  salePriceSum?: number;
  salePriceMatches?: boolean;
  /** Listed figures whose sum equals the difference exactly (never applied). */
  explainedBy?: string;
}

export interface MsrpAudit {
  status: MsrpAuditStatus;
  reasons: string[];
  baseMsrp: number | null;
  destinationCharge: number | null;
  /** Factory itemized MSRP sum; null when no installed item carries a price. */
  itemizedMsrp: number | null;
  /** Sale-price sum over the same items; present only when a sale price differs. */
  itemizedSalePrice: number | null;
  /** Which sum, if either, equals the provider subtotal. Null without a subtotal. */
  subtotalBasis: "msrp" | "sale_price" | "neither" | null;
  calculatedTotal: number | null;
  charges: Array<{ label: string; amount: number }>;
  otherTaxes: Array<{ label: string; amount: number }>;
  discounts: Array<{ label: string; amount: number }>;
  comparisons: MsrpComparison[];
  items: {
    counted: string[];
    noCharge: string[];
    credits: Array<{ item: string; amount: number }>;
    unpriced: string[];
    unverified: string[];
    dealerInstalled: Array<{ item: string; msrp: number | null }>;
    packageContents: string[];
    duplicates: string[];
    conflicts: string[];
    codesWithoutDetail: string[];
  };
  paint: { exteriorColorMsrp: number | null; itemized: boolean | null };
  /** Largest absolute difference across the comparisons that disagree (else all), in cents. */
  differenceCents: number | null;
  calculatedCents: number | null;
  /** Provider combined total, in cents. */
  statedCents: number | null;
}

const comboNameKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Some decodes list a combined option ("Two-Tone + Super Premium Paint",
 * $1,900) beside the options it combines ("Two-Tone Paint" $1,000, "Super
 * Premium Paint" $900), which counts the paint twice and breaks the MSRP
 * reconciliation. A component is dropped only when every part of the combined
 * name is found in a separate option and those prices add up exactly to the
 * combined price; anything less certain is left for review. Returns the
 * indexes of the components to drop.
 */
export function comboComponentIndexes(options: Array<{ name: string; msrp: number | null }>): Set<number> {
  const drop = new Set<number>();
  options.forEach((combo, ci) => {
    if (combo.msrp == null || !combo.name.includes("+") || drop.has(ci)) return;
    const parts = combo.name.split("+").map(comboNameKey).filter(Boolean);
    if (parts.length < 2) return;
    const used: number[] = [];
    for (const part of parts) {
      const idx = options.findIndex((o, i) => i !== ci && !used.includes(i) && !drop.has(i) && o.msrp != null && !o.name.includes("+")
        && comboNameKey(o.name).includes(part));
      if (idx < 0) return;
      used.push(idx);
    }
    if (used.reduce((a, i) => a + (options[i].msrp as number), 0) === combo.msrp) used.forEach((i) => drop.add(i));
  });
  return drop;
}

export function dropComboComponents<T extends { name: string; msrp: number | null }>(options: T[]): T[] {
  const drop = comboComponentIndexes(options);
  return drop.size ? options.filter((_, i) => !drop.has(i)) : options;
}

/** Integer cents, so sums are exact; dollars are converted once, at the edge. */
export const toCents = (dollars: number | null | undefined): number | null => {
  if (dollars === null || dollars === undefined) return null;
  const n = Number(dollars);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
};

export const fromCents = (cents: number | null): number | null =>
  cents === null ? null : Math.round(cents) / 100;

const dollars = (cents: number): number => Math.round(cents) / 100;

const positiveCents = (v: number | null | undefined): number | null => {
  const c = toCents(v);
  return c !== null && c > 0 ? c : null;
};

const nonNegativeCents = (v: number | null | undefined): number | null => {
  const c = toCents(v);
  return c !== null && c >= 0 ? c : null;
};

const normalizedName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const compare = (statedCents: number, calculatedCents: number): ComparisonStatus => {
  const abs = Math.abs(statedCents - calculatedCents);
  return abs <= MSRP_MATCH_TOLERANCE_CENTS ? "MATCHED"
    : abs <= MSRP_MINOR_TOLERANCE_CENTS ? "MINOR_VARIANCE"
    : "REVIEW_REQUIRED";
};

const isPaint = (item: MsrpAuditItem): boolean =>
  /^paint$/i.test(String(item.kind ?? "")) || /^paint$/i.test(String(item.providerType ?? ""))
  || /\bpaint\b/i.test(item.name);

const labelOf = (item: MsrpAuditItem): string => {
  const code = String(item.code ?? "").trim();
  return code ? `${code} ${item.name.trim()}` : item.name.trim();
};

export function auditFactoryMsrp(input: MsrpAuditInput): MsrpAudit {
  const reasons: string[] = [];
  const reason = (code: string) => { if (!reasons.includes(code)) reasons.push(code); };

  const baseCents = positiveCents(input.baseMsrp);
  const destinationCents = nonNegativeCents(input.destinationCharge);
  if (baseCents === null) reason("base_msrp_missing");
  if (destinationCents === null) reason("destination_missing");

  const counted: Array<{ item: MsrpAuditItem; label: string; msrp: number | null; sale: number | null }> = [];
  const unverified: Array<{ label: string; msrp: number | null }> = [];
  const dealerInstalled: Array<{ label: string; msrp: number | null }> = [];
  const duplicates: string[] = [];
  const conflicts: string[] = [...(input.conflictedItems ?? [])];
  const packageContents: string[] = [];

  const items = input.items ?? [];
  const contentNames = new Set(
    items.flatMap((i) => (i.contents ?? []).map((c) => normalizedName(String(c ?? "")))).filter(Boolean),
  );
  const byKey = new Map<string, { msrp: number | null; label: string }>();
  for (const item of items) {
    const name = String(item.name ?? "").trim();
    if (!name) continue;
    const label = labelOf(item);
    const msrp = toCents(item.msrp);
    if (item.verified === false) { unverified.push({ label, msrp }); continue; }
    if (item.dealerInstalled) { dealerInstalled.push({ label, msrp }); continue; }
    const isPackage = /package/i.test(String(item.kind ?? "")) || (item.contents?.length ?? 0) > 0;
    if (!isPackage && contentNames.has(normalizedName(name))) {
      packageContents.push(label);
      if (msrp !== null && msrp !== 0) conflicts.push(label);
      continue;
    }
    const code = String(item.code ?? "").trim().toUpperCase();
    const key = code ? `code:${code}` : `name:${normalizedName(name)}`;
    const prior = byKey.get(key);
    if (prior) {
      duplicates.push(label);
      if (prior.msrp !== null && msrp !== null && prior.msrp !== msrp) conflicts.push(label);
      continue;
    }
    byKey.set(key, { msrp, label });
    counted.push({ item, label, msrp, sale: toCents(item.salePrice) });
  }

  const noCharge: string[] = [];
  const credits: Array<{ item: string; amount: number }> = [];
  const unpriced: string[] = [];
  let msrpSum = 0;
  let saleSum = 0;
  let pricedCount = 0;
  let saleDiffers = false;
  for (const c of counted) {
    if (c.item.included) { noCharge.push(c.label); continue; }
    if (c.msrp === null) {
      if (!c.item.unpricedOnSticker) unpriced.push(c.label);
      continue;
    }
    pricedCount += 1;
    msrpSum += c.msrp;
    saleSum += c.sale ?? c.msrp;
    if (c.sale !== null && c.sale !== c.msrp) saleDiffers = true;
    if (c.msrp === 0) noCharge.push(c.label);
    if (c.msrp < 0) credits.push({ item: c.label, amount: dollars(c.msrp) });
  }
  const itemizedCents = input.items !== undefined
    ? (pricedCount > 0 ? msrpSum : null)
    : toCents(input.itemizedMsrp);
  const itemizedSaleCents = input.items !== undefined && saleDiffers ? saleSum : null;

  const codesWithoutDetail = [...new Set((input.codesWithoutDetail ?? []).map((c) => String(c).trim()).filter(Boolean))];
  if (unpriced.length) reason("installed_item_unpriced");
  if (codesWithoutDetail.length) reason("installed_code_without_detail");
  if (conflicts.length) reason("installed_item_conflict");
  if (unverified.length) reason("unverified_items_present");

  const labelled = (rec: Record<string, number | null | undefined> | undefined, keep: (c: number) => boolean) =>
    Object.entries(rec ?? {})
      .map(([label, v]) => ({ label, cents: toCents(v) }))
      .filter((e): e is { label: string; cents: number } => e.cents !== null && keep(e.cents));
  const charges = labelled(input.charges, (c) => c > 0);
  const otherTaxes = labelled(input.otherTaxes, (c) => c !== 0);
  const discounts = labelled(input.discounts, (c) => c !== 0);
  const portCents = toCents(input.portOptionsTotal) ?? 0;

  const calculatedCents = baseCents === null ? null
    : baseCents + (itemizedCents ?? 0) + portCents + (destinationCents ?? 0)
      + charges.reduce((s, c) => s + c.cents, 0);

  // A difference is "explained" only when a listed, excluded figure equals it
  // to the cent. The explanation is reported; it is never applied.
  const sum = (xs: Array<{ msrp: number | null } | { cents: number }>) =>
    xs.reduce((s, x) => s + ("cents" in x ? x.cents : (x.msrp ?? 0)), 0);
  const explanations: Array<[string, number]> = [
    ["unverified_items", sum(unverified)],
    ["dealer_installed_items", sum(dealerInstalled)],
    ["discounts", sum(discounts)],
    ["other_taxes", sum(otherTaxes)],
  ];
  const explain = (diff: number): string | undefined => {
    if (diff === 0) return undefined;
    const hit = explanations.find(([, total]) => total !== 0 && Math.abs(total) === Math.abs(diff));
    return hit?.[0];
  };

  const comparisons: MsrpComparison[] = [];
  const subtotalCents = toCents(input.providerOptionsTotal);
  let subtotalBasis: MsrpAudit["subtotalBasis"] = null;
  if (subtotalCents !== null) {
    const calc = itemizedCents ?? 0;
    const status = compare(subtotalCents, calc);
    const saleMatches = itemizedSaleCents !== null ? compare(subtotalCents, itemizedSaleCents) === "MATCHED" : undefined;
    subtotalBasis = status === "MATCHED" ? "msrp" : saleMatches ? "sale_price" : "neither";
    const explainedBy = status === "MATCHED" ? undefined : explain(subtotalCents - calc);
    comparisons.push({
      label: "installed_options_msrp", role: "options_subtotal",
      stated: dollars(subtotalCents), calculated: dollars(calc), difference: dollars(subtotalCents - calc), status,
      ...(itemizedSaleCents !== null ? { salePriceSum: dollars(itemizedSaleCents), salePriceMatches: !!saleMatches } : {}),
      ...(explainedBy ? { explainedBy } : {}),
    });
    if (status !== "MATCHED") reason("options_subtotal_differs");
  }

  const combinedCents = positiveCents(input.providerCombinedTotal);
  if (calculatedCents !== null) {
    if (combinedCents !== null) {
      const status = compare(combinedCents, calculatedCents);
      const explainedBy = status === "MATCHED" ? undefined : explain(combinedCents - calculatedCents);
      comparisons.push({
        label: "combined_msrp", role: "combined_total",
        stated: dollars(combinedCents), calculated: dollars(calculatedCents),
        difference: dollars(combinedCents - calculatedCents), status,
        ...(explainedBy ? { explainedBy } : {}),
      });
      if (status !== "MATCHED") reason("combined_total_differs");
    }
    for (const label of REFERENCE_TOTAL_LABELS) {
      const refCents = positiveCents(input.referenceTotals?.[label]);
      if (refCents === null) continue;
      const status = compare(refCents, calculatedCents);
      const explainedBy = status === "MATCHED" ? undefined : explain(refCents - calculatedCents);
      comparisons.push({
        label, role: "reference_total",
        stated: dollars(refCents), calculated: dollars(calculatedCents),
        difference: dollars(refCents - calculatedCents), status,
        ...(input.msrpLabel === label ? { msrpLabel: true as const } : {}),
        ...(explainedBy ? { explainedBy } : {}),
      });
      if (status !== "MATCHED") reason(`reference_total_differs:${label}`);
    }
  }

  const colorCents = positiveCents(input.exteriorColorMsrp);
  let paintItemized: boolean | null = null;
  if (colorCents !== null) {
    paintItemized = counted.some((c) => c.msrp === colorCents && isPaint(c.item));
    if (!paintItemized) reason("paint_charge_not_itemized");
  }

  // A partial provider record is only as good as an independent reference
  // that agrees with it; the combined total is built from the same rows.
  const independentlyConfirmed = comparisons.some((c) => c.role === "reference_total" && c.status === "MATCHED");
  if (input.recordPartial) reason("provider_record_partial");
  if (input.recordCountry && !/^(US|USA|UNITED STATES)$/i.test(input.recordCountry.trim())) reason("provider_record_non_us_market");

  const totals = comparisons.filter((c) => c.role !== "options_subtotal");
  const worst: ComparisonStatus | null = comparisons.some((c) => c.status === "REVIEW_REQUIRED") ? "REVIEW_REQUIRED"
    : comparisons.some((c) => c.status === "MINOR_VARIANCE") ? "MINOR_VARIANCE"
    : comparisons.length ? "MATCHED" : null;
  const gaps = reasons.some((r) => ITEMIZATION_GAPS.has(r)) || (!!input.recordPartial && !independentlyConfirmed);

  let status: MsrpAuditStatus;
  if (baseCents === null) status = "INSUFFICIENT_DATA";
  else if (worst === "REVIEW_REQUIRED" || gaps) status = "REVIEW_REQUIRED";
  else if (!totals.length) status = "CALCULATED_UNVERIFIED";
  else status = worst ?? "CALCULATED_UNVERIFIED";

  const diffs = (xs: MsrpComparison[]) => xs.map((c) => Math.abs(toCents(c.difference) ?? 0));
  const disagreeing = comparisons.filter((c) => c.status !== "MATCHED");
  const differenceCents = disagreeing.length ? Math.max(...diffs(disagreeing))
    : totals.length ? Math.max(...diffs(totals)) : null;

  return {
    status,
    reasons,
    baseMsrp: fromCents(baseCents),
    destinationCharge: fromCents(destinationCents),
    itemizedMsrp: fromCents(itemizedCents),
    itemizedSalePrice: fromCents(itemizedSaleCents),
    subtotalBasis,
    calculatedTotal: fromCents(calculatedCents),
    charges: charges.map((c) => ({ label: c.label, amount: dollars(c.cents) })),
    otherTaxes: otherTaxes.map((c) => ({ label: c.label, amount: dollars(c.cents) })),
    discounts: discounts.map((c) => ({ label: c.label, amount: dollars(c.cents) })),
    comparisons,
    items: {
      counted: counted.map((c) => c.label),
      noCharge,
      credits,
      unpriced,
      unverified: unverified.map((u) => u.label),
      dealerInstalled: dealerInstalled.map((d) => ({ item: d.label, msrp: fromCents(d.msrp) })),
      packageContents,
      duplicates,
      conflicts: [...new Set(conflicts)],
      codesWithoutDetail,
    },
    paint: { exteriorColorMsrp: fromCents(colorCents), itemized: paintItemized },
    differenceCents,
    calculatedCents,
    statedCents: combinedCents,
  };
}

/** One plain sentence per reason, for review text a dealer can act on. */
export function describeMsrpReasons(audit: MsrpAudit): string[] {
  const money = (n: number) => `$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const signed = (n: number) => `${n < 0 ? "-" : "+"}${money(n)}`;
  const byLabel = new Map(audit.comparisons.map((c) => [c.label, c]));
  return audit.reasons.map((code) => {
    const ref = code.startsWith("reference_total_differs:") ? byLabel.get(code.slice("reference_total_differs:".length)) : undefined;
    if (ref) {
      return `${code} (${ref.label} ${money(ref.stated)} vs calculated ${money(ref.calculated)}, ${signed(ref.difference)})`;
    }
    const c = code === "options_subtotal_differs" ? byLabel.get("installed_options_msrp")
      : code === "combined_total_differs" ? byLabel.get("combined_msrp") : undefined;
    if (c) {
      const basis = c.role === "options_subtotal" ? "itemized" : "calculated";
      return `${code} (${c.label} ${money(c.stated)} vs ${basis} ${money(c.calculated)}, ${signed(c.difference)})`;
    }
    const list = (xs: string[]) => xs.slice(0, 3).join("; ") + (xs.length > 3 ? `; and ${xs.length - 3} more` : "");
    if (code === "installed_item_unpriced") return `${code} (${list(audit.items.unpriced)})`;
    if (code === "installed_code_without_detail") return `${code} (${list(audit.items.codesWithoutDetail)})`;
    if (code === "installed_item_conflict") return `${code} (${list(audit.items.conflicts)})`;
    if (code === "unverified_items_present") return `${code} (${list(audit.items.unverified)})`;
    if (code === "provider_record_non_us_market") return `${code} (the saved decode is not a US-market record; its prices may be in another currency)`;
    if (code === "paint_charge_not_itemized" && audit.paint.exteriorColorMsrp !== null) {
      return `${code} (exterior color ${money(audit.paint.exteriorColorMsrp)} has no matching installed paint item)`;
    }
    return code;
  });
}

// ── Library normalizer wrapper ───────────────────────────────────────

export interface PricedComponent {
  name: string;
  price?: number;
  priceStatus: PriceStatus;
  oemCredit?: boolean;
  code?: string;
  /** Package contents; never priced. */
  contents?: string[];
  salePrice?: number;
  kind?: string;
  providerType?: string;
}

export interface MsrpReconciliationInput {
  baseMsrp?: number;
  destinationCharge?: number;
  /** Federal gas-guzzler tax, only when applicable to the exact vehicle and
   *  present on the manufacturer price record. Never estimated from MPG. */
  gasGuzzlerTax?: number;
  sourceReportedTotalMsrp?: number;
  packages: PricedComponent[];
  options: PricedComponent[];
  portOptions?: PricedComponent[];
  /** Audit-only inputs; see MsrpAuditInput. */
  providerOptionsTotal?: number;
  referenceTotals?: Record<string, number | undefined>;
  msrpLabel?: string;
  exteriorColorMsrp?: number;
  codesWithoutDetail?: string[];
  conflictedItems?: string[];
  recordPartial?: boolean;
  /** The decode record's market ("USA", "CA"). A record from another market
   *  can carry another currency and that market's equipment, so it never
   *  prints as this vehicle's US MSRP without review. */
  recordCountry?: string | null;
  unverifiedItems?: PricedComponent[];
  dealerInstalledItems?: PricedComponent[];
  otherTaxes?: Record<string, number>;
  discounts?: Record<string, number>;
}

export interface MsrpReconciliation extends StickerPricing {
  notes: string[];
  audit: MsrpAudit;
}

export const MATCHED_MAX_DIFF = MSRP_MATCH_TOLERANCE_CENTS / 100;
export const MINOR_VARIATION_MAX_DIFF = MSRP_MINOR_TOLERANCE_CENTS / 100;

const round2 = (n: number): number => Math.round(n * 100) / 100;

const assertHeadlineAmount = (label: string, value: number | undefined): void => {
  if (value === undefined) return;
  if (!Number.isFinite(value)) throw new PricingInputError(`${label} must be a finite number`);
  if (value < 0) throw new PricingInputError(`${label} must not be negative`);
};

const sumPriced = (items: PricedComponent[], kind: string): number | undefined => {
  let sum = 0;
  let pricedCount = 0;
  for (const item of items) {
    if (item.price !== undefined) {
      if (!Number.isFinite(item.price)) {
        throw new PricingInputError(`${kind} "${item.name}" has a non-finite price`);
      }
      if (item.price < 0 && item.oemCredit !== true) {
        throw new PricingInputError(
          `${kind} "${item.name}" has a negative price and is not flagged oemCredit`,
        );
      }
    }
    if (item.priceStatus === "PRICED" && item.price !== undefined) {
      sum += item.price;
      pricedCount += 1;
    }
  }
  return pricedCount > 0 ? round2(sum) : undefined;
};

export function derivePriceStatus(raw: {
  price?: number;
  explicitIncluded?: boolean;
  explicitNoCharge?: boolean;
  oemCredit?: boolean;
}): { price?: number; priceStatus: PriceStatus } {
  if (raw.explicitIncluded === true) return { priceStatus: "INCLUDED" };
  if (raw.price === 0 || raw.explicitNoCharge === true) {
    return raw.price === 0 ? { price: 0, priceStatus: "NO_CHARGE" } : { priceStatus: "NO_CHARGE" };
  }
  if (raw.price !== undefined && Number.isFinite(raw.price)) {
    if (raw.price > 0) return { price: raw.price, priceStatus: "PRICED" };
    if (raw.price < 0 && raw.oemCredit === true) return { price: raw.price, priceStatus: "PRICED" };
  }
  return { priceStatus: "UNAVAILABLE" };
}

const toAuditItem = (c: PricedComponent, extra: Partial<MsrpAuditItem> = {}): MsrpAuditItem => ({
  name: c.name,
  ...(c.code ? { code: c.code } : {}),
  ...(c.kind ? { kind: c.kind } : {}),
  ...(c.providerType ? { providerType: c.providerType } : {}),
  ...(c.contents?.length ? { contents: c.contents } : {}),
  ...(c.salePrice !== undefined ? { salePrice: c.salePrice } : {}),
  msrp: c.priceStatus === "PRICED" && c.price !== undefined ? c.price
    : c.priceStatus === "NO_CHARGE" ? 0
    : c.price !== undefined && c.priceStatus !== "UNAVAILABLE" ? c.price : null,
  ...(c.priceStatus === "INCLUDED" ? { included: true } : {}),
  ...extra,
});

const libraryStatus = (s: MsrpAuditStatus): ReconciliationStatus =>
  s === "MINOR_VARIANCE" ? "MINOR_VARIATION" : s;

export function reconcileMsrp(input: MsrpReconciliationInput): MsrpReconciliation {
  assertHeadlineAmount("baseMsrp", input.baseMsrp);
  assertHeadlineAmount("destinationCharge", input.destinationCharge);
  assertHeadlineAmount("gasGuzzlerTax", input.gasGuzzlerTax);
  assertHeadlineAmount("sourceReportedTotalMsrp", input.sourceReportedTotalMsrp);

  const notes: string[] = [];
  const packagesTotal = sumPriced(input.packages, "package");
  const optionsTotal = sumPriced(input.options, "option");
  const portOptionsTotal = sumPriced(input.portOptions ?? [], "port option");
  const factoryInstalledTotal =
    packagesTotal === undefined && optionsTotal === undefined
      ? undefined
      : round2((packagesTotal ?? 0) + (optionsTotal ?? 0));

  const audit = auditFactoryMsrp({
    baseMsrp: input.baseMsrp ?? null,
    destinationCharge: input.destinationCharge ?? null,
    items: [
      ...input.packages.map((p) => toAuditItem(p, { kind: p.kind ?? "package" })),
      ...input.options.map((o) => toAuditItem(o)),
      ...(input.unverifiedItems ?? []).map((u) => toAuditItem(u, { verified: false })),
      ...(input.dealerInstalledItems ?? []).map((d) => toAuditItem(d, { dealerInstalled: true })),
    ],
    portOptionsTotal: portOptionsTotal ?? null,
    charges: input.gasGuzzlerTax !== undefined ? { gas_guzzler_tax: input.gasGuzzlerTax } : {},
    otherTaxes: input.otherTaxes,
    discounts: input.discounts,
    providerOptionsTotal: input.providerOptionsTotal ?? null,
    providerCombinedTotal: input.sourceReportedTotalMsrp ?? null,
    referenceTotals: input.referenceTotals,
    msrpLabel: input.msrpLabel ?? null,
    exteriorColorMsrp: input.exteriorColorMsrp ?? null,
    codesWithoutDetail: input.codesWithoutDetail,
    conflictedItems: input.conflictedItems,
    recordPartial: input.recordPartial,
    recordCountry: input.recordCountry,
  });

  const base: MsrpReconciliation = {
    currency: "USD",
    ...(input.baseMsrp !== undefined ? { baseMsrp: input.baseMsrp } : {}),
    ...(packagesTotal !== undefined ? { packagesTotal } : {}),
    ...(optionsTotal !== undefined ? { optionsTotal } : {}),
    ...(factoryInstalledTotal !== undefined ? { factoryInstalledTotal } : {}),
    ...(portOptionsTotal !== undefined ? { portOptionsTotal } : {}),
    ...(input.destinationCharge !== undefined ? { destinationCharge: input.destinationCharge } : {}),
    ...(input.gasGuzzlerTax !== undefined ? { gasGuzzlerTax: input.gasGuzzlerTax } : {}),
    ...(input.sourceReportedTotalMsrp !== undefined
      ? { sourceReportedTotalMsrp: input.sourceReportedTotalMsrp }
      : {}),
    ...(audit.calculatedTotal !== null ? { calculatedTotalMsrp: audit.calculatedTotal } : {}),
    reconciliationStatus: libraryStatus(audit.status),
    ...(audit.reasons.length ? { reconciliationReasons: audit.reasons } : {}),
    notes,
    audit,
  };

  if (input.baseMsrp === undefined) {
    notes.push("baseMsrp unavailable; total MSRP cannot be calculated");
    return base;
  }
  if (input.destinationCharge === undefined) {
    notes.push("destinationCharge unavailable; total calculated without it");
  }
  if (input.sourceReportedTotalMsrp === undefined) {
    notes.push("sourceReportedTotalMsrp unavailable; total calculated from components and not verified");
  } else if (audit.calculatedTotal !== null) {
    base.reconciliationDifference = round2(audit.calculatedTotal - input.sourceReportedTotalMsrp);
    if (input.destinationCharge === undefined && base.reconciliationDifference !== 0) {
      notes.push("difference may be an unreported destination charge");
    }
  }
  return base;
}
