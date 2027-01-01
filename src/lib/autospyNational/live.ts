import type { BuildIdentity } from "@/lib/autospy/match";
import { normDrivetrain } from "@/lib/autospy/match";
import type { ObservationPrice } from "@/lib/autospy/contracts";
import type { Dealer, EquipmentState, Observation, OwnVehicle } from "./engine";

// Adapter from the authenticated national_snapshot read to the engine inputs
// the dashboard already uses. Live data only: anything missing stays missing
// (null, excluded or "unknown"); nothing is filled from the demo fixture.

export interface LiveRun { status: string; reason: string | null; completedAt: string | null }
export interface LiveDealer { id: string; name: string; distanceMiles: number | null; lastRun: LiveRun | null }
export interface LiveOwn { id: string; vin: string; stockNumber: string | null; build: BuildIdentity; price: ObservationPrice; heroImageUrl: string | null; ageDays?: number | null }
export interface LiveObservation { id: string; dealerId: string; vin: string; observedAt: string; price: ObservationPrice | null; build: BuildIdentity | null; sourceUrl: string | null; msrpCents: number | null }
export interface NationalSnapshotResponse {
  snapshot: { oem: string; rooftopId: string; rooftopName: string | null; watchlistActive: boolean; generatedAt: string };
  own: LiveOwn[];
  dealers: LiveDealer[];
  observations: LiveObservation[];
}

export type LiveQuality = "complete" | "partial" | "stale" | "empty";

export interface LiveInputs {
  vehicles: OwnVehicle[];
  observations: Observation[];
  dealers: Dealer[];
  asOf: string;
  checked: number;
  approved: number;
  failed: string[];
  quality: LiveQuality;
  /** Own vehicles left out because their advertised price is not known. */
  unpriced: number;
  /** Own vehicles left out because year, model or trim is not known. */
  unidentified: number;
  rooftopName: string | null;
  watchlistActive: boolean;
}

const FRESH_HOURS = 36;
const up = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();
const drive = (s: string | null | undefined) => up(normDrivetrain(s));
const UNKNOWN: Record<string, EquipmentState> = { factory_options: "unknown" };

const equipment = (b: BuildIdentity | null): Record<string, EquipmentState> =>
  b?.options && b.options.length ? Object.fromEntries(b.options.map((c) => [up(c), "included" as const])) : { ...UNKNOWN };

const sameGroup = (v: OwnVehicle, b: BuildIdentity) => up(b.make) === v.oem && b.year === v.modelYear && up(b.model) === v.model;

export function checkedDealer(d: LiveDealer, asOf: string): boolean {
  const r = d.lastRun;
  if (!r || !r.completedAt || !(r.status === "fresh" || r.status === "no_new_observation")) return false;
  return Date.parse(asOf) - Date.parse(r.completedAt) <= FRESH_HOURS * 3_600_000;
}

export function toEngineInputs(res: NationalSnapshotResponse): LiveInputs {
  const asOf = res.snapshot.generatedAt;
  let unpriced = 0, unidentified = 0;
  const vehicles: OwnVehicle[] = [];
  for (const o of res.own) {
    const b = o.build;
    if (b.year === null || !b.model || !b.trim || !b.make) { unidentified++; continue; }
    if (o.price.advertisedCents === null) { unpriced++; continue; }
    vehicles.push({
      id: o.id,
      stock: o.stockNumber ?? o.vin.slice(-8),
      vinRef: o.vin.slice(-8),
      rooftopId: res.snapshot.rooftopId,
      oem: up(b.make),
      modelYear: b.year,
      model: up(b.model),
      trim: up(b.trim),
      drivetrain: drive(b.drivetrain),
      condition: "new",
      status: "active",
      msrp: null,
      advertised: o.price.advertisedCents,
      mandatoryFeesNotIncluded: o.price.mandatoryChargesOutsideHeadlineCents,
      ageDays: o.ageDays ?? null,
      art: o.heroImageUrl ?? "",
      equipment: equipment(b),
    });
  }
  const dealers: Dealer[] = res.dealers.map((d) => ({ id: d.id, name: d.name, distanceMiles: d.distanceMiles ?? 0, approved: true }));
  const checkedIds = new Set(res.dealers.filter((d) => checkedDealer(d, asOf)).map((d) => d.id));
  const observations: Observation[] = [];
  for (const o of res.observations) {
    if (!o.build || !o.price || !checkedIds.has(o.dealerId)) continue;
    for (const v of vehicles) {
      if (!sameGroup(v, o.build)) continue;
      observations.push({
        id: o.id,
        dealerId: o.dealerId,
        providerListingId: o.id,
        forVehicleId: v.id,
        oem: up(o.build.make),
        modelYear: o.build.year as number,
        model: up(o.build.model),
        trim: up(o.build.trim),
        drivetrain: drive(o.build.drivetrain),
        condition: "new",
        available: true,
        msrp: o.msrpCents,
        advertised: o.price.advertisedCents,
        mandatoryFeesNotIncluded: o.price.mandatoryChargesOutsideHeadlineCents,
        includedIneligibleRebate: o.price.conditionalDiscountsEmbeddedCents,
        conditionalIncentivesKnown: o.price.basis === "verified",
        equipment: equipment(o.build),
        observedAt: o.observedAt,
        sourceUri: o.sourceUrl,
        rights: o.sourceUrl ? "link_only" : "none",
        contentHash: o.id,
      });
    }
  }
  const approved = res.dealers.length;
  const checked = checkedIds.size;
  const quality: LiveQuality = approved === 0 || !res.snapshot.watchlistActive ? "empty" : checked === 0 ? "stale" : checked < approved ? "partial" : "complete";
  return {
    vehicles, observations, dealers, asOf, checked, approved,
    failed: res.dealers.filter((d) => !checkedIds.has(d.id)).map((d) => d.id),
    quality, unpriced, unidentified,
    rooftopName: res.snapshot.rooftopName,
    watchlistActive: res.snapshot.watchlistActive,
  };
}
