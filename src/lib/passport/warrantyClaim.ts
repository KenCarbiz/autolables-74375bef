import type { VehicleListing } from "@/hooks/useVehicleListing";
import type { PassportData } from "@/lib/passportV2Data";

/**
 * Whether the page may say factory coverage is still running. Known terms are
 * not enough on a used car: without an in-service date nothing shows when the
 * coverage started. derivePassport leaves the date on d.warranty only when it
 * is verified, so its presence is the test.
 */
export function factoryWarrantyRunning(
  listing: Pick<VehicleListing, "condition">,
  d: Pick<PassportData, "warrantyStr" | "warrantyExpired" | "warranty">,
): boolean {
  if (!d.warrantyStr || d.warrantyExpired) return false;
  return String(listing.condition ?? "").toLowerCase() === "new" || !!d.warranty.in_service_date;
}
