// National preview pricing engine. Pure functions over synthetic fixtures only:
// every money value is integer cents, unknown stays null, and nothing here
// reads, writes or calls a provider.

export type Cents = number;
export type Mode = "price" | "discount";
export type PositionStatus = "behind" | "slight" | "inline" | "competitive" | "gross" | "missing";
export type EquipmentState = "included" | "absent" | "unknown";
export type MatchTier = "exact" | "similar" | "ineligible" | "unknown";

export const dollars = (d: number): Cents => Math.round(d * 100);
export const toDollars = (c: Cents): number => c / 100;

export interface Policy {
  version: string;
  behindAtOrBelow: Cents;
  slightBelow: Cents;
  inlineWithin: Cents;
  grossAtOrAbove: Cents;
  retainAdvantage: Cents;
  maxIncrease: Cents;
  noIncreaseOverAgeDays: number | null;
  freshHours: number;
}

export const DEFAULT_POLICY: Policy = {
  version: "preview-policy-1",
  behindAtOrBelow: -30000,
  slightBelow: -10000,
  inlineWithin: 10000,
  grossAtOrAbove: 30000,
  retainAdvantage: 20000,
  maxIncrease: 200000,
  noIncreaseOverAgeDays: null,
  freshHours: 36,
};

export interface OwnVehicle {
  id: string;
  stock: string;
  vinRef: string;
  rooftopId: string;
  oem: string;
  modelYear: number;
  model: string;
  trim: string;
  drivetrain: string;
  condition: "new" | "used" | "demo";
  status: "active" | "retired";
  msrp: Cents | null;
  advertised: Cents;
  mandatoryFeesNotIncluded: Cents | null;
  ageDays: number | null;
  art: string;
  equipment: Record<string, EquipmentState>;
}

export interface Dealer {
  id: string;
  name: string;
  distanceMiles: number;
  approved: boolean;
  sister?: boolean;
}

export interface Observation {
  id: string;
  dealerId: string;
  providerListingId: string;
  forVehicleId: string;
  oem: string;
  modelYear: number;
  model: string;
  trim: string;
  drivetrain: string;
  condition: "new" | "used" | "demo";
  available: boolean;
  msrp: Cents | null;
  advertised: Cents | null;
  mandatoryFeesNotIncluded: Cents | null;
  includedIneligibleRebate: Cents | null;
  conditionalIncentivesKnown: boolean;
  equipment: Record<string, EquipmentState>;
  observedAt: string;
  sourceUri: string | null;
  rights: "display_and_link" | "link_only" | "none";
  contentHash: string;
}

export interface MatchResult {
  tier: MatchTier;
  reasons: string[];
}

const hoursBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 3_600_000;

export function matchObservation(own: OwnVehicle, obs: Observation, asOf: string, policy: Policy = DEFAULT_POLICY): MatchResult {
  const reasons: string[] = [];
  if (own.condition !== "new" || own.status !== "active") reasons.push("own_vehicle_not_new_active");
  if (obs.condition !== "new") reasons.push(`competitor_${obs.condition}`);
  if (!obs.available) reasons.push("not_available");
  if (obs.oem !== own.oem) reasons.push("different_oem");
  if (obs.modelYear !== own.modelYear) reasons.push("different_model_year");
  if (obs.model !== own.model) reasons.push("different_model");
  if (hoursBetween(obs.observedAt, asOf) > policy.freshHours) reasons.push("stale_observation");
  if (reasons.length) return { tier: "ineligible", reasons };
  if (obs.trim !== own.trim) return { tier: "ineligible", reasons: ["different_trim"] };
  if (obs.drivetrain !== own.drivetrain) return { tier: "ineligible", reasons: ["different_drivetrain"] };
  const keys = new Set([...Object.keys(own.equipment), ...Object.keys(obs.equipment)]);
  let unknown = false;
  let differs = false;
  for (const k of keys) {
    const a = own.equipment[k] ?? "unknown";
    const b = obs.equipment[k] ?? "unknown";
    if (a === "unknown" || b === "unknown") unknown = true;
    else if (a !== b) differs = true;
  }
  if (differs) return { tier: "similar", reasons: ["factory_equipment_differs"] };
  if (unknown) return { tier: "unknown", reasons: ["factory_equipment_unknown"] };
  return { tier: "exact", reasons: ["same_oem_year_model_trim_drivetrain_equipment"] };
}

