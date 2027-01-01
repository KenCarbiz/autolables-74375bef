# MarketPASS native delivery: `marketpass-native-delivery/1`

Status: candidate, closed. It is not registered in any function, no key exists, no migration is applied and every result carries `publicationAuthorized: false`. Everything below is proven with synthetic data only.

| What | File |
| --- | --- |
| Shape, constants, pins validators (may be vendored) | `native-delivery-contract.mjs` |
| Registered layouts and composition codes | `marketpass-layout-registry-v1.json` |
| Producer authority | `native-delivery-authority.mjs` |
| Signed wire, producer and reference consumer | `native-delivery-exchange.mjs` |
| HTTP exchange and byte gateway composition | `native-delivery-runtime.mjs` |
| Wire schema | `schemas/marketpass-native-delivery-1.schema.json` |
| Pins schema | `schemas/mp-native-delivery-pins-v2.schema.json` |
| Fixtures (rebuild with `build-native-delivery-fixtures.mjs`, never by hand) | `fixtures/marketpass-native-delivery-1.fixtures.json` |

The v1 exchange (`mp-artwork-exchange-v1`), the shared validator and the Customer Room profiles are unchanged. `mp-native-delivery-pins-v1` is withdrawn: nothing consumed it.

## The exchange

Two operations, one endpoint: `POST /artwork-exchange/native/v1`, `application/json`, at most 20000 bytes.

1. `authorize`: AutoFilm states the vehicle, grant, layout, lighting and position. AutoLabels returns the pins. AutoFilm's server stores them with its own record of the room.
2. `deliver`: AutoFilm sends the stored `registryRevision` and `pinsDigest`, plus its media grant. AutoLabels derives everything again, twice. It answers only if the result still equals the stored pins.

The reply carries the pins, the v1-shaped `reference` and a `gateway` instruction. It never carries bytes or an absolute URL. The bytes come from the existing private gateway at the fixed producer origin plus `gateway.path`, with the two `gateway.headers`. That gateway re-checks revocation, lineage, calibration, size and digest on both of its authorization reads.

### Signing

- Envelope: `{keyId, body, signature}` in both directions. `body` is a string; sign and verify that exact string.
- HMAC-SHA256, hex, over the UTF-8 of `JSON.stringify(["marketpass-native-delivery/1", direction, keyId, body])`. `direction` is `request` (signed with `requestKey`) or `response` (signed with `responseKey`).
- Keys are the existing `MARKETPASS_ARTWORK_EXCHANGE_KEYS`. The protocol name separates the two exchanges: a signature from one does not verify in the other.
- Request body: the keys in the order the schema's `requestBody` lists them, no whitespace, a fresh UUID nonce, and at most 15 seconds between `issuedMs` and `expiresMs`.
- Reply body: `[sha256(request body), nonce, payload string]`.
- `pinsDigest`: SHA-256 over canonical JSON of the pins (object keys sorted, no whitespace).

## What the consumer verifies, in order

`verifyNativeDeliveryReply` is the executable form, and the fixtures give the exact verdict for each case. Stop at the first failure. Show the fallback you can already authorize yourself.

1. Your own state first. For `deliver`, the stored pins are valid, describe this target and hash to the `pinsDigest` you are sending (`local-target`, `local-pins`).
2. Envelope shape and the same `keyId` (`envelope`), then the response signature (`signature`).
3. The reply answers this request: body hash and nonce (`binding`).
4. Exact payload keys, contract and operation (`contract`); issuer, audience and environment (`audience`); times against your own clock (`expiry`).
5. `outcome: "refused"`: stop, with `reason` and `fallback`.
6. The pins are valid and hash to their digest (`pins`). They match your target: scope, channel, profile, grant, mapping, layout, lighting, position, registry revision, origin and environment (`target`). For `deliver` the digest equals the stored one (`pins`).
7. `reference` passes `validateCrossPlatformArtwork` against the **stored** pins (`reference`).
8. `gateway` names this version, grant, rooftop and environment as a relative path (`gateway`).
9. Re-read your own room, listing, entitlement and stored pins. If anything changed, discard the reply.
10. Fetch the bytes server-side without following redirects. Check length, SHA-256, `image/webp` and 1920×1080 against the stored pins. Draw them at their native size.

