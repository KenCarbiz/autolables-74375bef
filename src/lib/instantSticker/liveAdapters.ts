import { supabase } from "@/integrations/supabase/client";
import { invokeTransport, type InvokeLike } from "@/lib/instantVin";
import type { InstantVinPort, InventoryPort, InventoryResult } from "./contract";

/**
 * Inventory the signed-in person may see, by VIN, for the rooftop they are
 * working in. Row-level security scopes the read to their own dealerships;
 * the tenant filter keeps a person who belongs to several rooftops from
 * matching another rooftop's car. Stock-number lookup is left out: the stock
 * number shown for a vehicle is resolved from several sources, and this
 * listing table does not hold it.
 */
export function liveInventory(tenantId: string): InventoryPort {
  return {
    origin: "live",
    async byVin(vin, { signal }): Promise<InventoryResult> {
      const { data, error, status } = await supabase
        .from("vehicle_listings")
        .select("id, vin, ymm")
        .eq("tenant_id", tenantId)
        .eq("vin", vin)
        .limit(3)
        .abortSignal(signal);
      if (error) return status === 401 || status === 403 ? { status: "unauthorized" } : { status: "failed" };
      if (!data || data.length === 0) return { status: "miss" };
      if (data.length > 1) return { status: "ambiguous", count: data.length };
      return { status: "in_stock", vehicle: { id: data[0].id, vin: data[0].vin, label: data[0].ymm } };
    },
  };
}

/** instant-vin through supabase.functions.invoke, which signs the request with the person's own session. */
export const liveInstantVin: InstantVinPort = {
  origin: "live",
  call: invokeTransport(((name, options) => supabase.functions.invoke(name, options)) as InvokeLike),
};
