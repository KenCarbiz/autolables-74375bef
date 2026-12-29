import raw from "../../autospyNational/demo_inventory.json";
import type { EvidenceRecord } from "./vinRegistry.ts";
import type { NormalizedObservation, RooftopRef } from "./types.ts";

// The national rollout preview fixture (42 own vehicles, 210 competing offers)
// expressed as backend inputs: normalized observations and factory evidence.
// Synthetic only. Each own vehicle and its five offers share one synthetic
// package code, so matching runs on configuration, not on a pre-assigned pair;
// the trim-only variant drops the codes to prove trim alone is never "exact".

interface RawVehicle { id: string; stock: string; group: string; msrp: number; price: number; age_days: number }
interface RawOffer { vehicle_id: string; dealer: string; msrp: number; advertised_price: number; mandatory_fees: number; conditional_rebate: number; observed_at: string }
const RAW = raw as unknown as { as_of: string; vehicles: RawVehicle[]; offers: RawOffer[] };

export const NATIONAL_AS_OF = new Date(Date.parse(RAW.as_of)).toISOString();
export const NATIONAL_OWN_ROOFTOP = "ROOFTOP-SYN-HARTFORD";
export const NATIONAL_TENANT = "TENANT-SYN-1";
export const NATIONAL_COMPETITORS = ["A", "B", "C", "D", "E"].map((d) => `ROOFTOP-SYN-${d}`);

const cents = (d: number) => Math.round(d * 100);
const vin = (tag: string, n: number) => `SYNTH${tag}${String(n).padStart(11, "0")}`;
const split = (g: string) => { const [model, trim] = g.split(" "); return { model, trim, drivetrain: model === "QX80" ? "4WD" : "AWD" }; };
const EQUIPMENT: Record<string, string[]> = {
  PURE: ["awd"], LUXE: ["awd", "roof", "audio", "wheel"], SPORT: ["awd", "roof", "audio", "wheel", "seat"], AUTOGRAPH: ["awd", "roof", "audio", "wheel", "tow", "seat"],
};

export function nationalRooftops(): { own: RooftopRef; competitors: RooftopRef[] } {
  const ref = (rooftopId: string, pid: string): RooftopRef => ({ rooftopId, tenantId: NATIONAL_TENANT, oem: "INFINITI", provider: "marketcheck", providerRooftopId: pid, providerIdType: "mc_rooftop_id", idEvidenceRef: "synthetic-fixture", idVerifiedAt: "2027-01-01T00:00:00.000Z" });
  return { own: ref(NATIONAL_OWN_ROOFTOP, "900000"), competitors: NATIONAL_COMPETITORS.map((r, i) => ref(r, String(900001 + i))) };
}

export function nationalBackendInputs(opts: { withPackageCodes: boolean; competitorSource?: EvidenceRecord["source"] } = { withPackageCodes: true }) {
  const own: NormalizedObservation[] = [];
  const competitors: NormalizedObservation[] = [];
  const evidence: EvidenceRecord[] = [];
  const ages: Record<string, number> = {};
  const byId = new Map(RAW.vehicles.map((v) => [v.id, v]));
  const base = (o: Partial<NormalizedObservation>): NormalizedObservation => ({
    provider: "marketcheck", providerListingId: "", rooftopId: "", providerRooftopId: "", vin: "", condition: "new", available: true, stock: null,
    modelYear: 2027, make: "INFINITI", model: null, trim: null, drivetrain: null, powertrain: null, body: null,
    msrpCents: null, advertisedCents: null, mandatoryFeesOutsideCents: 0, dealerAddOnsOutsideCents: 0, conditionalIncentivesEmbeddedCents: 0,
    destinationIncluded: true, observedAt: NATIONAL_AS_OF, fetchedAt: NATIONAL_AS_OF, sourceUrl: null,
    fieldSources: { identity: "listing" }, duplicateCount: 0, duplicateConflict: false, ...o,
  });
  const fact = (v: string, g: ReturnType<typeof split>, n: number, msrp: number, source: EvidenceRecord["source"]): EvidenceRecord => ({
    vin: v, source, decoderRevision: null, observedAt: NATIONAL_AS_OF,
    fields: {
      modelYear: 2027, make: "INFINITI", model: g.model, trim: g.trim, drivetrain: g.drivetrain,
      installedEquipment: [...EQUIPMENT[g.trim]], packageCodes: opts.withPackageCodes ? [`SYN-PKG-${n}`] : null, optionCodes: null,
      totalMsrpCents: cents(msrp),
    },
  });
  for (const v of RAW.vehicles) {
    const n = Number(v.id.slice(4));
    const g = split(v.group);
    const id = vin("H", n);
    ages[id] = v.age_days;
    own.push(base({ providerListingId: `OWN-${n}`, rooftopId: NATIONAL_OWN_ROOFTOP, providerRooftopId: "900000", vin: id, stock: v.stock, model: g.model, trim: g.trim, drivetrain: g.drivetrain, msrpCents: cents(v.msrp), advertisedCents: cents(v.price), provider: "sftp_feed", fieldSources: { identity: "dealer_feed" } }));
    evidence.push(fact(id, g, n, v.msrp, "oem_window_sticker"));
  }
  for (const o of RAW.offers) {
    const v = byId.get(o.vehicle_id) as RawVehicle;
    const n = Number(v.id.slice(4));
    const g = split(v.group);
    const idx = NATIONAL_COMPETITORS.indexOf(`ROOFTOP-SYN-${o.dealer}`);
    const id = vin(o.dealer, n);
    competitors.push(base({
      providerListingId: `SYN-LISTING-${o.dealer}-${n}`, rooftopId: `ROOFTOP-SYN-${o.dealer}`, providerRooftopId: String(900001 + idx), vin: id,
      model: g.model, trim: g.trim, drivetrain: g.drivetrain, msrpCents: cents(o.msrp), advertisedCents: cents(o.advertised_price),
      mandatoryFeesOutsideCents: cents(o.mandatory_fees), conditionalIncentivesEmbeddedCents: cents(o.conditional_rebate),
      observedAt: new Date(Date.parse(o.observed_at)).toISOString(),
    }));
    evidence.push(fact(id, g, n, o.msrp, opts.competitorSource ?? "oem_inventory_configuration"));
  }
  return { own, competitors, evidence, ages };
}
