// Every OEM window-sticker template the engine can draw, in three families:
// catalog templates (oem/templateCatalog.ts), reference-variant masters
// (oem/referenceVariants.ts + MASTER_APPROVAL), and the generic layout under
// each brand theme (oem/themes.ts, snapshotted in render/__snapshots__/template-*.json).

import { BLOCKED_VARIANT_REQUESTS, TEMPLATE_CATALOG, isRoutable, type CatalogFuelClass } from "../../oem/templateCatalog";
import { REFERENCE_VARIANTS } from "../../oem/referenceVariants";
import { THEME_REGISTRY } from "../../oem/themes";
import { MASTER_APPROVAL, MAKE_WIDE_MASTERS } from "../../render/contract";
import { listProfiles } from "../../oem/profiles";
import { OEM_REGISTRY, type OemId } from "../../oem/identity";
import type { CertVehicle } from "./completeRecord";

export type TemplateFamily = "catalog" | "master" | "generic_brand_layout";

export interface InventoryEntry {
  id: string;
  family: TemplateFamily;
  brand: string;
  /** Owner approval as recorded in code (catalog approval, MASTER_APPROVAL, or the brand profile status). */
  approval: string;
  /** True when automatic generation may print on it (approvedTemplateRoute can return it). */
  routable: boolean;
  /** The vehicle the certification record describes; null when nothing is built to render. */
  vehicle: CertVehicle | null;
  /** Page size the template declares, when it declares one. */
  page: { widthPt: number; heightPt: number } | null;
  note?: string;
}

const BODY: Record<string, string> = {
  SUV: "Sport Utility", SEDAN: "Sedan", PICKUP: "Crew Cab Pickup", MINIVAN: "Minivan", COUPE: "Coupe",
  CONVERTIBLE: "Convertible", WAGON: "Wagon", HATCHBACK: "Hatchback", VAN: "Cargo Van",
};

const POWERTRAIN_FUEL: Record<string, CatalogFuelClass> = {
  GASOLINE: "gasoline", HYBRID: "hybrid", PLUG_IN_HYBRID: "phev", FLEX_FUEL_E85: "gasoline",
};

const MASTER_VEHICLE: Record<string, { model: string; trim: string; bodyClass: string }> = {
  "infiniti-2026-qx60-sport-awd": { model: "QX60", trim: "SPORT AWD", bodyClass: "Sport Utility" },
  "nissan-2026-pathfinder-platinum-4wd": { model: "Pathfinder", trim: "Platinum", bodyClass: "Sport Utility" },
  "hyundai-2026-santa-fe-hybrid-se-awd": { model: "Santa Fe Hybrid", trim: "SE", bodyClass: "Sport Utility" },
  "mitsubishi-2025-outlander-se-s-awc": { model: "Outlander", trim: "SE", bodyClass: "Sport Utility" },
  "jeep-2024-grand-cherokee-4xe-phev": { model: "Grand Cherokee 4xe", trim: "4xe", bodyClass: "Sport Utility" },
  "chrysler-2024-pacifica-select-phev": { model: "Pacifica Plug-In Hybrid", trim: "Select", bodyClass: "Minivan" },
  "ford-2025-transit-250-cargo-rwd-e85-carb": { model: "Transit 250", trim: "Cargo Van", bodyClass: "Cargo Van" },
};

export const FUEL_CLASSES: readonly CatalogFuelClass[] = ["gasoline", "diesel", "hybrid", "phev", "ev"];

export function templateInventory(): InventoryEntry[] {
  const out: InventoryEntry[] = [];
  for (const t of TEMPLATE_CATALOG) {
    out.push({
      id: t.id, family: "catalog", brand: t.brand, approval: t.approval, routable: isRoutable(t),
      vehicle: {
        year: t.source.modelYear, make: t.brand, model: t.source.model, trim: t.source.trim,
        bodyClass: BODY[t.match.bodyClasses[0]], fuelClass: t.match.fuelClasses[0],
        drivetrain: t.match.drivetrains?.[0] ?? "AWD", ...(t.match.decodeGasolineFuel ? { decodeGasolineFuel: true } : {}),
      },
      page: { widthPt: t.page.widthPt, heightPt: t.page.heightPt },
      ...(t.existingMasterKey ? { note: `superseded: production serves this configuration on ${t.existingMasterKey}` } : {}),
    });
  }
  for (const b of BLOCKED_VARIANT_REQUESTS) {
    out.push({
      id: b.id, family: "catalog", brand: b.brand, approval: b.approval, routable: false, vehicle: null, page: null,
      note: `no layout built (${b.layoutStatus}); a genuine OEM gasoline label is required first`,
    });
  }
  for (const v of REFERENCE_VARIANTS) {
    const veh = MASTER_VEHICLE[v.key];
    const approved = MASTER_APPROVAL[v.key] === "approved";
    const makeWide = Object.values(MAKE_WIDE_MASTERS).some((m) => m.variantKey === v.key && m.makeWide);
    out.push({
      id: v.key, family: "master", brand: v.make, approval: MASTER_APPROVAL[v.key] ?? "unregistered", routable: approved,
      vehicle: approved && veh
        ? {
          year: v.modelYear, make: v.make, model: veh.model, trim: veh.trim, bodyClass: veh.bodyClass,
          fuelClass: POWERTRAIN_FUEL[v.powertrain] ?? "gasoline", drivetrain: v.drivetrain,
          ...(v.powertrain === "FLEX_FUEL_E85" ? { flexFuel: true } : {}),
        }
        : null,
      page: v.paperSize === "LETTER_LANDSCAPE" ? { widthPt: 792, heightPt: 612 } : { widthPt: 1224, heightPt: 792 },
      note: approved ? (makeWide ? "make-wide master" : "exact configuration only") : "pending owner approval: no vehicle is routed to it",
    });
  }
  for (const oemId of (Object.keys(THEME_REGISTRY) as OemId[]).sort()) {
    const make = oemId === "AUTOLABELS_FALLBACK" ? "Sentinel Motors" : OEM_REGISTRY[oemId].displayName;
    // The generic panel is the same under every theme; the neutral theme is measured for every fuel class.
    for (const fuelClass of oemId === "AUTOLABELS_FALLBACK" ? FUEL_CLASSES : ["gasoline" as const]) {
      out.push({
        id: `generic:${oemId.toLowerCase()}${fuelClass === "gasoline" ? "" : `@${fuelClass}`}`, family: "generic_brand_layout", brand: make,
        approval: `profile_${listProfiles().find((p) => p.oemId === oemId)?.status ?? "fallback"}`, routable: false,
        vehicle: { year: 2026, make, model: "Sentinel", trim: "Touring", bodyClass: "Sport Utility", fuelClass, drivetrain: "AWD" },
        page: { widthPt: 792, heightPt: 612 },
        note: "generic reproduction layout under the brand theme; never served for automatic generation or Instant VIN (no_approved_template)",
      });
    }
  }
  return out;
}

/** The record of fuel class `fuel` for an entry's own vehicle (identity, body and drive kept). */
export const withFuel = (v: CertVehicle, fuel: CatalogFuelClass): CertVehicle => {
  const { decodeGasolineFuel: _d, flexFuel: _f, ...rest } = v;
  return { ...rest, fuelClass: fuel };
};
