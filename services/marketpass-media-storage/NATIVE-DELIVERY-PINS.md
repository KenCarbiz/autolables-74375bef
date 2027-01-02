# MarketPASS native delivery: `marketpass-native-delivery/1`

Status: candidate, closed. It is not registered in any function, no key exists, no migration is applied and every result carries `publicationAuthorized: false`. Everything below is proven with synthetic data only.

| What | File |
| --- | --- |
| Shape, constants, pins validators (may be vendored) | `native-delivery-contract.mjs` |
| Registered layouts and composition codes | `marketpass-layout-registry-v1.json` |
| Producer authority | `native-delivery-authority.mjs` |
| Signed wire, producer and reference consumer | `native-delivery-exchange.mjs` |
| HTTP exchange and byte gateway composition | `native-delivery-runtime.mjs` |
| Host: database login, private storage, clock and both handlers | `native-delivery-server.mjs` |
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
| Vehicle identity, exact configuration, VIN photograph | `mp_native_delivery_vehicle(p_tenant, p_store, p_stay)` | In `supabase/proposed` only |
| Registry record, calibration flag, layouts this composite is approved for | `mp_native_delivery_registry(p_tenant, p_store, p_version)` | In `supabase/proposed` only |
| Revocation, calibration and origin per digest | `mp_native_delivery_digest_evidence(p_tenant, p_digests)` | In `supabase/proposed` only |
| Provider receipts and reference registry entries the server holds | `mp_native_delivery_trust(p_digests)` | In `supabase/proposed` only |
| Super Admin's layouts | `mp_native_delivery_layout_policy(p_tenant, p_store, p_condition)` | In `supabase/proposed` only |

Two proposed migrations, each with a rollback file: `20270101110000_marketpass_native_delivery_evidence.sql` (the records) and `20270101120000_marketpass_native_delivery_reads.sql` (the last five reads). Until both and their proposed prerequisites are applied, every exchange ends in `evidence-unavailable`. Each row carries `as_of`, the database statement time in millisecond ISO form, except the trust rows. A missing, repeated or extra digest row is a refusal. Every record starts empty, so applying the migrations makes nothing deliverable.

### The records, and what changes if a decision changes

The choices still open are in `NATIVE-DELIVERY-DECISIONS.md`. Each source has one place to change, and none of them is on the wire.

| Record | How it is filled | The place to change |
| --- | --- | --- |
| Calibration per digest, `mp_artwork_digest_provenance` | By triggers when a generation job completes and when an object, rendition, lineage edge, slot, plate, photograph or OEM document is stored. Nobody can record "not calibration" by hand. Super Admin can only say a digest **is** calibration, and that is never cleared | `mp_artwork_digest_facts` |
| Independent verification, `mp_artwork_digest_verifications` | A reviewer who is not an administrator states what they see. The database compares | `mp_artwork_digest_standing` |
| Codes, `mp_artwork_configuration_documents` | The exact document whose SHA-256 is the configuration digest; the table refuses any other | `mp_native_delivery_configuration` |
| VIN decode, `mp_vehicle_decode_records` | Copied from an existing `vehicle_source_records` row of kind `oem_authorized`, `neovin` or `vin_decode` | `mp_native_delivery_decode` |
| Dealer's own photographs, `mp_vehicle_photographs` | Super Admin intake for an open stay, then an independent reviewer who states the VIN they see. One digest belongs to one VIN everywhere | `mp_vehicle_photograph_approved` |
| Approval of one composite, `mp_artwork_delivery_approvals` | Super Admin names the composite, vehicle and background digests and the layouts | the `y` join in `mp_native_delivery_registry` |
| Layout allow-list, `mp_marketpass_layout_policy` | Super Admin, per condition, revisioned and audited | `mp_native_delivery_layout_policy` |

