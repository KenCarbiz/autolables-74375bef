import type { AccessDenial, InstantStickerAccess } from "./contract";

export interface AccessInput {
  featureEnabled: boolean;
  /** Whether the shared contract permits this rooftop. Unknown counts as not permitted. */
  rooftopPermitted: boolean | null;
  /** Status of the dealership's AutoLabels entitlement, or null when it has none. */
  autolabelsStatus: string | null;
  canCreateDocuments: boolean;
}

/**
 * Instant Sticker rides on the AutoLabels subscription alone: a dealership
 * that bought AutoLabels by itself qualifies, and no other family app is
 * consulted. The checks run in order and the first failure is the answer.
 */
export function instantStickerAccess(input: AccessInput): InstantStickerAccess {
  const denial: AccessDenial | null = !input.featureEnabled
    ? "feature_off"
    : input.autolabelsStatus !== "active" && input.autolabelsStatus !== "trial"
      ? "no_entitlement"
      : input.rooftopPermitted !== true
        ? "rooftop_not_permitted"
        : !input.canCreateDocuments
          ? "no_capability"
          : null;
  return { denial };
}