export function comparablePrice(o: { advertised: Cents | null; mandatoryFeesNotIncluded: Cents | null; includedIneligibleRebate?: Cents | null; conditionalIncentivesKnown?: boolean }): Cents | null {
  if (o.advertised === null || o.mandatoryFeesNotIncluded === null) return null;
  if (o.conditionalIncentivesKnown === false) return null;
  const rebate = o.includedIneligibleRebate ?? 0;
  if (rebate === null) return null;
  return o.advertised + o.mandatoryFeesNotIncluded + rebate;
}

export const advertisedDiscount = (msrp: Cents | null, advertised: Cents | null): Cents | null =>
  msrp === null || advertised === null ? null : msrp - advertised;

export interface QualifiedOffer {
  obs: Observation;
  dealer: Dealer;
  match: MatchResult;
  comparable: Cents | null;
  discount: Cents | null;
  priceDifference: Cents | null;
}

export interface VehiclePosition {
  vehicle: OwnVehicle;
  ownComparable: Cents | null;
  ownDiscount: Cents | null;
  priceGap: Cents | null;
  discountGap: Cents | null;
  priceLeaderId: string | null;
  discountLeaderId: string | null;
  qualifying: QualifiedOffer[];
  excluded: QualifiedOffer[];
  proposal: Cents;
  proposalReasons: string[];
  priceRank: number | null;
  discountRank: number | null;
}

const byDealerThenId = (a: QualifiedOffer, b: QualifiedOffer) =>
  a.dealer.id.localeCompare(b.dealer.id) || a.obs.id.localeCompare(b.obs.id);

export function proposeIncrease(v: OwnVehicle, priceGap: Cents | null, policy: Policy = DEFAULT_POLICY): { amount: Cents; reasons: string[] } {
  if (priceGap === null) return { amount: 0, reasons: ["no_qualifying_comparison"] };
  if (priceGap < policy.grossAtOrAbove) return { amount: 0, reasons: ["advantage_below_review_threshold"] };
  if (policy.noIncreaseOverAgeDays !== null && v.ageDays !== null && v.ageDays > policy.noIncreaseOverAgeDays) return { amount: 0, reasons: ["aged_unit_hold"] };
  const amount = Math.min(priceGap - policy.retainAdvantage, policy.maxIncrease);
  return amount > 0 ? { amount, reasons: ["keeps_advantage_after_increase"] } : { amount: 0, reasons: ["no_positive_proposal"] };
}