What the rows do and do not say:
- A digest counts only when it is `verified`: the stored facts still derive to what was recorded, and a still-independent reviewer saw the same. `unrecorded` and `unverified` give no row. `disagrees` is read as calibration, and a stored disagreement is permanent.
- Anything stored at 2560x1440, or made for `mp-ref02-desktop-hidpi`, is calibration whatever else is recorded. The registry has no row for such an object and it cannot be approved for delivery.
- Two calibration renders are not detectable from the database: one made by the offline calibration runner and never stored, and one resized before it was stored. Super Admin's flag covers the first when somebody knows about it. The reviewer is the only control on the second.
- `decode_verified` for a used or CPO vehicle needs a decode record whose source payload is unchanged, which agrees with the VIN's year character and which the inventory record does not contradict. The VIN check digit is not verified. Without one it is false and the year, make and model are the dealer's. Nothing writes decode records from a decoder today, so that is the normal case. It changes nothing about the artwork: used and CPO artwork must come from this stay's own photograph either way.
- `photo_sha` is an approved photograph of this stay. Its fallback `actual-vin-photo` also needs the digest to be verified.
- The VIN seen in a photograph, and the rights to it, are statements by people. So is the 1920x1080 a reviewer says they saw.
- A provider receipt here is the receipt reference stored with the job or plate. The database can show it has not changed since, not that the provider issued it.
- `mp_native_delivery_trust` is derived live from the source records, not from the provenance table, so a withdrawn background slot, an evidence exclusion or a revoked photograph stops delivery at once.

### The layout in the request

AutoFilm owns the rooftop's layout preference. AutoLabels has no table for it, and `rooftop_layout` is always null.

AutoLabels trusts that a holder of the request key sent this layout, for this vehicle, grant and environment, within 15 seconds and once. It does not trust that the layout is allowed or that the artwork suits it: the layout must be in Super Admin's list **and** in the approval of that exact composite. It cannot tell whether the rooftop really chose it. If AutoFilm sends the wrong allowed layout, AutoLabels will approve it.

### Deadlines and the gateway's two reads

`mp_authority_cap` moves every 20 seconds, so two reads of one unchanged authorization can name two deadlines. The gateway no longer compares deadlines for equality. It requires both to be ahead when the bytes are released, and the second not to be earlier than the first. Everything else the two reads return must still be equal.

### What the gateway re-reads about the composite

A signed delivery names one composition digest, delivered under one approval of that exact composite. The gateway's request carries neither. Until 2 January 2027 the gateway re-certified only the object, its vehicle source and its background on each of its two reads, so a composition digest that was excluded or flagged as a calibration render, or a delivery approval that was revoked, after the signature still released the bytes (six planted cases, all HTTP 200).

On each of its two reads the gateway now reads `mp_native_delivery_registry` for the version itself and refuses unless that current record:

- names the same tenant, version, object, vehicle source and background the gateway was asked for, and is not superseded;
- is not a calibration render, and its object and background approvals and storage check stand;
- carries a composition digest and a standing delivery approval with at least one registered layout;

and unless that composition digest passes the same per-digest evidence as every other digest in the lineage (recorded, independently verified, not revoked, not historical, not a calibration render). The composition digest comes from the registry, never from the caller.

**Limit.** The gateway does not know which layout the envelope was signed for, because the media proof does not carry it. It proves that an approval of this exact composite still stands, not that the approval still lists that layout. Narrowing an approval's layouts means revoking it and approving again; between those two commands the gateway refuses, and afterwards it serves if any layout is approved. Closing this would mean carrying the approval or the layout in the media proof, which is a change to what both sides handle and is not made here.

The wire, the pins and the fixtures are unchanged.

### Proposed, not done: retiring `mp-ref02-desktop-hidpi`

The profile is registered at 2560x1440 in `mp_generation_native_profiles`, the composition matrix and the generation contract as a MarketPASS destination. Native delivery refuses it, but a slot for it can still be registered. Retiring it means removing it from those three places in one coordinated change, after checking that the calibration work does not depend on the name. It is not touched here.

The historical gate must come from `loadHistoricalDigests` with the committed pin. It excludes artwork and never supplies a candidate.

