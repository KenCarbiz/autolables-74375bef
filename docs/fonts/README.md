# AutoLabels OEM typography pilot

This change embeds a distinct, open-license **AutoLabels Label Sans** in the final PDFs for the exact approved MY2026 Ram 2500 gasoline and diesel layouts. It also includes the same fonts in their standalone SVG previews. Older brand-fallback vehicles, other templates, the reproduction header, and barcode/QR are not switched.

The font is a renamed and limited Latin subset of Roboto under the accompanying SIL Open Font License 1.1. Original family sources: [Google Fonts Roboto](https://github.com/google/fonts/tree/38f49ace70adb7c6cfa5953562eba3fd59a01cb7/ofl/roboto). No font data was extracted from an OEM PDF. The subset is compressed locally and needs no font service or per-document lookup. Unavailable glyphs, explicit tracking and constrained lines retain the existing font. Existing positions and line widths remain the layout budget.

## Measured limits

The 14 original VIN-matched reference PDFs yielded 56 fixed-layout font candidates. Every candidate preserved the whitespace-normalized text in these fixtures, but only two slightly improved the score after controlling for the separate GM geometry change:

- 2026 Ram 2500 gas: 62.06 to 62.25.
- 2026 Ram 2500 diesel: 63.24 to 63.45.

The final renamed, shipped-subset production-path local exports produced those same scores. Do not apply one font to all templates. This is a reproducible first implementation, not a 97% match claim. The approved original source remains separate from the reproduction. No generated vehicle facts were changed.

## Build and QA

- Browser and edge use the same pure renderer and identical font bytes. Only exact approved variant routes use this timing-independent selection.
- Run `bun run sync:edge-sticker` after editing source files. Keep the edge source size guard and full renderer tests green. The test-only auth suite lives under `tests/edge` and still tests the same implementation.
- Use `OEM_FONT_PROOF_DIR=/tmp/font-proofs bunx vitest run src/lib/factorySticker/render/oemFontAssets.test.ts` for local PDF comparison proofs. Do not initiate a fleet-wide regeneration. Re-run a targeted saved-data export on a safe environment after deploy approval.
- Before selecting another layout, compare with an authentic VIN-matched original, test accurate width metrics in layout and both outputs, check labels for legibility, compare text/price/ratings and machine-readable data, then independently score the photo-free render at print scale. Hold missing-source layouts as unscored and keep the 97% per-template gate.
