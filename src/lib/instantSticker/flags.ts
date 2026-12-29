// Production switches for the Instant Sticker screen. Both are on (owner
// decision 2026-12-23, for the Harte INFINITI pilot). They only decide whether
// this screen is shown and whether it may call instant-vin; activation,
// rooftop and store permission and pull budgets are enforced by instant-vin
// itself, so a rooftop or store that is not switched on there is refused
// before anything is bought.
export const INSTANT_STICKER_FLAGS = {
  /** Shows the Instant Sticker screen to AutoLabels users. */
  enabled: true,
  /** Lets a confirmed inventory miss reach instant-vin. */
  liveProvider: true,
} as const;

export type InstantStickerFlagKey = keyof typeof INSTANT_STICKER_FLAGS;

/**
 * Whether a screen of this app may send a VIN to instant-vin at all: the
 * screen is on and live lookups are on. instant-vin's own switches still
 * decide every request.
 */
export const instantVinLookupsOn = (flags: Record<InstantStickerFlagKey, boolean> = INSTANT_STICKER_FLAGS): boolean =>
  flags.enabled === true && flags.liveProvider === true;

export const INSTANT_STICKER_FLAG_LABEL: Record<InstantStickerFlagKey, { label: string; detail: string }> = {
  enabled: { label: "Instant Sticker screen", detail: "Shows the scan-to-sticker screen to AutoLabels users." },
  liveProvider: { label: "Live VIN lookups", detail: "Lets a confirmed inventory miss reach instant-vin." },
};
