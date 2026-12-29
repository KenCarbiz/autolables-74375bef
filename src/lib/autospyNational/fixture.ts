import raw from "./demo_inventory.json";
import {
  DEFAULT_POLICY,
  dollars,
  positionVehicle,
  type Dealer,
  type EquipmentState,
  type Observation,
  type OwnVehicle,
  type VehiclePosition,
} from "./engine";

// Adapter from the handoff's synthetic fixture to engine records. The
// fixture's own precomputed `gap` and `proposed_increase` are deliberately
// NOT read here: tests recompute both from the offer records and compare.

interface RawVehicle {
  id: string;
  stock: string;
  vin_display: string;
  group: string;
  msrp: number;
  price: number;
  age_days: number;
  gap: number;
  proposed_increase: number;
  art: string;
  eligible: boolean;
}
interface RawOffer {
  vehicle_id: string;
  dealer: string;
  msrp: number;
  comparable_price: number;
  advertised_price: number;
  mandatory_fees: number;
  conditional_rebate: number;
  equipment_match: string;
  observed_at: string;
  source: string;
}

export const RAW = raw as unknown as {
  demo: boolean;
  as_of: string;
  rooftop: string;
  vehicles: RawVehicle[];
  offers: RawOffer[];
  summary: { total: number; material_review: number; competitive: number; gross_opportunity: number; coverage: string; age_buckets: number[] };
  offer_case: { own_price: number; other_advertised: number; mandatory_fee: number; ineligible_conditional_rebate: number; other_comparable: number; advantage: number };
  unfavorable_case: { own_price: number; other_comparable: number; advantage: number };
  disclaimer: string;
};

export const AS_OF = RAW.as_of;
export const SNAPSHOT = {
  id: "SNAP-PREVIEW-20270112",
  revision: 1,
  tenantId: "TENANT-SYN-1",
  rooftopId: "ROOFTOP-SYN-HARTFORD",
  rooftopName: RAW.rooftop,
  businessDate: "2027-01-12",
  timezone: "America/New_York",
  asOf: RAW.as_of,
  policyVersion: DEFAULT_POLICY.version,
  eligibilityVersion: "preview-eligibility-1",
  runId: "RUN-SYN-0001",
  sourceCoverage: { checked: 5, approved: 5 },
  qualityState: "complete" as "complete" | "partial" | "stale",
};

export const FEATURES: { key: string; label: string; icon: string }[] = [
  { key: "awd", label: "All-wheel drive", icon: "awd" },
  { key: "roof", label: "Panoramic moonroof", icon: "roof" },
  { key: "audio", label: "Premium audio", icon: "audio" },
  { key: "wheel", label: "20-inch wheels", icon: "wheel" },
  { key: "tow", label: "Towing package", icon: "tow" },
  { key: "seat", label: "Second-row captain's chairs", icon: "seat" },
];

const EQUIPMENT_BY_TRIM: Record<string, Record<string, EquipmentState>> = {
  PURE: { awd: "included", roof: "absent", audio: "absent", wheel: "absent", tow: "absent", seat: "absent" },
  LUXE: { awd: "included", roof: "included", audio: "included", wheel: "included", tow: "absent", seat: "absent" },
  SPORT: { awd: "included", roof: "included", audio: "included", wheel: "included", tow: "absent", seat: "included" },
  AUTOGRAPH: { awd: "included", roof: "included", audio: "included", wheel: "included", tow: "included", seat: "included" },
};

export const DEALERS: Dealer[] = [
  { id: "A", name: "Example Dealer A", distanceMiles: 12, approved: true },
  { id: "B", name: "Example Dealer B", distanceMiles: 18, approved: true },
  { id: "C", name: "Example Dealer C", distanceMiles: 27, approved: true },
  { id: "D", name: "Example Dealer D", distanceMiles: 34, approved: true },
  { id: "E", name: "Example Dealer E", distanceMiles: 41, approved: true },
];

function splitGroup(group: string) {
  const [model, trim] = group.split(" ");
  return { model, trim, drivetrain: model === "QX80" ? "4WD" : "AWD" };
}

export const VEHICLES: OwnVehicle[] = RAW.vehicles.map((v) => {
  const g = splitGroup(v.group);
  return {
    id: v.id,
    stock: v.stock,
    vinRef: v.vin_display,
    rooftopId: SNAPSHOT.rooftopId,
    oem: "INFINITI",
    modelYear: 2027,
    model: g.model,
    trim: g.trim,
    drivetrain: g.drivetrain,
    condition: "new",
    status: "active",
    msrp: dollars(v.msrp),
    advertised: dollars(v.price),
    mandatoryFeesNotIncluded: 0,
    ageDays: v.age_days,
    art: v.art,
    equipment: { ...EQUIPMENT_BY_TRIM[g.trim] },
  };
});

const vehicleById = new Map(VEHICLES.map((v) => [v.id, v]));

export const OBSERVATIONS: Observation[] = RAW.offers.map((o) => {
  const v = vehicleById.get(o.vehicle_id) as OwnVehicle;
  const n = v.id.slice(4);
  return {
    id: `OBS-${n}-${o.dealer}`,
    dealerId: o.dealer,
    providerListingId: `SYN-LISTING-${o.dealer}-${n}`,
    forVehicleId: v.id,
    oem: v.oem,
    modelYear: v.modelYear,
    model: v.model,
    trim: v.trim,
    drivetrain: v.drivetrain,
    condition: "new",
    available: true,
    msrp: dollars(o.msrp),
    advertised: dollars(o.advertised_price),
    mandatoryFeesNotIncluded: dollars(o.mandatory_fees),
    includedIneligibleRebate: dollars(o.conditional_rebate),
    conditionalIncentivesKnown: true,
    equipment: o.equipment_match === "exact_synthetic" ? { ...v.equipment } : {},
    observedAt: o.observed_at,
    sourceUri: null,
    rights: "none",
    contentHash: `sha256:synthetic-${o.dealer}-${n}`,
  };
});

export const POSITIONS: VehiclePosition[] = VEHICLES.map((v) => positionVehicle(v, OBSERVATIONS, DEALERS, AS_OF));

export const positionByStock = (stock: string) => POSITIONS.find((p) => p.vehicle.stock === stock) ?? null;
export const positionById = (id: string) => POSITIONS.find((p) => p.vehicle.id === id) ?? null;
export const dealerName = (id: string) => DEALERS.find((d) => d.id === id)?.name ?? "Unknown dealer";