export function positionVehicle(v: OwnVehicle, observations: Observation[], dealers: Dealer[], asOf: string, policy: Policy = DEFAULT_POLICY): VehiclePosition {
  const dealerById = new Map(dealers.map((d) => [d.id, d]));
  const seen = new Set<string>();
  const qualifying: QualifiedOffer[] = [];
  const excluded: QualifiedOffer[] = [];
  const ownComparable = comparablePrice({ advertised: v.advertised, mandatoryFeesNotIncluded: v.mandatoryFeesNotIncluded });
  for (const obs of observations) {
    if (obs.forVehicleId !== v.id) continue;
    const dealer = dealerById.get(obs.dealerId);
    if (!dealer) continue;
    const comparable = comparablePrice(obs);
    const base: QualifiedOffer = {
      obs,
      dealer,
      match: matchObservation(v, obs, asOf, policy),
      comparable,
      discount: advertisedDiscount(obs.msrp, obs.advertised),
      priceDifference: comparable !== null && ownComparable !== null ? comparable - ownComparable : null,
    };
    const dupKey = `${obs.dealerId}|${obs.providerListingId}`;
    if (seen.has(dupKey)) {
      excluded.push({ ...base, match: { tier: "ineligible", reasons: ["duplicate_listing"] } });
      continue;
    }
    seen.add(dupKey);
    if (!dealer.approved || dealer.sister) {
      excluded.push({ ...base, match: { tier: "ineligible", reasons: [dealer.sister ? "sister_store" : "dealer_not_approved"] } });
      continue;
    }
    if (base.match.tier === "exact") qualifying.push(base);
    else excluded.push(base);
  }
  qualifying.sort(byDealerThenId);
  const priced = qualifying.filter((q) => q.comparable !== null);
  const discounted = v.msrp === null ? [] : qualifying.filter((q) => q.discount !== null);
  const ownDiscount = advertisedDiscount(v.msrp, v.advertised);
  let priceGap: Cents | null = null;
  let priceLeaderId: string | null = null;
  if (priced.length && ownComparable !== null) {
    const leader = [...priced].sort((a, b) => (a.comparable as number) - (b.comparable as number) || byDealerThenId(a, b))[0];
    priceGap = (leader.comparable as number) - ownComparable;
    priceLeaderId = leader.obs.id;
  }
  let discountGap: Cents | null = null;
  let discountLeaderId: string | null = null;
  if (discounted.length && ownDiscount !== null) {
    const leader = [...discounted].sort((a, b) => (b.discount as number) - (a.discount as number) || byDealerThenId(a, b))[0];
    discountGap = ownDiscount - (leader.discount as number);
    discountLeaderId = leader.obs.id;
  }
  const rankOf = (own: Cents | null, others: Cents[], lowerIsBetter: boolean) => {
    if (own === null || !others.length) return null;
    return 1 + others.filter((x) => (lowerIsBetter ? x < own : x > own)).length;
  };
  const { amount, reasons } = proposeIncrease(v, priceGap, policy);
  return {
    vehicle: v,
    ownComparable,
    ownDiscount,
    priceGap,
    discountGap,
    priceLeaderId,
    discountLeaderId,
    qualifying,
    excluded,
    proposal: amount,
    proposalReasons: reasons,
    priceRank: rankOf(ownComparable, priced.map((q) => q.comparable as number), true),
    discountRank: rankOf(ownDiscount, discounted.map((q) => q.discount as number), false),
  };
}

export const gapFor = (p: VehiclePosition, mode: Mode): Cents | null => (mode === "price" ? p.priceGap : p.discountGap);

export function classify(gap: Cents | null, proposal: Cents, policy: Policy = DEFAULT_POLICY): PositionStatus {
  if (gap === null) return "missing";
  if (gap <= policy.behindAtOrBelow) return "behind";
  if (gap < -policy.inlineWithin) return "slight";
  if (gap <= policy.inlineWithin) return "inline";
  if (gap >= policy.grossAtOrAbove && proposal > 0) return "gross";
  return "competitive";
}

export const STATUS_LABEL: Record<PositionStatus, string> = {
  behind: "Behind",
  slight: "Slightly behind",
  inline: "In line",
  competitive: "Competitive",
  gross: "Gross review",
  missing: "Evidence missing",
};

export interface GroupRow {
  key: string;
  model: string;
  trim: string;
  total: number;
  eligible: number;
  worst: VehiclePosition | null;
  worstGap: Cents | null;
  status: PositionStatus;
}

