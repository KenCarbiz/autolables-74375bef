# OEM sticker appearance: repeatable diagnostic and review gate

Use the authentic retail OEM label for the **same VIN**, model year, body and powertrain. Keep the source file unchanged and record how it was verified. A generic branded label, modified dealer addendum, editable design board, alternate VIN, or recreation cannot be substituted for the original. A marked OEM copy is diagnostic only until it is confirmed to represent the original geometry. Do not infer print size from a crop.

```sh
python -m pip install pymupdf pillow numpy scipy
python scripts/oem-parity-score.py OEM.pdf AutoLabels.pdf --output /tmp/oem-result
```

This offline scorer is a **raw layout diagnostic**, not a release decision. It compares one-page PDFs at 108 dpi in five fixed bands. In each band, appearance is 60% overlap of actual color/ink structure at print scale and 40% edge match within two pixels (about 0.47 mm). Band weights are 16%, 16%, 27%, 27%, 14%. White margins do not count as matches. Use the explicitly recorded original-rotation option only for a confirmed sideways file. The script does not align irregular scans or optimize the crop to improve the score. It reports size separately and creates an overlay, heatmap and hashes. Use an OCR/text review to confirm the visible VIN outside the script, especially for scans. A geometry mismatch never passes even when the images can be compared diagnostically.

**Target: 97% per distinct layout, not a fleet average.** For acceptance, keep the raw measurement and assess the intended visible differences separately (AutoLabels disclosure, Passport QR in place of an OEM destination, honest unavailable states). Record exactly what is excluded from any later paired visual grade; never hide original typography, layout errors, or omitted facts in an exclusion. The raw index produced here does not exclude or excuse anything. An editable reference-match render locates visual defects; a separate no-override export from a saved record proves the actual production route.

## Always check before rollout

- Original-size page, legal/reproduction disclosure, visible barcode, QR and pricing. No clipping or overlaps.
- Verified original values and correct applicable EPA/CARB, NHTSA, MSRP, parts and warranty. Never invent unsupported data to improve visual scores. Preserve the unmodified OEM original as a distinct document.
- Actual saved-data render with no sample override, correct variant, plus an adverse case for a different year/model/powertrain. Same-make eligibility is not proof of the look or the emissions class.
- Compare logo proportions, type, column anchors, divider lines, fills, warning panels and disclosures at print size. Review and record differences per region. If the reference or hosted proof is missing, leave that gate open.
