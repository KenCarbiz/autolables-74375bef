import { supabase } from "@/integrations/supabase/client";
import type { InventoryPort, InventoryResult, VinIntelligencePort } from "./contract";

// Inventory the signed-in person may see, by VIN. Row-level security scopes
// the read to their dealership; this adapter adds no access of its own.
// Stock-number lookup is left out: the stock number shown for a vehicle is
// resolved from several sources, and this listing table does not hold it.
export const liveInventory: InventoryPort = {
  origin: "live",
  async byVin(vin, { signal }): Promise<InventoryResult> {
    const { data, error, status } = await supabase
      .from("vehicle_listings")
      .select("id, vin, ymm")
      .eq("vin", vin)
      .limit(3)
      .abortSignal(signal);
    if (error) return status === 401 || status === 403 ? { status: "unauthorized" } : { status: "failed" };
    if (!data || data.length === 0) return { status: "miss" };
    if (data.length > 1) return { status: "ambiguous", count: data.length };
    return { status: "in_stock", vehicle: { id: data[0].id, vin: data[0].vin, label: data[0].ymm } };
  },
};

// The shared VIN Intelligence service has no contract in this repository yet,
// so the live port answers "unavailable" and calls nothing. Replace this one
// function when the shared contract lands.
export const liveIntelligence: VinIntelligencePort = {
  origin: "live",
  async lookup() {
    return { status: "unavailable" };
  },
};
