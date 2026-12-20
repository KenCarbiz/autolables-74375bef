ARTWORK EXCHANGE RUNTIME (AutoLabels producer side)

Status: candidate. Closed. Nothing here is registered in a deployed function, no
migration has been applied anywhere but disposable databases, no secret exists, and
the hero-null publication gate (20261210112000, mp_publish_snapshot) is untouched.
This file documents what exists so that the owner can decide what to authorize.

WHAT THE EXCHANGE IS
AutoFilm's server asks AutoLabels' server for a reference to an approved piece of
artwork (a "reference", never bytes, never a URL). The request and the reply are
HMAC-signed envelopes (artwork-reference-exchange.mjs, contract
marketpass-artwork-1.0.0-candidate). The producer here answers only when, at that
moment, the AutoFilm app is entitled, the rooftop mapping is enabled, a placement
grant for that app and channel is active, the platform and rooftop controls allow
delivery on that channel, serving is not paused, the vehicle instance has an open
stay and is in stock, and the fenced lookup (20261210117300) still finds the exact
head, rendition and snapshot.

OBJECTS (supabase/migrations/20261210119000_marketpass_artwork_exchange_candidate.sql)
Tables (RLS on, no policies, no privilege for anon, authenticated, service_role or
sandbox_exec):
  mp_artwork_exchange_nonces         (issuer, nonce) primary key, expires_at, claimed_at.
  mp_artwork_placement_grants        the distribution permission. One row in status
                                     active or suspended per tenant, store, app, channel.
                                     No delete, no truncate, identity columns immutable,
                                     revoked and retired are terminal, revision rises by
                                     exactly 1 on every update.
  mp_artwork_placement_grant_audit   append-only record of every grant insert and update.
Column added: mp_autofilm_rooftop_stores.revision (bigint, starts at 1, bumped by a
trigger on every update). It is the "mapping revision" token.
Functions, EXECUTE for service_role only (all SECURITY DEFINER, search_path pinned):
  mp_claim_artwork_exchange_nonce(issuer, nonce, expires_ms) -> boolean
      One atomic INSERT ... ON CONFLICT DO NOTHING. False for any null, an issuer other
      than 'autofilm-server', an expiry not in the future or more than 60 s ahead.
  mp_purge_artwork_exchange_nonces(limit) -> integer
      Deletes rows more than 5 minutes past expiry, at most limit, skipping locked rows.
  mp_artwork_exchange_authority(tenant, store, instance, vin, app, channel, profile, grant)
      One row: verified, current, entitled, placement_authorized, custody_verified,
      in_stock, grant_revision, mapping_revision, stay_id, expires_at.
  mp_artwork_exchange_reference(same eight parameters)
      Zero or one row: authority_* columns, raw_* columns (from the fenced lookup) and
      expected_* columns (from the primary tables). Never a storage key, bucket or URL.
Owner-only, no grants (Super Admin wiring is a later step):
  mp_issue_artwork_placement_grant(tenant, store, app, channel, expires, reason) -> uuid
  mp_set_artwork_placement_grant_status(grant, expected_revision, status, reason) -> bigint
      Compare-and-set on revision; returns null when the revision is stale.
  mp_artwork_exchange_climate_revision(tenant, store, stay) -> text   (see FAIL CLOSED)
  trigger functions and the audit writer.

Authority semantics worth knowing
  entitled: exactly one app_entitlements row for (tenant, app) with status active and
      no past expires_at; for app autofilm also exactly one enabled
      mp_autofilm_rooftop_stores row for (tenant, store). A missing or duplicate row is
      false. Entitlement is per tenant: app_entitlements has no store column, so it
      cannot tell two rooftops of one dealer group apart. The grant and the mapping do.
  placement_authorized: the grant exists and matches tenant, store, app and channel,
      is active and unexpired; platform enabled with delivery on; rooftop enabled with
      the flag for the channel (marketpass or customer_room); serving not paused.
  custody_verified / in_stock: exactly one open stay for (tenant, store, vin), bound to
      the instance; instance active; in_stock also needs custody_state in_stock and the
      inventory row present. A sold car flips in_stock only; an ended stay flips both.
  verified: inputs well formed and no source row ambiguous (duplicate entitlement,
      two enabled mappings, two open stays).
  expires_at: the earlier of the grant expiry and the 20-second boundary at or below
      now + 30 s (10 to 30 s ahead). The factory compares the authority expiry across
      the reads of one exchange, so a moving now + 30 s could never match. The cost is
      that an exchange whose reads straddle a boundary is refused; a retry with a new
      nonce succeeds. Measured: 3 of 200 sequential exchanges (1.5 percent).

FAIL CLOSED: fields with no truthful primary source
  revisions.climate    The schema stores no climate revision for a stay or a rendition.
                       GEOGRAPHIC-SEASONAL-INTELLIGENCE.md says it must be added to the
                       composition and invalidation contract; it has not been.
                       mp_artwork_exchange_climate_revision() therefore returns NULL and
                       mp_artwork_exchange_reference() returns no row for every vehicle.
                       Until a primary record exists the production exchange can never
                       succeed. Tests install a clearly labelled stand-in inside a
                       scratch database; it is never in a migration.
  Sourced, but check the meaning before relying on it:
  revisions.sign       mp_media_renditions.sign_revision.
  identity.appearanceSha   the single exterior appearance_sha in mp_appearance_evidence
                       for the stay, the snapshot source revision and the master's exact
                       configuration. Two different values, or none, return no row. The
                       registry's own header says evidence is not authorization.
  condition            store_inventory.condition for the stay's inventory row.
  identity.artworkId   the rendition id. compositionSha is the rendition identity_sha.
  placement.family     the constant signature-v1 (the only family the two channels may
                       carry, enforced by a check on mp_media_renditions).