### What the consumer must not derive from a reply

- The expected scope, grant, layout, lighting, position or channel. These come from AutoFilm's own room and rooftop records.
- The expected pins of a `deliver` reply. These are the stored ones, never `payload.pins`.
- Permission. An `authorize` reply is AutoLabels' authority only. AutoFilm still needs its own current entitlement, mapping and stock check. Copying the target's scope into the context without comparing it with `pins.scope` is the gap the review found in `readContext`.
- The producer origin, an image URL, or permission for Customer Room or Inventory.
- A substitute. `fallback` names a kind of image, not an image.

## Refusals

A request that is unsigned, malformed, replayed, expired, for another environment or origin, or whose grant or mapping is not current gets one empty 404. There is no reason to read from it. Everything else is a signed refusal:

| `reason` | Meaning | Consumer action |
| --- | --- | --- |
| `custody` | Not in stock, or custody is not verified | Remove the artwork |
| `permission` | Super Admin, rooftop, preference or layout policy does not allow it | No MarketPASS artwork; use `fallback` if it is not null |
| `vehicle` | Decode record missing, contradictory or another brand | Fallback |
| `composition` | Requested layout, lighting or position is not the rooftop's authorized one, or the artwork is not registered for it | Re-read the rooftop setting, then `authorize` |
| `unmatched` | No approved artwork for this exact vehicle | Fallback |
| `source-kind` | Factory artwork for a used or CPO vehicle, a photograph for a new one, or representative artwork | Fallback |
| `configuration-mismatch` | Year, model, trim, paint, roof, wheel, appearance or configuration differs | Fallback |
| `vin-photo-mismatch` | The photograph is of another VIN | Fallback |
| `rendition` | Not WebP at exactly 1920×1080 in `wide-16x9` | Fallback |
| `revisions` | A revision is missing or not canonical | Fallback; report it |
| `registry` | Not the current head, superseded, or the registry, binding and digests disagree | Fallback |
| `approval` | Vehicle, background, rendition or storage approval is not current | Fallback |
| `historical` | A digest or ancestor is in the excluded archive | Fallback; never retry |
| `revoked` | A digest or ancestor is revoked, or its state is not stated | Delete stored pins; fallback |
| `calibration` | The render or an ancestor is, or may be, a calibration render | Fallback; never retry |
| `lineage` | Ancestry is incomplete, unattested, cyclic or does not contain the pinned vehicle and background | Fallback |
| `reference` | The fenced lookup disagrees with the primary record | Fallback; report it |
| `evidence-stale` | Evidence is older than 30 seconds, or changed during the exchange | Retry once with a new nonce |
| `evidence-unavailable` | A read failed or timed out | Fallback; retry later |
| `pins-stale` | The stored pins are no longer current | `authorize` again |
| `media-grant` | The media grant is not current for this version | Fallback; renew the grant |
| `expiry` | Too little authority left to deliver | Retry once with a new nonce |

`fallback` is one of:
- `actual-vin-photo`: an authorized, unrevoked, non-historical photograph of this VIN exists. AutoFilm uses its own authorized copy.
- `neutral-scenery`: no such photograph is proven. AutoFilm uses only its own approved scenery.
- `null`: MarketPASS permission or custody for this vehicle is refused or could not be established, so MarketPASS shows no artwork.

## Fixtures

`testKey` is a repeated byte and is for tests only. Inject `nowMs` from each case; never use the wall clock.

| Case name | Expected result |
| --- | --- |
| `valid …` | Accepted |
| `refused …` | One signed refusal per `reason` |
| `not found: …` | `reply` is `null`, meaning the 404 |
| `reject: …` | The consumer must refuse it. `resigned` ones carry a valid signature, so only the named check stops them |

## Where the evidence comes from

