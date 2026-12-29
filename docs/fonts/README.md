# AutoLabels OEM typography pilot

The exact approved MY2026 Ram 2500 gasoline and diesel layouts (`ram_2026_2500_gas`, `ram_2026_2500_limited`) are set in a distinct, open-license **AutoLabels Label Sans**. The font is embedded in the final PDF and in the standalone SVG preview. The choice belongs to the layout, so the instant preview, a sample of either template and the PDF all draw the same page. Older or different Ram vehicles that borrow a layout brand-wide, every other template, the reproduction banners, the page label and the barcode/QR are not switched.

## Where the font came from

The font is a renamed and limited Latin subset of Roboto under the accompanying SIL Open Font License 1.1 (`Roboto-OFL.txt`). Original family sources: [Google Fonts Roboto](https://github.com/google/fonts/tree/38f49ace70adb7c6cfa5953562eba3fd59a01cb7/ofl/roboto). No font data was extracted from an OEM PDF. The copyright and license notices stay in the font's own name table.

`scripts/build-oem-ram-fonts.py` checks the pinned upstream file, cuts the regular and bold instances, subsets and renames them, and prints the WOFF payloads and advance widths held in `src/lib/factorySticker/render/oemFontAssets.ts`. The shipped payloads are the subset first built on 2 December 2026 with its kerning table and unreachable fraction glyphs removed, wrapped as WOFF; every printable character, the four ligatures and all advance widths are unchanged. WOFF is what both readers take as is: the browser from the SVG's data URI and fontkit for the PDF, so nothing is decompressed at render time and no font service or per-document lookup is needed.

## How a line is set

- A line uses the font only when every character has a glyph, it has no letter-spacing and is not oblique, and it is not a reproduction banner or the page label. Anything else keeps the existing font.
- Positions do not move. The width the layout measured for the line with the existing metrics is the budget: a wider line is scaled down to it, and a line that would fall below 5.5pt keeps the existing font instead.
- The fit uses the font's own advance widths (the `fi`, `fl`, `ffi` and `ffl` ligatures included, no kerning). pdf-lib does not kern, so the SVG turns kerning off for these lines and both outputs advance alike.
- U+00A0 is in the font but is never set in it: fontkit cannot measure that glyph from a WOFF. A line containing it keeps the existing font.
- The PDF needs fontkit. A layout marked for the font refuses to render without it rather than fall back and stop matching its preview.

## Measured limits

Measured for the original change on 2 December 2026 and not repeated since: the 14 original VIN-matched reference PDFs yielded 56 fixed-layout font candidates. Every candidate preserved the whitespace-normalized text in these fixtures, but only two slightly improved the score after controlling for the separate GM geometry change:

- 2026 Ram 2500 gas: 62.06 to 62.25.
- 2026 Ram 2500 diesel: 63.24 to 63.45.

Do not apply one font to all templates. This is a reproducible first implementation, not a 97% match claim. The approved original source remains separate from the reproduction. No generated vehicle facts were changed.

## Build and QA

- Browser and edge use the same pure renderer and identical font bytes. Run `bun run sync:edge-sticker` after editing source files, and keep the edge source size guard and the renderer tests green.
- `src/lib/factorySticker/render/oemFontAssets.test.ts` checks the embedding, the width budget, the advance widths against the embedded font, and that the preview and the PDF pipeline produce one SVG. `OEM_FONT_PROOF_DIR=/tmp/font-proofs bunx vitest run src/lib/factorySticker/render/oemFontAssets.test.ts` also writes the PDFs and SVGs for local comparison.
- A drawing change needs a `RENDERER_VERSION` bump and a re-pin of `certification/visualBaseline.json`. Do not initiate a fleet-wide regeneration. Re-run a targeted saved-data export on a safe environment after deploy approval.
- Before selecting another layout, compare with an authentic VIN-matched original, test accurate width metrics in layout and both outputs, check labels for legibility, compare text/price/ratings and machine-readable data, then independently score the photo-free render at print scale. Hold missing-source layouts as unscored and keep the 97% per-template gate.
