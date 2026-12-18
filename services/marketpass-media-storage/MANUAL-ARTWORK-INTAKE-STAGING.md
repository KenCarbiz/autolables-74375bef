# Private manual artwork intake – first candidate

No deployment, hosted schema or role changes, ticket creation, approval, binding, generated artwork or customer delivery. No shared Edge source was added. The separate Node worker is intentionally unmounted. Admin production builds stay off; the form is hidden without both `VITE_MARKETPASS_IMAGE_STUDIO_ROUTE=on` and `VITE_MARKETPASS_MANUAL_ARTWORK_INTAKE=on` and cannot run in fixture/demo mode.

## First safe file envelope

One native 1920 × 1280, fully opaque, non-interlaced, metadata-free 8-bit RGB PNG, no more than 2 MiB encoded, for either authorized Retail facade profile. These are candidate bounds, not a live upload limit. No JPEG/WebP, recompression, rescaling, URLs, alpha, animation, old-archive input, or venue/vehicle guessing. The worker verifies structure, CRCs, exact bounded decompression, filter reconstruction and the ticket’s digest before using existing create-only private storage with byte-for-byte readback. Do not route it into the shared Edge bundle; use a separately reviewed, time/memory/concurrency-bounded private worker configured only for the confirmed staging site.

## Runtime adapters (implemented, not mounted)

`manual-intake-runtime.mjs` supplies the handler's four trusted ports:

- **Session.** `createSupabaseSessionVerifier` checks the bearer token against the project's published asymmetric signing keys (ES256 or RS256 only; a shared-secret HS256 project is refused because the worker must not hold the signing secret): issuer, audience, `authenticated` role, not anonymous, expiry, `aal2`, user and session ids. The verified user and session ids, never request fields, go to the database, which re-checks the live `auth.sessions` row (sign-out or revocation deletes it), `aal2`, expiry and the platform administrator role at every step.
- **Ticket.** `readCurrentGrant` reads `mp_manual_bg_current`: the durable ticket pinned to that session, its exact evidence revision, and every catalog/slot/rights revision; refused when expired, revoked (`mp_manual_bg_ticket_revocation`), withdrawn, lineage unverified (a second person must have recorded it), historical or already catalogued for another tenant, or with a historical/catalogued declared parent.
- **Intent before write.** `recordIntent` records the exact digest, size and storage key once (`mp_manual_bg_begin`) before any private write, so an unconfirmed write is always visible to reconciliation.
- **Private storage.** `storageForTenant` returns the tenant-bound adapter only after `assertPrivateBucket` reads the bucket record and finds it exactly private; writes stay create-only with byte-for-byte readback.
- **Registration.** `registerPending` calls `mp_manual_bg_admit`, which re-locks and re-checks everything and commits the object, the unreviewed background and the append-only audit together, once per ticket; a replay returns the same receipt.
- **Reconciliation.** `createManualIntakeReconciler` lists intents without an admission, reads each object back privately and classifies it (`verified-unserved`, `mismatch`, `unconfirmed`). It never deletes, reissues or admits; a live ticket completes by retrying the same upload.

Database identity: the worker connects as its own login holding only `mp_manual_intake_worker` (NOLOGIN, no table privileges, owns nothing). It can run six SECURITY DEFINER functions and nothing else; it cannot approve, read evidence or write the catalog directly. No browser, API service role or sandbox role can run any of them.

## Still required before a staging rehearsal

- Promote `96_manual_background_candidate.sql` to a reviewed staging migration (it is a disposable test file today) and create the worker login with Ken's approval; Lovable owns the apply.
- Choose the worker host and Postgres driver (the ports take a parameterised `query(text, values, {signal})`; the tests bind values through psql), and confirm the staging project uses asymmetric JWT signing keys.
- Confirm the operator path that records evidence rows (rights, facility, lineage verification by a second person), and the staging bucket is private.
- Then the staging checks listed above: exact bytes/hash against real private storage, same-ticket retry, invalid input with no writes, stale permission, largest accepted input and real time/memory limits, pending record and audit. Approval, binding and delivery stay separate.

## Test

`bash scripts/test-marketpass-media-contracts.sh` runs the Node handler as a real Fetch Request through its private storage adapter using an in-memory HTTP/storage transport and mock authoritative registration, plus the runtime adapters with real ES256/RS256 verification. `bash scripts/test-marketpass-artwork-exchange.sh <16|17>` then runs `test-manual-artwork-intake-integration.mjs`: real PostgreSQL as the worker login, the real handler, verifier, ports, reconciler and storage adapter over loopback HTTP, with only the Storage REST API emulated. Focused web tests exercise the form’s file/receipt transport contract. Neither demonstrates staging identity, actual storage ACL, durable database behavior, or publish readiness.

## Staging edge function (AutoLabels staging only)

Lovable Cloud allows no outside database connection and hands out no service key, so the worker cannot run on a separate host there. For the staging rehearsal it runs as its own single-purpose edge function, `marketpass-manual-intake`, never the shared Edge bundle:

- Files, copied flat and byte-identical into `supabase/functions/marketpass-manual-intake/`: `manual-artwork-intake.mjs`, `private-storage.mjs`, `private-storage-adapter.mjs`, `manual-intake-runtime.mjs`, `staging-intake-app.mjs`, `staging-intake-connect.mjs`, `staging-intake-globals.mjs`, and `staging-intake-edge.ts` as `index.ts`. `verify_jwt = false` for this function: the worker verifies the aal2 token itself against the project's published ES256 keys.
- It refuses to start unless `SUPABASE_URL` is the AutoLabels staging project (`uakiwvigsmrlyfpsalai`, pinned in code) and `MP_MANUAL_INTAKE_ENABLED=staging`.
- Database: host, port and database from the platform's `SUPABASE_DB_URL`; user always `mp_manual_intake_login`; password from the staging secret `MP_MANUAL_INTAKE_DB_PASSWORD` (Ken generated it on his machine; only its SCRAM verifier went into the SQL editor).
- Storage: the platform service key, used only for the private bucket (re-verified private before each write; create-only with byte-for-byte readback). It never reaches the database.
- Routes: `GET health` (readiness booleans), `POST issue` (`{evidenceId, evidenceRevision}`; the caller's verified user and session), `POST upload/:ticket` (the reviewed handler, unchanged). No reconcile route; reconciliation stays a read in the SQL editor.
- Edge limits (CPU time per request, memory) replace the separate worker's bounds; the largest accepted file (2 MiB) decodes well inside them locally, to be confirmed on staging.
- Rehearsal: `scripts/marketpass-media/rehearse-staging-intake.mjs`, run by Ken on his PC with one synthetic test pattern (SHA-256 b9cb058cfe87ebd5bc95b57e0348942fd7225bcb465fa6f9e303f148d35f1091). It stops at one pending, unapproved candidate.

Test: `test-staging-intake-edge-integration.mjs` (run by `scripts/test-marketpass-artwork-exchange.sh` under Node and, when installed, Deno) drives the app through the real `postgres` driver as `mp_manual_intake_login`, with only the JWKS and Storage endpoints emulated.

### Combined candidate: database project identity
The hosted entry must pass the explicit staging database identity check before constructing the worker driver. Only the exact staging direct hostname or a standard Supabase pooler with the exact staging project suffix, the postgres database and a TLS-required connection configuration are accepted. A custom/internal Lovable database hostname is deliberately held until independently verified; never fall back to an arbitrary host. The lower-level scratch factory remains usable by disposable integration tests. Verify the actual hosted database identity, TLS and role separately before deployment.