The authority takes a target and nothing else. It reads through `rpc`, and the wire never supplies evidence.

| Evidence | Read | State |
| --- | --- | --- |
| Entitlement, grant, mapping, custody, stock | `mp_artwork_exchange_authority` | In `supabase/migrations` |
| Pins and fenced lookup | `mp_artwork_exchange_reference` | In `supabase/migrations` |
| Super Admin and rooftop controls | `mp_effective_dealer_media_preferences` | In `supabase/migrations` |
| Selected composition and approved binding | `mp_composition_resolve` | In `supabase/migrations` |
| Vehicle, background and rendition approvals | `mp_rendition_approvals_current` | In `supabase/migrations` |
| Ancestry | `mp_generation_lineage_ancestry` | In `supabase/proposed` only |
| VIN decode, exact configuration, VIN photograph | `mp_native_delivery_vehicle(p_tenant, p_store, p_stay)` | In `supabase/proposed` only |
| Registry record, calibration flag, approved layouts | `mp_native_delivery_registry(p_tenant, p_store, p_version)` | In `supabase/proposed` only |
| Revocation, calibration and origin per digest | `mp_native_delivery_digest_evidence(p_tenant, p_digests)` | In `supabase/proposed` only |
| Super Admin's layouts | `mp_native_delivery_layout_policy(p_tenant, p_store, p_condition)` | In `supabase/proposed` only |

The last four are `20270101120000_marketpass_native_delivery_reads.sql`, with a rollback file. Until it and its proposed prerequisites are applied, every exchange ends in `evidence-unavailable`. Each row carries `as_of`, the database statement time in millisecond ISO form. A missing, repeated or extra digest row is a refusal.

The migration adds three records that start empty, so nothing is deliverable until Super Admin fills them:
- `mp_artwork_digest_provenance`: whether a digest is a calibration render, and what attests it. The answer is required. An unrecorded digest returns no row, and a calibration flag can be set but never cleared. Everything in an ancestry needs a record, including the configuration, window sticker and composition digests that a generation job records as parents.
- `mp_artwork_configuration_codes`: trim, paint, roof and wheel codes of a configuration that already has OEM evidence. The codes are a Super Admin statement; the database cannot recompute the configuration digest from them.
- `mp_marketpass_layout_policy`: the layouts allowed for new, used and CPO vehicles.

What the rows do and do not say:
- `decode_verified` is true only for a new vehicle whose configuration has reviewed OEM evidence that the inventory record does not contradict. For used and CPO vehicles it is false, and the authority does not require it.
- `photo_sha` is the source of this stay's own approved actual-vehicle master. No table stores a digest of a dealer's other photographs, so a vehicle without such a master gets `neutral-scenery` as its fallback.
- `rooftop_layout` is null because AutoLabels stores no rooftop choice. Super Admin's list is then the whole rule, and the rooftop's own choice is what AutoFilm signs into the request.
- `approved_layouts` is the same allow-list. No record approves one artwork for one layout.

`readTrust` returns the same registry digests and provider receipts the generation worker's lineage gate uses. No table holds them yet, so the server has to supply them. The historical gate must come from `loadHistoricalDigests` with the committed pin. It excludes artwork and never supplies a candidate.

## Layout registry

The eight identifiers are registered in AutoFilm (`MP_LAYOUTS`); AutoLabels itself renders five. The JSON file is a pinned mirror with the source commit and blob, and its contents must hash to the value in `native-delivery-contract.mjs`. To change it, update the source, the mirror and the hash together. Set `MARKETPASS_AUTOFILM_ROOT` to an AutoFilm checkout to have the suite compare the mirror with its source.

## Tests

```
node services/marketpass-media-storage/test-native-delivery-authority.mjs
node services/marketpass-media-storage/test-native-delivery-exchange.mjs
node services/marketpass-media-storage/build-native-delivery-fixtures.mjs --check
bash scripts/test-marketpass-native-delivery-reads.sh [16|17]   # scratch PostgreSQL
```
