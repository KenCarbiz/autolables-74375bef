import { hasDealerCapability, type DealerRole } from "@/lib/permissions/dealerRoleCapabilities";
import type { AccessDenial, InstantStickerAccess } from "./contract";

export interface AccessInput {
  featureEnabled: boolean;
  /**
   * Whether this rooftop may use Instant VIN. Null means this screen does not
   * know and instant-vin decides: it reads the rooftop's own switches
   * (dealer_profiles.settings.instant_vin) and refuses with "disabled".
   */
  rooftopPermitted: boolean | null;
  /** Status of the dealership's AutoLabels entitlement, or null when it has none. */
  autolabelsStatus: string | null;
  canCreateDocuments: boolean;
}

/**
 * Instant Sticker rides on the AutoLabels subscription alone: a dealership
 * that bought AutoLabels by itself qualifies, and no other family app is
 * consulted. The checks run in order and the first failure is the answer.
 * This is a courtesy; instant-vin enforces the same rules itself.
 */
export function instantStickerAccess(input: AccessInput): InstantStickerAccess {
  const denial: AccessDenial | null = !input.featureEnabled
    ? "feature_off"
    : input.autolabelsStatus !== "active" && input.autolabelsStatus !== "trial"
      ? "no_entitlement"
      : input.rooftopPermitted === false
        ? "rooftop_not_permitted"
        : !input.canCreateDocuments
          ? "no_capability"
          : null;
  return { denial };
}

/**
 * Whether instant-vin lets this membership role confirm buying a VIN again
 * inside the reuse window (confirm_repurchase). The server reads the role on
 * the person's membership row and allows it only for the manager roles: the
 * ones that create documents and also approve printing
 * (INSTANT_VIN_REPURCHASE_ROLES in supabase/functions/instant-vin/service.ts).
 * A platform administrator's console access is not a membership role, so it
 * does not count here; the server would answer repurchase_not_permitted.
 */
export const mayRepurchaseLookup = (role: DealerRole): boolean =>
  hasDealerCapability(role, "can_create_documents") && hasDealerCapability(role, "can_approve_print");
