# AutoSpy runtime install, stop and recovery package

Status (13 December 2026): implemented and tested in scratch PostgreSQL 16
only. Nothing here has been applied to any hosted database. Every step below
that touches a hosted project needs explicit production scope clearance under
the PR #143 release record, one operation at a time.

## What it installs

`supabase/proposed/autospy_runtime_permission_boundary.sql` gives the proposed
AutoSpy entry points the narrowest working permissions:

- `autospy_runtime` (NOLOGIN, NOINHERIT, no members) owns the ten
  SECURITY DEFINER read entry points: live inventory bridge, dashboard lease,
  morning report list / list lease / read / lease, inbox list / lease / seen,
  existing-dealer readiness read. Only `service_role` may EXECUTE them; the edge
  function passes the user id it authenticated from the bearer. The role holds
  SELECT on the tables those functions read and INSERT on
  `autospy_morning_seen_commands_v2_candidate`, nothing else.
- `autospy_grant_admin` (NOLOGIN, NOINHERIT, no members) owns grant provision
  and revoke. Only `authenticated` may EXECUTE them; they read the acting
  administrator from `auth.uid()`, so a service-role caller cannot act as an
  administrator. UPDATE on tenant_members, release_controls, dealer_stores and
  entitlements exists only because the functions take row locks; the functions
  never update those tables.
- No new privilege for `anon` or `authenticated` on any table, no table
  privilege for `service_role` on candidate, authority or capacity tables, no
  DELETE or TRUNCATE anywhere.

## Dependency order

Run each file once, in this order. Every file is idempotent.

1. Applied migrations through `20261213031500_autospy_competitor_radius.sql`
   (already on AL production per the Dec 12 ledger; never rerun).
