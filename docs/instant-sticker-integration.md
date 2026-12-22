# Instant Sticker: integration dependencies

Status: built against synthetic fixtures, switched off in production. No
migration, edge function, provider call, cache or publish was made for it.

## What exists

- `src/lib/instantSticker/contract.ts`: a provisional client-side port
  (`rooftopos-vin-intelligence 0.1.0-provisional`). It is not the shared
  contract. It names the smallest set of answers the screen needs.
- `src/lib/instantSticker/orchestrate.ts`: the one place that decides whether
  the VIN service is reached. It is reached only for an allowed caller, a valid
  VIN, and an inventory lookup that succeeded and found nothing.
- `src/lib/instantSticker/prepare.ts`: picks the owner-approved template with
  the existing `approvedTemplateRoute` and draws it with the existing
  `buildRenderLayout`. No template, artwork, dimension or font was added or
  changed. A vehicle with no approved template, a typical-for-trim record, or a
  page that does not fit is refused.
- `src/lib/instantSticker/fixtures/v1`: revision `synthetic-fixtures-v1`. Made-up
  vehicles, one per fuel class, plus partial, long-equipment and refusal cases.
- Screens: `/instant-sticker` (signed-in, shows "switched off"),
  `/admin/instant-sticker` (read-only), and, in development only,
  `/instant-sticker-fixture` and `/instant-sticker-fixture/admin`.

## What the shared contract must supply

1. **Lookup endpoint.** VIN in; one of: report, more than one build, not found,
   provider error (retryable or not), unauthorized, budget exhausted. Replace
   `liveIntelligence` in `liveAdapters.ts`; nothing else changes.
2. **Report shape.** The screen reads `FactoryStickerRenderData`
   (`src/lib/factorySticker/render/contract.ts`), the shape the approved
   templates already read. If the shared service returns raw NeoVIN, EPA and
   NHTSA payloads instead, the normalizer must run server-side and must not
   infer missing values. `generic: true` is refused by the screen.
3. **Dataset revision** on every report, for the Administration screen.
4. **Activation and rooftop permission.** `flags.ts` holds two constants, both
   false. The real switches and the per-rooftop permission need a source;
   until then `rooftopPermitted` is passed as unknown and refused.
5. **Budgets, provider health and latency.** The Administration screen shows
   "Not connected" for these. It needs read endpoints; it writes nothing.
6. **Authorized inventory by stock number.** `liveInventory` looks up by VIN
   on `vehicle_listings` under row-level security. Stock-number lookup is not
   connected: the displayed stock number is resolved from several sources and
   that table does not hold it.
7. **Server-side enforcement.** The browser gate is a courtesy. The shared
   service must itself refuse an invalid VIN, an unauthorized caller, an
   unpermitted rooftop and a spent budget, and must not cache provider answers
   without the owner's approval.

## Not done, by design

- No navigation entry was added for either screen.
- The public `/scan` page and the in-stock sticker workspace are unchanged.
- The Buyers Guide workflow is untouched.
- Scan-to-sticker time against the five-second target is not measured: only
  sticker drawing is, and only on sample data.

## File ownership

Instant Sticker owns `src/lib/instantSticker/**`,
`src/components/instantSticker/**`, `src/pages/InstantSticker*.tsx` and
`src/pages/instantSticker/**`, plus four lines in `src/App.tsx`. It imports
from, and does not edit, `src/lib/factorySticker/**`, `src/lib/vinScan.ts`,
`src/components/scan/**` and `src/components/admin/**`.
