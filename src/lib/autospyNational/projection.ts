import { comparablePrice, type Cents, type VehiclePosition } from "./engine";

// Customer-safe MarketProof projection. Built from the same snapshot as the
// dealer screens; it carries no proposal, gross, policy, notes or assignment
// data, and it never drops a cheaper qualifying offer.

export interface CustomerOffer {
  dealerName: string;
  distanceMiles: number;
  comparablePrice: Cents;
  differenceFromOurs: Cents;
  capturedAt: string;
  sourceLink: string | null;
  matchSummary: string;
}

export interface CustomerProjection {
  revision: number;
  vehicle: { year: number; oem: string; model: string; trim: string; drivetrain: string; stock: string; art: string };
  ourPrice: Cents;
  offers: CustomerOffer[];
  observedDealers: number;
  approvedDealers: number;
  capturedAt: string;
  claim: { kind: "lowest" | "tied" | "higher" | "unavailable"; text: string; amount: Cents | null };
}

export function buildCustomerProjection(
  p: VehiclePosition,
  meta: { revision: number; capturedAt: string; checked: number; approved: number; quality: "complete" | "partial" | "stale" },
): CustomerProjection {
  const v = p.vehicle;
  const ours = p.ownComparable ?? v.advertised;
  const offers: CustomerOffer[] = p.qualifying
    .filter((q) => q.comparable !== null)
    .map((q) => ({
      dealerName: q.dealer.name,
      distanceMiles: q.dealer.distanceMiles,
      comparablePrice: q.comparable as number,
      differenceFromOurs: (q.comparable as number) - ours,
      capturedAt: q.obs.observedAt,
      sourceLink: q.obs.rights === "none" ? null : q.obs.sourceUri,
      matchSummary: `${q.obs.trim} ${q.obs.drivetrain}, matching factory equipment`,
    }))
    .sort((a, b) => a.comparablePrice - b.comparablePrice || a.dealerName.localeCompare(b.dealerName));
  const label = `${v.model} ${titleCase(v.trim)} ${v.drivetrain}`;
  let claim: CustomerProjection["claim"];
  if (meta.quality !== "complete" || meta.checked < meta.approved || offers.length === 0) {
    claim = {
      kind: "unavailable",
      amount: null,
      text:
        offers.length === 0
          ? "Comparison unavailable: no qualifying matching offers were observed."
          : meta.quality === "stale"
            ? "Comparison unavailable: today's market check has not completed, so no current market-position claim is made."
            : `Comparison limited: ${meta.checked} of ${meta.approved} approved dealers were checked, so no market-position claim is made.`,
    };
  } else {
    const next = offers[0];
    const diff = next.comparablePrice - ours;
    claim =
      diff > 0
        ? { kind: "lowest", amount: diff, text: `Our price is ${money(diff)} below the next-lowest of ${offers.length} qualifying matching ${label} offers observed.` }
        : diff === 0
          ? { kind: "tied", amount: 0, text: `Our price ties the lowest of ${offers.length} qualifying matching ${label} offers observed.` }
          : { kind: "higher", amount: diff, text: `${next.dealerName} is advertising a matching ${label} for ${money(-diff)} less. Ask us to review options with you.` };
  }
  return {
    revision: meta.revision,
    vehicle: { year: v.modelYear, oem: v.oem, model: v.model, trim: v.trim, drivetrain: v.drivetrain, stock: v.stock, art: v.art },
    ourPrice: ours,
    offers,
    observedDealers: meta.checked,
    approvedDealers: meta.approved,
    capturedAt: meta.capturedAt,
    claim,
  };
}

export interface OfferCase {
  ourPrice: Cents;
  advertised: Cents;
  mandatoryFee: Cents | null;
  ineligibleRebate: Cents | null;
  equipmentKnown: boolean;
}

export function compareOffer(c: OfferCase) {
  const adjusted = comparablePrice({ advertised: c.advertised, mandatoryFeesNotIncluded: c.mandatoryFee, includedIneligibleRebate: c.ineligibleRebate });
  const difference = adjusted === null ? null : adjusted - c.ourPrice;
  return {
    adjusted,
    difference,
    priceOnly: !c.equipmentKnown,
    statement:
      difference === null
        ? "Comparison incomplete: a mandatory fee or condition on this offer is unknown."
        : difference > 0
          ? `After adjustments, our price is ${money(difference)} less.${c.equipmentKnown ? "" : " Equipment is unknown, so this is a price-only comparison, not an exact match."}`
          : difference < 0
            ? `After adjustments, this offer is ${money(-difference)} less than ours.`
            : "After adjustments, the prices are the same.",
  };
}

const titleCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const money = (c: Cents) => `$${(c / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