SCHEMA LIMITS FOUND
  - mp_media_delivery_versions, mp_media_delivery_heads and mp_media_renditions DO accept
    channel customer-room (signature-v1 family), and the existing fences treat it. A
    customer-room head was staged and exchanged in the tests.
  - app_entitlements has no per-rooftop dimension (above).
  - Grants exist per app, but the reference is always the autofilm placement; for app
    autolabels the authority is available and the reference returns no row.

ENVIRONMENT VALUES (entered by the owner in the function secrets, never committed)
  MARKETPASS_ARTWORK_EXCHANGE
      Must equal exactly the text  on  for the handler to be enabled. Anything else,
      including unset, true, 1 or ON, is disabled.
  MARKETPASS_ARTWORK_EXCHANGE_KEYS
      A JSON array of 1 to 4 objects:
        [{"id":"k1","requestKey":"<hex>","responseKey":"<hex>"}]
      id matches ^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$ and is unique. Each key is hex of 32
      to 128 bytes. requestKey and responseKey must differ. Anything else makes
      parseArtworkExchangeKeys return null and the producer stays disabled. Key
      material is never logged and never part of an error.

HTTP MAPPING (artwork-exchange-runtime.mjs, createArtworkExchangeHandler)
  POST on exactly /artwork-exchange/v1, no query string, content type application/json
  (optionally ; charset=utf-8), body at most 20000 bytes (hard cap while reading).
  The body is the request envelope {keyId, body, signature}.
  Success: 200, application/json, cache-control no-store, the reply envelope.
  Every other outcome (disabled, wrong method, path, query, content type, oversize,
  malformed, bad key id or signature, replayed nonce, failed authority, no reference,
  deadline, any exception) is one identical empty 404 with cache-control no-store.
  Database ports (createArtworkExchangePorts) race every call against a deadline
  (default 2000 ms) and throw on expiry. The nonce claim is its own committed statement.
  The handler is NOT registered in any function entry point. A deployer must add one
  route, read the two environment values, build the ports from a service client's rpc,
  and construct createArtworkReferenceProducer. That wiring is deliberately absent.

KEY ROTATION
  1. Generate a new pair (different request and response keys, 32+ random bytes each,
     hex) under a new id, outside the repository.
  2. Add the new pair to the producer (MARKETPASS_ARTWORK_EXCHANGE_KEYS now lists old
     and new). The producer accepts both.
  3. Add the pair to the consumer (AutoFilm) and switch the consumer's active id.
  4. After the old id has no traffic, remove the old pair from both sides. A request
     signed with the removed id is refused (uniform 404) before any nonce is consumed.
  A response signed with the request key, or a reflected request, is refused by the
  consumer. Request and response keys are always different.

WHAT REMAINS CLOSED
  - No route, no deployment, no secret, no applied migration outside scratch databases.
  - The hero-null publication gate stands: no snapshot body may carry a hero image.
  - No paid generation, dispatch or worker is enabled by anything here.
  - The grant command functions have no caller. Nobody can issue a grant yet.
  - No schedule is registered for the nonce purge (a migration must not carry one).
    Until one is, the nonce table grows by one small row per accepted exchange.
  - The reference function returns no row at all until a climate source exists.

REAL VERSUS EMULATED
  Real: PostgreSQL 16 scratch databases; the whole migration chain through 119000;
  two-session and 16-session nonce races; real psql sessions as the service_role
  stand-in; the real producer and consumer factories; the real runtime ports and
  handler; real HTTP over 127.0.0.1; real Web Crypto HMACs.
  Emulated: the AutoFilm consumer's own context reads (the real ones read AutoFilm's
  tables; the test reads the same SQL functions from a separate session); the
  hosted role defaults and app_entitlements (stub created in the test directory, with
  the real UNIQUE constraint dropped inside a rolled-back transaction to reach the
  duplicate-row branch); the custody writer (copied stub); the climate source; the
  Supabase client (psql stands in, so latencies are not production latencies).

WHAT WAS NOT RUN
  - PostgreSQL 17 (the workflow matrix runs it; only 16 was available).
  - Anything against a hosted database, Supabase, Deno, or an edge function runtime.
  - The module under Deno (it uses only Web Crypto, URL, Request, Response, streams).
  - TypeScript or Swift compilation of anything.
  - Super Admin wiring, the AutoFilm consumer implementation, nonce purge scheduling.
  - A real climate or appearance review pipeline.

TESTS
  bash scripts/test-marketpass-media-contracts.sh          (includes the database-free
      runtime unit test)
  bash scripts/test-marketpass-artwork-exchange.sh [16|17] (scratch alx_<pid> database:
      chain + 119000, replay fingerprint, SQL suites, nonce races, HTTP integration)
  node scripts/plant-marketpass-artwork-exchange.mjs       (mutation plants on scratch
      copies; every plant must turn a check red)