## The host

`createNativeDeliveryServer(config, { postgres, fetch })` returns one `fetch(request)` for both paths. It is not registered as a function and does not read the environment. Without `enabled: true` nothing is constructed and every request is a 404. With it, a missing or weak credential, key or storage origin stops the host from being built; the error names what is missing, never its value.

- **Database:** the `postgres` driver over TLS, signed in as `mp_native_delivery_login`. Each transaction assumes `mp_native_delivery_runtime`, never `service_role`, and is read-only except the one that claims a nonce. Logins named like the platform's own are refused.
- **Storage:** the existing private storage adapter, one port per tenant, chosen by the gateway's own scope.
- It contains no generation, provider or paid call. `publicationAuthorized` and `paidDispatch` are false in every reply.

### The credential

`20270102110000_marketpass_native_delivery_runtime_role.sql` creates two roles and holds no password.

| Role | What it is |
| --- | --- |
| `mp_native_delivery_runtime` | Cannot sign in. May execute seventeen functions: the twelve in `NATIVE_RPC` and the five statements in `server-authority-ports.mjs`. No table, view, sequence, membership or ownership |
| `mp_native_delivery_login` | Created unable to sign in. At most eight connections, five seconds per statement. Member of the runtime role only, and inherits nothing from it |

Release order: the thirteen prerequisites, `20270101110000`, `20270101120000`, then the owner-run `20270101120000_marketpass_native_delivery.sandbox.sql`, then `20270102110000`. The last one refuses to apply while any other role can reach the evidence tables.

**The owner's private step,** only after the migration is applied and only when the host is about to be switched on:

1. On the owner's own machine, generate a new random password of at least 32 letters and digits with a password manager. Use it nowhere else.
2. In the database's own SQL editor, as the owner, type one statement: `ALTER ROLE mp_native_delivery_login LOGIN PASSWORD`, then a space, then that password between single quotes, then a semicolon. Typing its SCRAM-SHA-256 verifier instead works the same and keeps the password itself out of the editor and the server's log; prefer that where a verifier can be made locally. Do not save the query.
3. Put the same password in the host's secret store as `MP_NATIVE_DELIVERY_DB_PASSWORD`. Never in chat, GitHub or a Lovable message.
4. Run `supabase/manual/marketpass_native_delivery_credential_readback.sql`. Rows 1 to 7 must say true. Read rows 8 to 11.

To close the door again: `ALTER ROLE mp_native_delivery_login NOLOGIN PASSWORD NULL;`, then end any session it still has open.

**What no migration of this credential can change.** A right granted to PUBLIC belongs to every role in the database, this one too. On the scratch database that is two functions with owner rights (`has_role` and a stand-in for `vehicle_history_record_milestone`), a few small functions with the caller's own rights, pgcrypto, and temporary tables. None of the native delivery functions is open to PUBLIC. The hosted list can be longer and has not been read; the readback prints it. The login can also change its own password and session defaults, which PostgreSQL allows every role.

### Running the host

`native-delivery-app.mjs` reads the configuration. Two entries use it: `native-delivery-node.mjs`, a Node 22 service, and `native-delivery-edge.ts`, a proposed Supabase Edge Function. Neither is started, registered or deployed by anything in this repository.

