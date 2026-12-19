# QX60 5N1AL1HZ6VC346379: first evidence package (candidate, not certified)

Machine-readable form: `qx60-346379-evidence-package-v1.json`. Four sections only. Nothing here is reviewed by a registered
reviewer, certified, or V5 evidence. The sticker PDF is not committed.

## 1. Identity
- VIN 5N1AL1HZ6VC346379 (check digit valid; 10th character V = 2027; the sticker title prints 2027).
- Document: INFINITI dealer-system informational window-sticker reprint, one page, "Not actual Monroney Label" with an "Unofficial Copy"
  watermark. Ken's standing note: DBS reprints are real OEM stickers and the disclaimer does not disqualify them (the owner's rule, recorded, not a finding).
- Digest `1bbcf39785c975bb0b73e6687bc4d63736e2e044f1231eb0e4bf621638a1cf27`; equals the owner-held copy already transcribed on main.
  Bytes not committed.
- Read method: visual. The page is one embedded 2040x1320 image with no text layer beyond the watermark. It was rendered at 150 dpi and the
  dealer/VIN block and options column re-rendered at 300 and 400 dpi and read by eye. The re-read agrees with the earlier transcription in `sticker-evidence-v1.json`.
  Read by the author only: not an independent review.
- Printed document number 20260904222240AS70006 (reads as a 2026-09-04 22:22:40 stamp; interpretation unconfirmed).

## 2. Stock and rooftop
- Printed dealer: HARTE INFINITI, INC., 150 Weston Street, Hartford, CT 06120.
- Listing (third-party only): George Harte INFINITI, stock 4805N, new AUTOGRAPH, White / Black, Saddle Brown, MSRP 75,195 as listed,
  found through MarketCheck on 2026-12-18; the page itself returned 403 and was not read. The listed MSRP equals the sticker total: a consistency note, not confirmation.
- **exact_stock_confirmed: false.** Ken closes it by confirming in the DMS or on the lot that this VIN is in stock, and recording it on #239.

## 3. Codes (all from page 1; read method visual)
| Item | Printed | Location |
| --- | --- | --- |
| Model line | 84617-346379 XKJ-P (model 84617, serial 346379, paint XKJ, interior P) | dealer block, MDL row |
| Exterior | 2T RAD WHT (roof colour not printed) | dealer block, EXT row |
| Interior | SADDLE BROWN | dealer block, INT row |
| Option string | C-F01C03B94N96M93B10E07 / K11L12S55 (two lines) | dealer block, OPT row |
| Options | TECHNOLOGY PACKAGE 3,150; BLACK ROOF RAIL CROSSBARS 505; INFINITI RADIANT DARK ILLUMINATED CARGO SCUFF PLATES 470; CARGO PACKAGE - Dark 455; SPLASH GUARDS 250; PREMIUM PAINT 1,900; destination 1,575 | options column |
| Totals | base 66,890.00; total 75,195.00 (arithmetic agrees) | options column |
| Wheels | 20-Inch Aluminum-Alloy Wheels, standard; no design, part number or tyre printed | left column, Mechanical and Performance |

The sticker does not map option codes to options. The three-character split is structural; meanings need the 2027 order guide.
Appearance items: two-tone paint, black roof rail crossbars, roof rails, panoramic moonroof, splash guards (all visible in a front three-quarter view);
black rear bumper protector and tow hitch (rear only).

## 4. Dimensions
OEM brochure (`d75bd105...e528fa`, 127 pp, bytes not committed), read visually, "All dimensions are measured in inches":
wheelbase 114.2 in (p73), length 198.0 in (p73), width 78.0 in (p73), height 69.7 in (p74), track 66.9 in front (p73) and rear (p74).
Tyre designations printed: 255/60R18 (p78 PURE), 255/50R20 (p86 LUXE). Nominal radius 0.3815 m is a **derivation**, not printed.

### What is still missing and what closes it
| Gap | State | Closes with |
| --- | --- | --- |
| front_overhang_m | no printed source in any OEM document read | an INFINITI dimensional drawing or spec sheet, or the measured same-VIN protocol |
| tyre_radius_m | designation only; radius is a derivation | measured loaded rolling radius, the tyre maker's data for the fitted tyre, or an owner decision accepting the derived class |
| tracked document | brochure bytes (35 MB) not committed; the gate reads one tracked document | commit the bytes, or approve the private hash-verified original path (a gate change) |
| single document | no OEM document prints every field | a second OEM document or a measured path, accepted by the methodology proposal |
| registered reviewer | the registry has no accounts | the account setup procedure, then a reviewer re-reads against the private original |
| configuration binding | the dimension page names no trim; tyre printed on the LUXE page | read the AUTOGRAPH brochure page, or photograph the fitted tyre sidewall |
| independent re-read | author read only | independent review |
| exact stock | listing is third-party | Ken's confirmation |
| roof colour | not printed on the sticker | order guide for XKJ, or the physical vehicle |

Front overhang is not the only gap: tyre radius, the tracked-document requirement, the single-document rule and the reviewer also fail the current trial.
The owner-adopted Pathfinder overhang (982 / 1146.52 mm) is a labelled non-OEM proxy and is not used here.
