import type { VehicleListing } from "@/hooks/useVehicleListing";
import { listingPowertrain } from "../../../supabase/functions/_shared/epaMatch";

export type FuelEconomyUnit = "MPG" | "MPGe";

/**
 * Unit for the city/highway figures the listing's own decode supplies. The
 * matched EPA record decides when there is one; without it, an all-electric
 * decode means the figures are MPGe. A plug-in hybrid stays MPG.
 */
export function listingEconomyUnit(
  listing: Pick<VehicleListing, "mc_attributes" | "key_specs">,
  epaUnit?: FuelEconomyUnit | null,
): FuelEconomyUnit {
  if (epaUnit) return epaUnit;
  const mc = (listing.mc_attributes || {}) as Record<string, unknown>;
  const ks = (listing.key_specs || {}) as Record<string, unknown>;
  return listingPowertrain({ powertrainType: mc.powertrain_type, fuelType: mc.fuel_type ?? ks.fuel }) === "ev" ? "MPGe" : "MPG";
}