| Variable | What it holds | Secret | If missing or malformed |
| --- | --- | --- | --- |
| `MARKETPASS_NATIVE_DELIVERY` | The switch. Only the exact word `enabled` turns it on | No | Off: every request is a 404 |
| `MARKETPASS_NATIVE_DELIVERY_ENVIRONMENT` | The environment name both sides sign, and the one used in the media proof keys | No | Closed |
| `MARKETPASS_NATIVE_DELIVERY_ORIGIN` | The fixed producer origin AutoFilm signs and calls, `https://` and a host only | No | Closed |
| `MARKETPASS_NATIVE_DELIVERY_BRAND` | The one make it delivers, for example `INFINITI` | No | Closed |
| `MARKETPASS_NATIVE_DELIVERY_BASE_PATH` | Optional. The path in front of the two routes, for a host that adds one | No | Empty: no prefix. Malformed: closed |
| `MARKETPASS_HISTORICAL_MANIFEST_OBJECT` | Object key, in the private bucket, of the list of excluded artwork. Its bytes must hash to the committed pin | No | Closed |
| `MARKETPASS_ARTWORK_EXCHANGE_KEYS` | JSON array of 1 to 4 `{id, requestKey, responseKey}` shared with AutoFilm | **Yes, owner** | Closed |
| `MARKETPASS_MEDIA_PROOF_KEYS` | JSON object: environment to `{keyId, secret}` | **Yes, owner** | Closed |
| `MP_NATIVE_DELIVERY_DB_PASSWORD` | The password of `mp_native_delivery_login` | **Yes, owner** | Closed |
| `MP_NATIVE_DELIVERY_DB_ADDRESS` | Optional. `host:port/database`, with `#<project ref>` behind a pooler. Never a user or password | No | The address in `SUPABASE_DB_URL` is used |
| `MP_NATIVE_DELIVERY_DB_TLS` | `off` is accepted for a database on the same machine only | No | TLS required |
| `SUPABASE_DB_URL` | Supplied by the platform to an edge function. Only its host, port, database and pooler suffix are read; its user and password are dropped | **Yes, platform** | Closed, unless the address above is set |
| `SUPABASE_URL` | The project origin, for private storage | No | Closed |
| `SUPABASE_SERVICE_ROLE_KEY` | The storage key | **Yes, platform** | Closed |
| `PORT`, `HOST`, `MP_NATIVE_DELIVERY_DRIVER` | Node service only: where it listens, and the driver if it is not installed as `postgres` | No | 8787, 127.0.0.1, `postgres` |

**As an edge function.** `node services/marketpass-media-storage/package-native-delivery-edge.mjs <empty directory>` writes the twenty files it needs, flat, as the staging intake function does. It names no function, because none has been approved. Before it could serve AutoFilm these have to be settled:

- **The path.** Supabase serves a function at `/functions/v1/<name>/`. The signed contract fixes the image path as `/private-marketpass-media/v1/<id>` directly under the producer origin, AutoFilm calls exactly that, and it refuses redirects. So the producer origin has to be a host that forwards the two paths to the function, or both sides have to agree a change. The project's own address cannot be the producer origin.
- **The database address.** The platform's connection string has to reach PostgreSQL with a custom login, over TLS. Not verified on Lovable Cloud.
- **The storage key.** The only server key the platform gives a function is the service role key. The database credential is narrow, but a process that holds this key can reach far more through the hosted API. A storage-only credential would close that and does not exist today.
- **The excluded-artwork list** has to be placed in the private bucket.

**As a Node service.** The staging intake notes record that Lovable Cloud accepts no outside database connection and hands out no service key. If that still holds, this entry can only run against a Supabase project the owner controls directly.

## Layout registry

The eight identifiers are registered in AutoFilm (`MP_LAYOUTS`); AutoLabels itself renders five. The JSON file is a pinned mirror with the source commit and blob, and its contents must hash to the value in `native-delivery-contract.mjs`. To change it, update the source, the mirror and the hash together. Set `MARKETPASS_AUTOFILM_ROOT` to an AutoFilm checkout to have the suite compare the mirror with its source.

## Tests

```
node services/marketpass-media-storage/test-native-delivery-app.mjs
node services/marketpass-media-storage/test-native-delivery-authority.mjs
node services/marketpass-media-storage/test-native-delivery-exchange.mjs
node services/marketpass-media-storage/test-private-gateway-boundary.mjs
node services/marketpass-media-storage/build-native-delivery-fixtures.mjs --check
npm install --prefix /tmp/alx-driver --no-save postgres@3.4.9
bash scripts/test-marketpass-native-delivery-reads.sh [16|17] [production|development]   # scratch PostgreSQL, database to image
```
