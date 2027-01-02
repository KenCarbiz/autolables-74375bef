# Native delivery: five decisions

Everything here is proposed SQL and closed code, tested with synthetic data. Each decision was built the recommended way so the work could finish. Changing one later does not change the signed exchange unless the table says so.

"Wire" means the request, reply, pins and fixtures AutoFilm already holds.

## 1. AutoFilm owns the rooftop's layout preference

**Built:** AutoLabels has no rooftop layout table. AutoFilm signs the layout into each request. AutoLabels checks it against Super Admin's list and against the approval of that exact artwork.

**Alternative:** AutoLabels stores the preference.

| If the alternative is chosen | |
| --- | --- |
| SQL | A rooftop preference table with its own history and permissions. `mp_native_delivery_layout_policy` returns it in `rooftop_layout`, which is null today |
| Code | None in the authority: a value there is already enforced. AutoFilm's setting screen has to write to AutoLabels |
| Wire | No change. A request with another layout would be refused as `composition` |

**Risk as built:** if AutoFilm sends the wrong layout, and that layout is allowed, AutoLabels cannot notice. The result is a wrong but permitted design, never wrong artwork.
**Risk of the alternative:** two systems hold one setting and can drift apart.

## 2. AutoLabels owns artwork eligibility and Super Admin authority

**Built:** AutoLabels alone decides whether artwork may be delivered. Only Super Admin writes the allow-list and approvals. Dealership users, including owners, are refused by every one of those commands. AutoFilm receives an answer, and cannot supply evidence.

**Alternative:** AutoFilm also holds a Super Admin artwork control.

| If the alternative is chosen | |
| --- | --- |
| SQL | None for a second control that only blocks. For one that can allow, a shared and signed approval record |
| Code | A blocking control is a check in AutoFilm before it asks. An allowing one needs a new trusted source in the authority |
| Wire | No change for blocking. An allowing control needs a new contract version |

**Risk as built:** if AutoLabels is down, no MarketPASS artwork is delivered and AutoFilm shows its fallback.
**Risk of the alternative:** with two places that can say yes, a revocation in one may not reach the other.

## 3. Approval is bound to one composite and its layouts

**Built:** Super Admin approves one exact image by naming three digests: the composite, the vehicle and the background. Lighting and position come from the composition it is bound to. The approval lists the layouts it may be used in. Any other layout is refused even if Super Admin allows it in general. One live approval per image. Changing the layouts means revoking and approving again.

**Alternative A:** approve the image, and let the general allow-list decide the layouts.
**Alternative B:** approve a vehicle and a background once, and accept any composite made from them.

| | A | B |
| --- | --- | --- |
| SQL | `mp_native_delivery_registry` returns the allow-list instead of the approval's layouts | A new pair approval table, and the registry joins on it |
| Code | None | None |
| Wire | No change | No change |

**Risk as built:** one approval per image, so the work grows with the number of vehicles and lighting variants.
**Risk of A:** a layout whose text covers the vehicle is used with nobody having looked at it.
**Risk of B:** a badly composed image is delivered without anyone having seen it.

## 4. Calibration is recorded by the server and verified by a second person

**Built:** when a generation job completes, the database records for the result and for each parent whether it is a calibration render. It uses the job's own canvas, profile and receipt. Nobody can record "not calibration" by hand. An independent reviewer then states what they see. If the two differ, the image is treated as calibration for good. Until somebody has verified it, it is not delivered.

Super Admin can flag an image as calibration, never as ordinary. That is the only record for renders made outside the generation queue.

**Alternative A:** trust the automatic record, with no reviewer.
**Alternative B:** let a program verify, by opening the stored file and measuring it.

| | A | B |
| --- | --- | --- |
| SQL | One line in `mp_artwork_digest_standing`: an unverified record counts | `mp_artwork_digest_standing` accepts a verifier account of its own, with a service-only command |
| Code | None | A worker that reads private storage and reports size and digest |
| Wire | No change | No change |

**Risk as built:** every image, vehicle and composition digest needs a person, and so does each background, window sticker and configuration once. A single mistaken "disagrees" permanently blocks that digest.
**Risk of A:** the record and its check come from the same source, so an error in one is in both.
**Risk of B:** a program measures size but does not recognise a calibration scene that was made smaller.

## 5. 2560x1440 is private calibration only

**Built:** anything stored at 2560x1440, or made for the `mp-ref02-desktop-hidpi` profile, is calibration. It cannot be approved, has no registry row and is refused by the pins, the gateway and the file check. Only 1920x1080 is delivered.

**Alternative:** also deliver 2560x1440 to high-density screens.

| If the alternative is chosen | |
| --- | --- |
| SQL | Calibration can no longer be read from the size, so it needs a stated job kind everywhere, and the constraints on size are replaced |
| Code | `NATIVE_DESKTOP`, the gateway check and the reader's size rule |
| Wire | **Yes.** The pins fix 1920x1080, so this needs a new contract version, schema and fixtures, agreed on issues #239 and #1098 |

**Risk as built:** high-density desktop screens scale a 1920x1080 image up in the browser.
**Risk of the alternative:** the simplest protection against showing a calibration render is lost.

## What the owner still has to decide

1. Confirm or change each of the five decisions above.
2. Name the independent reviewer. That person cannot be an administrator. Without one, nothing can be verified or delivered.
3. Retire the `mp-ref02-desktop-hidpi` profile, or keep it for calibration under its current name.
4. Choose the source of VIN decodes for used and CPO vehicles. None writes year, make and model today. Delivery does not need it, but until then the identity of a used vehicle is what the dealer entered.