export function groupPositions(positions: VehiclePosition[], mode: Mode, policy: Policy = DEFAULT_POLICY): GroupRow[] {
  const groups = new Map<string, VehiclePosition[]>();
  for (const p of positions) {
    const key = `${p.vehicle.model} ${p.vehicle.trim}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const rows: GroupRow[] = [];
  for (const [key, list] of groups) {
    const eligible = list.filter((p) => gapFor(p, mode) !== null);
    const worst = eligible.length
      ? [...eligible].sort((a, b) => (gapFor(a, mode) as number) - (gapFor(b, mode) as number) || a.vehicle.id.localeCompare(b.vehicle.id))[0]
      : null;
    const worstGap = worst ? gapFor(worst, mode) : null;
    rows.push({
      key,
      model: list[0].vehicle.model,
      trim: list[0].vehicle.trim,
      total: list.length,
      eligible: eligible.length,
      worst,
      worstGap,
      status: classify(worstGap, worst?.proposal ?? 0, policy),
    });
  }
  return rows.sort((a, b) => {
    if (a.worstGap === null && b.worstGap === null) return a.key.localeCompare(b.key);
    if (a.worstGap === null) return 1;
    if (b.worstGap === null) return -1;
    return a.worstGap - b.worstGap || a.key.localeCompare(b.key);
  });
}

export interface Summary {
  total: number;
  eligible: number;
  excludedNoEvidence: number;
  material: number;
  mild: number;
  competitive: number;
  competitiveShare: number | null;
  grossOpportunity: Cents;
  grossCount: number;
}

export function summarize(positions: VehiclePosition[], mode: Mode = "price", policy: Policy = DEFAULT_POLICY): Summary {
  let material = 0;
  let mild = 0;
  let competitive = 0;
  let eligible = 0;
  let gross = 0;
  let grossCount = 0;
  for (const p of positions) {
    const s = classify(gapFor(p, mode), p.proposal, policy);
    if (s === "missing") continue;
    eligible += 1;
    if (s === "behind") material += 1;
    else if (s === "slight") mild += 1;
    else competitive += 1;
    if (p.proposal > 0) {
      gross += p.proposal;
      grossCount += 1;
    }
  }
  return {
    total: positions.length,
    eligible,
    excludedNoEvidence: positions.length - eligible,
    material,
    mild,
    competitive,
    competitiveShare: eligible ? competitive / eligible : null,
    grossOpportunity: gross,
    grossCount,
  };
}

export interface Scale {
  maxAbs: Cents;
  ticks: Cents[];
}

export function symmetricScale(values: (Cents | null)[], minimum: Cents = 150000, tick: Cents = 50000): Scale {
  const known = values.filter((v): v is number => v !== null).map(Math.abs);
  const raw = Math.max(minimum, ...known, 0);
  const maxAbs = Math.ceil(raw / tick) * tick;
  const ticks: Cents[] = [];
  for (let t = -maxAbs; t <= maxAbs; t += tick) ticks.push(t);
  return { maxAbs, ticks };
}

export function barGeometry(gap: Cents, scale: Scale, width: number): { x: number; w: number } {
  const center = width / 2;
  const unit = center / scale.maxAbs;
  return { x: center + Math.min(0, gap) * unit, w: Math.abs(gap) * unit };
}

export const AGE_BUCKETS = ["0-30", "31-60", "61-90", "91-120", "121+"] as const;

export function ageBuckets(vehicles: OwnVehicle[]): { counts: number[]; over90: number; unknown: number } {
  const counts = [0, 0, 0, 0, 0];
  let unknown = 0;
  for (const v of vehicles) {
    if (v.condition !== "new" || v.status !== "active") continue;
    const a = v.ageDays;
    if (a === null) {
      unknown += 1;
      continue;
    }
    counts[a <= 30 ? 0 : a <= 60 ? 1 : a <= 90 ? 2 : a <= 120 ? 3 : 4] += 1;
  }
  return { counts, over90: counts[3] + counts[4], unknown };
}

export function formatMoney(c: Cents | null, opts: { signed?: boolean } = {}): string {
  if (c === null) return "Unavailable";
  const abs = Math.abs(c);
  const whole = abs % 100 === 0;
  const s = (abs / 100).toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
  if (opts.signed) return c > 0 ? `+$${s}` : c < 0 ? `-$${s}` : "$0";
  return c < 0 ? `-$${s}` : `$${s}`;
}
