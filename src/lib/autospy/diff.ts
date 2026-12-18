import type { ISOTime, ObservationPrice, PriceChange } from "./contracts.ts";

// Change detection between two fresh observations of one competitor listing.
// A first observation is a baseline. A refetch whose source-observed time did
// not advance is not a new snapshot. A new listing is not a price cut, a
// missing listing is not a sale, and a change in fee, scenario, basis or source
// is a changed offer, not a clean drop. The exact edit time is never known; an
// event carries the interval between the two observations.

export interface Observation {
  id: string;
  provider: string;
  competitorRooftopId: string;
  listingInstanceId: string;
  vin: string;
  observedAt: ISOTime | null;
  fetchedAt: ISOTime;
  price: ObservationPrice;
}

export type DiffOutcome =
  | { kind: "baseline"; reason: "first_observation" | "listing_identity_changed" | "source_changed" }
  | { kind: "no_new_observation" }
  | { kind: "unchanged" }
  | { kind: "not_comparable"; reason: string }
  | { kind: "change"; event: PriceChange };

const sameReasons = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");

export function changeEventId(prev: Observation, next: Observation, metric: PriceChange["metric"]): string {
  return ["chg", next.competitorRooftopId, next.listingInstanceId, next.vin, metric, next.price.basisVersion, prev.id, next.id].join(":");
}

export function detectChange(prev: Observation | null, next: Observation): DiffOutcome {
  if (!prev) return { kind: "baseline", reason: "first_observation" };
  if (prev.competitorRooftopId !== next.competitorRooftopId || prev.listingInstanceId !== next.listingInstanceId || prev.vin !== next.vin) {
    return { kind: "baseline", reason: "listing_identity_changed" };
  }
  if (prev.provider !== next.provider) return { kind: "baseline", reason: "source_changed" };
  const tp = prev.observedAt ? Date.parse(prev.observedAt) : NaN;
  const tn = next.observedAt ? Date.parse(next.observedAt) : NaN;
  if (!Number.isFinite(tn) || !Number.isFinite(tp) || tn <= tp) return { kind: "no_new_observation" };

  const a = prev.price;
  const b = next.price;
  let metric: PriceChange["metric"];
  let oldCents: number | null;
  let newCents: number | null;
  let clean: boolean;
  if (a.basis === "verified" && b.basis === "verified" && a.basisVersion === b.basisVersion && a.scenario === b.scenario) {
    metric = "verified_comparable_total";
    oldCents = a.comparableTotalCents;
    newCents = b.comparableTotalCents;
    // The headline and the total both moved by the same amount only when the
    // fee and discount facts held still; otherwise the offer itself changed.
    clean = a.mandatoryChargesOutsideHeadlineCents === b.mandatoryChargesOutsideHeadlineCents
      && a.conditionalDiscountsEmbeddedCents === b.conditionalDiscountsEmbeddedCents;
  } else {
    metric = "advertised";
    oldCents = a.advertisedCents;
    newCents = b.advertisedCents;
    clean = a.basis === b.basis && a.scenario === b.scenario && a.basisVersion === b.basisVersion && sameReasons(a.reasons, b.reasons)
      && a.mandatoryChargesOutsideHeadlineCents === b.mandatoryChargesOutsideHeadlineCents
      && a.conditionalDiscountsEmbeddedCents === b.conditionalDiscountsEmbeddedCents;
  }
  if (oldCents == null || newCents == null) return { kind: "not_comparable", reason: oldCents == null ? "old_price_invalid" : "new_price_invalid" };
  if (oldCents === newCents) return clean ? { kind: "unchanged" } : { kind: "not_comparable", reason: "offer_terms_changed_price_same" };

  const classification: PriceChange["classification"] = !clean ? "changed_offer" : newCents < oldCents ? "price_decrease" : "price_increase";
  return {
    kind: "change",
    event: {
      id: changeEventId(prev, next, metric),
      oldObservationId: prev.id,
      newObservationId: next.id,
      competitorRooftopId: next.competitorRooftopId,
      competitorListingId: next.listingInstanceId,
      vin: next.vin,
      metric,
      currency: "USD",
      oldCents,
      newCents,
      decreaseCents: oldCents - newCents,
      observedWindow: { from: prev.observedAt as string, to: next.observedAt as string },
      classification,
      basisVersion: b.basisVersion,
      affectedOwnListingIds: [],
    },
  };
}
