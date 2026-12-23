// Production switches for the Instant Sticker screen. Both are off, and
// nothing in the app turns them on. They only decide whether this screen is
// shown and whether it may call instant-vin; activation, rooftop permission
// and pull budgets are enforced by instant-vin itself and need the owner's
// explicit approval there.
export const INSTANT_STICKER_FLAGS = {
  /** Shows the Instant Sticker screen to AutoLabels users. */
  enabled: false,
  /** Lets a confirmed inventory miss reach instant-vin. */
  liveProvider: false,
} as const;

export type InstantStickerFlagKey = keyof typeof INSTANT_STICKER_FLAGS;

/**
 * Whether a screen of this app may send a VIN to instant-vin at all: the
 * screen is on and live lookups are on. Publishing the frontend changes
 * neither, so it never starts paid lookups by itself; instant-vin's own
 * switches still decide every request.
 */
export const instantVinLookupsOn = (flags: Record<InstantStickerFlagKey, boolean> = INSTANT_STICKER_FLAGS): boolean =>
  flags.enabled === true && flags.liveProvider === true;

export const INSTANT_STICKER_FLAG_LABEL: Record<InstantStickerFlagKey, { label: string; detail: string }> = {
  enabled: { label: "Instant Sticker screen", detail: "Shows the scan-to-sticker screen to AutoLabels users." },
  liveProvider: { label: "Live VIN lookups", detail: "Lets a confirmed inventory miss reach instant-vin." },
};