2. `20261213160000_autospy_watchlist_competitor_selection.sql`: APPLIED on AL
   production 13 December 2026 (Lovable drizzle 0068, sha256 97b59712..., the
   #172 version without the `sandbox_exec` block). Never rerun. The owner-run
   `supabase/manual/20261213160000_autospy_watchlist_selection_sandbox_revoke.sql`
   was not needed: the hosted readback already showed `sandbox_exec` without
   EXECUTE. Keep it for any project where the readback says otherwise.
3. Proposals: `autospy_accountability_authority.sql`,
   `autospy_oem_runtime_certification.sql`, `autospy_live_inventory_bridge.sql`,
   `autospy_live_dashboard_lease.sql`, `autospy_v2_baseline_advance.sql`,
   `autospy_own_price_receipt_admission.sql`,
   `autospy_management_grant_lifecycle.sql`, `autospy_management_auth_uid.sql`
   (hosted, only supabase_admin can grant USAGE on schema auth, so the grant
   role reads the caller through this installer-owned wrapper),
   `autospy_v2_nightly_control.sql` (Lovable refuses it: vault reads; owner-run),
   `autospy_morning_reports_v2.sql`, `autospy_morning_inbox_v2.sql`,
   `autospy_existing_dealer_readiness_read.sql`.
   The scratch chain also loads `supabase/tests/autospy_accountability/*` and
   `supabase/tests/autospy/existing_dealer_feed_stub.sql`; those are test
   stand-ins and are never installed on a hosted project (the real feed tables
   come from drizzle 0004 and 0006).
4. Owner-run `supabase/manual/autospy_sandbox_exec_revoke.sql` in the Lovable
   Cloud SQL editor. On AL production `sandbox_exec` logs in, bypasses RLS and
   receives SELECT and INSERT on every new public table by default privilege;
   on 14 December it already held both on `autospy_competitor_tiers` and
   `autospy_rooftop_competitor_capacity`. Lovable's migration tool refuses SQL
   that names the role, so the proposals no longer carry their own revokes and
   no longer open their own transactions (the tool wraps each migration). The
   readback must print `0 | 0`.
5. `autospy_runtime_preflight.sql` (read only). Proceed only when the
   top-level `"ok"` is `true`; it refuses while `sandbox_exec` can read or
   write any AutoSpy relation.
6. `autospy_runtime_permission_boundary.sql`. It checks its own preconditions
   and postconditions and raises on any deviation.
7. `supabase/tests/autospy/runtime_permission_boundary.sql` is the readback.

Reinstalling any proposal after step 5 with CREATE OR REPLACE resets that
function to SECURITY INVOKER. Rerun steps 4 and 6 after any proposal reinstall, then
step 7.

## Effective privilege readback (hosted, read only)

`supabase/manual/autospy_function_privilege_readback.sql` lists every
`public.autospy*` function with effective EXECUTE for PUBLIC, anon,
authenticated, service_role and sandbox_exec, inheritance included. Run it
before enabling any endpoint and after every install step. Any true value
outside a trigger function is a stop.

Result on AL production, 13 December 2026 ~21:05Z (after drizzle 0068): 24
SECURITY DEFINER functions, all owned by postgres, EXECUTE for service_role
only (PUBLIC, anon, authenticated and sandbox_exec false). Three trigger
functions (`autospy_audit_append_only`, `autospy_reports_immutable`,
`autospy_territory_zips_frozen`) keep the default PUBLIC EXECUTE, which cannot
call them outside their triggers. None of the proposals or the runtime roles
are installed there yet.

## Preflight checks

`autospy_runtime_preflight.sql` changes nothing and prints one JSON report:
PostgreSQL version, installer can create roles, every required function and
table exists, both runtime roles are absent, no boundary policies exist, every
`*_candidate` entry point is still owner-only, `sandbox_exec` cannot write any
autospy table, plus two informational values: the global release switch and the
live OEM certification rows. It never invents a missing value; a missing object
is listed by name.

## Operating pilot target (owner choice, 13 December 2026)

Harte INFINITI, 150 Weston St, Hartford CT (owner picked it over George Harte
INFINITI, Wallingford). Read-only production observations on 13 December:

- Tenant `3f0f97f5-4151-4e32-88ef-e2d6fc5a3142` (Harte Auto Group), store
  `45cdc1e0-7e88-4b44-9d07-27369d74ab21`, feed binding `480d6eba` for
  `prod/inventory/vauto/inbound/MP15398_inventory.csv`, identity review
  verdict "match" on name, street, city, state and ZIP.
- A new file every ~4 hours on the hour (12 applied snapshots in 44 hours),
  applied about 10 minutes later. Listing sync is on.
- 113 vehicles present (44 new), 49 in retirement review (24 new). AutoSpy
  reads new vehicles only; retirement-review rows are never ready.
- No AutoSpy entitlement, global release control off.

Every readiness call for the pilot names that tenant, store and `INFINITI`
exactly; a dealer name never selects the store.

## Disabled deployment configuration

Installing the boundary does not turn anything on. These stay unset or off
until each has its own clearance:

- Global `autospy_release_controls` row off.
- `AUTOSPY_EXISTING_DEALER_READINESS_ENABLED` unset (the readiness endpoint
  answers 404), `AUTOSPY_READINESS_CANDIDATE_COMMIT` and
  `AUTOSPY_READINESS_MAX_SOURCE_AGE_SECONDS` unset.
- `AUTOSPY_OEM_INFINITI_RUNTIME_ENABLED`, `AUTOSPY_LIVE_INFINITI_READ_ENABLED`,
  `AUTOSPY_V2_INFINITI_CONTRACT_REF`, `AUTOSPY_LIVE_INFINITI_DECODER_REVISION`
  unset; no INFINITI certification row (real VIN samples and build sheets are
  still required).
- `AUTOSPY_V2_PILOT_OEM` unchanged; no schedule, no paid provider call, no
  email, SMS or push.

## Stop

In order of reach, each reversible:

1. Set the global release control off: every entry point returns NULL, which
   the adapters map to 404.
2. Unset the edge feature flags above.
3. Revoke EXECUTE on the entry points from `service_role` and `authenticated`
   (the first statement block of the rollback file).

## Rollback

`autospy_runtime_permission_boundary.rollback.sql` revokes entry EXECUTE,
returns every function to the installer as SECURITY INVOKER, drops the
`autospy_boundary_*` policies, asserts both roles own nothing, drops them and
checks the postcondition. It is safe to run twice. After rollback the preflight
passes again, which the test script checks.

## Retention

No retention job is scheduled. Rows that grow: seen commands (one per inbox
acknowledgement), dashboard and report leases (expire by time, not deleted),
grant and membership-generation history and the audit log (append-only on
purpose). A retention proposal needs its own review; it must keep grant history
and audit rows.

## Tests

`scripts/test-autospy-runtime-boundary.sh` (CI job
`runtime-permission-boundary`, PostgreSQL 16 and 17): base SQL suite, proposals,
preflight, boundary installed twice, shape readback, morning, inbox, INFINITI
and readiness fixtures executing as the runtime roles, rollback twice, roles
gone, preflight passes again. Proven able to fail: removing the
`autospy_v2_license` SELECT grant fails the run, and the preflight fails while
the boundary is installed.

`combined_live_chevrolet_fixture.ts` and `pending_baseline_fixture.ts` now
also run under the installed boundary (issue #173). With the lifecycle
installed, the Chevrolet fixture provisions, revokes, regrants (five-second
expiry) and lets expire its employee grant through the owner's authenticated
commands, and proves a foreign-store grant and a direct grant-row write are
refused; the base chain keeps the direct grant path.
