// Production switches for Instant Sticker. Both are off, and nothing in the
// app turns them on: activation, rooftop permissions and budgets belong to the
// shared VIN Intelligence contract and need the owner's explicit approval.
export const INSTANT_STICKER_FLAGS = {
  /** Shows the Instant Sticker screen to permitted rooftops. */
  enabled: false,
  /** Lets a confirmed inventory miss reach the shared VIN Intelligence service. */
  liveProvider: false,
} as const;

export type InstantStickerFlagKey = keyof typeof INSTANT_STICKER_FLAGS;

export const INSTANT_STICKER_FLAG_LABEL: Record<InstantStickerFlagKey, { label: string; detail: string }> = {
  enabled: { label: "Instant Sticker screen", detail: "Shows the scan-to-sticker screen to permitted rooftops." },
  liveProvider: { label: "Live VIN lookups", detail: "Lets a confirmed inventory miss reach the shared VIN Intelligence service." },
};
