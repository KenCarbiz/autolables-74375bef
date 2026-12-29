# Claude handoff — AutoSpy operating pilot and demo conversion

You are joining Ken Criscione's AutoSpy build as a parallel implementation engineer. Read this prompt, inspect the current repository, and complete reviewable development increments. Preserve existing work and report verified results. Do not stop at another architecture proposal.

## Business goal and corrected rollout

**Chevrolet is the first prospect demo. Harte INFINITI is the first dealership that will actually operate AutoSpy.** Harte already has an AutoLabels account and inventory connection. Ken reports that inventory arrives through the existing SFTP/Files.com pipeline every four hours. Reuse that account, exact physical store and feed; verify the actual hosted cadence when access is available.

The intended operator workflow is: find/select a prospect dealership, confirm its identity, choose competitors, assemble its private demo website and email draft, review it, and send through a separately authorized delivery action. The prospect can click “Set up AutoSpy for this dealership,” submit a setup request, verify identity/authority, and continue into dealership onboarding. Existing AutoLabels dealerships keep their current account, stores, users and inventory source. A new dealership uses the existing authenticated administrator creation/invitation workflow.

Harte's parallel operating workflow is: select its existing store, verify inventory provenance and OEM eligibility, configure INFINITI competitors and operating policies, then process a real baseline and subsequent nightly observations into current comparisons, reports and the manager inbox.

## Repository, coordination and starting point

- Repository: `KenCarbiz/autolables-74375bef`.
- Consolidated release record: PR #143, `https://github.com/KenCarbiz/autolables-74375bef/pull/143`.
- Previously verified integrated development head: `cdc281592cd2307aa87eaba6b8ea9864fa135afe`.
- Current parallel candidate: `autospy/demo-harte-onboarding-candidate`.

First refresh remote refs and inspect PR #143, its actual head, current candidate PRs, changed files, CI and repository `AGENTS.md`. The SHA above is a historical starting point, not permission to overwrite newer work. Begin your branch from the updated consolidated development head after the parent engineer's candidate review/integration. If that integration is pending, coordinate the branch base explicitly and isolate your worktree.

The parent lane owns Studio presentation, demo setup-request intake, private request queue and outreach drafts. **Avoid concurrent changes to those files.** Propose backend contracts for that lane and integrate them after review. Do not force-push, discard another engineer's changes, or merge directly to production.

## Current work to preserve

The latest candidate adds a demo CTA/request form, idempotent setup-request intake, private administrator request queue and copyable email draft. Requests remain `verification_pending`; they do not create tenants, verify dealership ownership, activate subscriptions, provision feeds or send email. Inspect the final committed implementation before relying on it:

- `src/pages/autospyStudio/ProspectOnboarding.tsx`, `ProspectSite.tsx`, `StudioSetupRequests.tsx`, `StudioRoutes.tsx`, `steps/ReviewStep.tsx`, `studioSource.tsx`.
- `src/lib/autospyStudio/outreachDraft.ts`, `onboardingQueue.ts`.
- `supabase/functions/autospy-studio/onboardingHandler.ts`, `onboardingPolicy.ts`, `onboardingQueue.ts`, `index.ts`.
- `supabase/proposed/autospy_studio_onboarding.sql`.

The new pure preparation contract is `src/lib/autospy/existingDealerReadiness.ts`, with tests beside it and integration guidance in `docs/autospy/existing-dealer-readiness.md`. It separates authority, feed/link readiness, price evidence, OEM evidence, license, entitlement, watchlist and hosted acceptance. It is not an authenticated endpoint or an activation decision. Runtime-validate its inputs and derive them from current server records; never accept its proof object from a browser.

## Your primary implementation lane

### 1. Provide the actual INFINITI runtime path

The generic comparison/collection engines already contain INFINITI examples, but the latest authenticated V2 pricing, lease, report, inbox and nightly path explicitly requires Chevrolet. Build reviewed OEM-aware configuration that admits INFINITI only under its own current entitlement, license, decoder certification and physical-store authority.

Inspect these authoritative sources and their generated/deployed copies:

- `src/lib/autospy/liveChevroletDashboardCandidate.ts`, `liveChevroletDashboardRequest.ts`, `liveInventoryEvidenceBridge.ts`, `liveChevroletRelease.ts`.
- `src/lib/autospy/morningReportsV2.ts`, `morningReportsV2Release.ts`, `morningReportPublicationV2.ts`, `morningNotificationsV2.ts`, `morningNotificationsV2Contract.ts` and associated release helpers.
- `src/pages/autospy/AutospyRoutes.tsx`, `AutospySetup.tsx`, current pricing/report/inbox pages.
- `supabase/functions/autospy-live-chevrolet/`, `autospy-morning-reports/`, `autospy-morning-notifications/`, `autospy-jobs/collectV2Job.ts` and `autospy/` staff capabilities.
- `supabase/proposed/autospy_live_inventory_bridge.sql`, `autospy_live_dashboard_lease.sql`, `autospy_morning_reports_v2.sql`, `autospy_morning_inbox_v2.sql`, `autospy_v2_nightly_control.sql`.

Do not perform a blind Chevrolet-to-INFINITI replacement or silently reuse Chevrolet certification. Preserve the Chevrolet demo path. Make each OEM's runtime capability, actual certification and scope explicit; unsupported OEMs remain unavailable. Review every SQL constraint, request/response validator, route, source fingerprint, worker and generated edge copy. Keep full inventory and insufficient-evidence states honest. Do not introduce automatic repricing.

### 2. Connect Harte's existing inventory to authenticated readiness

Read `AGENTS.md` and the Files.com pipeline before changing anything:

- `supabase/functions/files-inventory-notify/`, `files-inventory-worker/`, `files-inventory-admin/`.
- `supabase/functions/_shared/filescom/pipeline.ts`, `partition.ts`, `policy.ts`.
- `src/lib/inventoryNetwork/api.ts`, `src/pages/admin/children/inventoryNetwork/`.
- `supabase/proposed/autospy_own_price_receipt_admission.sql`.

Resolve Harte's real tenant and physical store from approved records. Multiple Harte rooftops exist; a dealer name alone cannot establish the right store. Reuse exact approved file-path binding, vAuto DealerId mapping, group/store ownership, snapshot and listing links. Verify whether listing sync is already enabled and whether `store_inventory` records link correctly to `vehicle_listings`. Preserve existing independent price-promotion, legacy-adoption, retirement, sharing and enrichment choices.

Build the authenticated read adapter for `assessExistingDealerReadiness`. Preserve original source-modified, stage/apply and independently verified price-observation times. Report the expected four-hour cadence as operator-reported until actual history proves the schedule. Failed, held, partial, changed, stale or sibling-store data must not become ready.

A positive CSV `Price`, `feed_price_status=known`, mutable listing price, file mtime or import time is not sufficient cash-price evidence. Establish the actual retained source artifact and certified interpretation of price, VIN, conditional offers and original observation time. Confirm with authorized real source/dealership examples. A hash alone does not authenticate an artifact. Never manufacture certification flags or timestamps to pass admission.

Certify INFINITI factory evidence against licensed archived responses and independent build/window-sticker examples. Include distinct VINs expected to match and meaningful equipment differences expected to fail. Preserve installed-versus-available option semantics, source identity, original age and bounded retention. Generic/partial decoding remains insufficient. Missing real samples must be listed as a concrete blocker, not replaced by fixture “proof.”

### 3. Finish production runtime permissions and installation

The older V2 live/read/report/inbox/nightly proposals deliberately revoke application execution. Their edge handlers use `adminClient()` backed by the service-role credential. Many functions are `SECURITY INVOKER`, with underlying tables/helpers also restricted. A lone `GRANT EXECUTE` cannot resolve that graph. Inspect the latest proposals individually: the new setup-intake proposal has its own explicit narrow grant design and must not be treated as deployed.

Implement a minimal reviewed server-runtime boundary, using narrowly scoped wrappers or an explicitly restricted role as justified by the actual schema. Enumerate helper/table rights and RLS behavior; fix search paths; prevent direct browser evidence access. Preserve exact tenant/store/OEM checks, current membership generation, grant revision, licensed source lifetime, response leases and final response-time checks.

Separate human administrator operations from worker/read privileges. Policy, delivery, grant and owner commands must retain genuine authenticated `auth.uid()` identity. A service-role call with an owner-supplied user UUID is not authenticated human authority. Test actual intended runtime principals and gateway paths, not only owner-run SQL.

Produce dependency-ordered versioned migration and deployment manifests, preflight, disabled installation, scoped configuration, retention procedures and rollback/stop instructions. Reconcile the hosted baseline before designing an upgrade. Older Files.com documentation references `drizzle/migrations`, absent from this checkout; neither those stale paths nor disposable test foundation SQL are a production installation plan.

## Follow-on backend contracts for demo conversion

Coordinate these with the parent Studio lane after your primary package:

1. **Real prospect directory:** authenticated administrator search/selection with confirmed physical dealership/provider identity, domain/address/OEM and qualified competitor choices. Clearly distinguish directory/cache results from separately authorized paid provider lookup. No invented dealers or public browser provider calls.
2. **Durable campaign CRUD:** persist dealer identity, competitor selection, sample/live disclosure, source snapshot, revisions and status; recover drafts across sessions. Preserve private-link expiry/revocation and snapshot immutability. Email remains a reviewable draft until an explicit send action is authorized.
3. **Verified setup claim:** progress the pending request through verification and authenticated assignment. Possessing a public demo token or entering a dealer's email/domain does not establish ownership. Reuse the existing account/store when verified; create a new account only through the authorized administrator flow. Inspect `admin_create_tenant` in `src/hooks/useAdminPlatform.ts` and `supabase/migrations/20260418060000_invite_only_signup.sql`, plus `invite_tenant_member` usage in `src/pages/admin/views/people/useTeamMembers.ts`. Verify actual deployed semantics before integration. Make retries/replays idempotent and audit the actor and linkage.

Do not report complete self-service onboarding merely because a setup request or private queue exists.

## Authorization and hosted preflight

Routine isolated development, tests, fixes and reviewable PRs are authorized. Production holds persist: no hosted writes/migrations, runtime grants, deployment/publication, real schedules, paid provider calls, automatic emails/SMS/push, or new production artwork without the applicable release gate and explicit production scope clearance. Prepare a concrete package before requesting any final approval. Never weaken these controls to finish a milestone.

Production access is not established. The connected account inspected by the parent did not expose the AutoLabels project; a different project's detail lookup was forbidden. No database query was attempted. Use an existing authorized environment for read-only inspection when available; identify missing access precisely. Do not guess project IDs, reuse unrelated credentials, or ask for secrets in chat.

Preflight must verify actual project/domain/branch mapping, schema and migration history, deployed functions, extensions/cron principal, credentials and gateway, current Harte identities/roster, source artifacts, OEM certification, selected competitors, license/rate/budget and legacy collector exclusion. Preserve disabled deployment until clearance.

## Deliverables and acceptance

Deliver small reviewable PRs with exact base/head SHAs, changed-file ownership, rationale, current CI links and remaining blockers. Include:

- OEM-aware INFINITI runtime and generated-copy consistency.
- Authenticated existing-store readiness adapter and truthful UI/API contract.
- Actual-role permission tests and reviewed installation/rollback package.
- Separate demo backend contracts and subsequent verified conversion integration.
- A release evidence checklist distinguishing synthetic tests, real source certification and hosted observations.

Test cross-tenant/store/OEM isolation; revoked/regranted authority; invalid and expired licenses; missing/conditional prices; original source age and retention; partial factory evidence; duplicate VIN/listing links; baseline versus fresh collection; budget denial; stale/expired response leases; report/inbox authorization and explicit acknowledgement; token revocation/expiry; request replay and wrong-actor claims; deployment compatibility and stop behavior. Test the intended runtime roles and actual entrypoints. Keep existing regressions and fixture disclosures intact.

The operating definition of done is: Harte's verified existing inventory produces an observed baseline and a later legitimate complete nightly run; independently checked current comparisons feed a new morning publication and the authorized manager inbox. Configure current publisher/recipient grants, morning policy, then delivery control **before** a new publication. Existing held reports cannot be released by reenabling delivery. Respect the current one-plan, finite seven-day nightly pilot and durable daily claims; do not reset claims to manufacture another run.

The demo conversion definition of done is: an administrator can select a real prospect and competitors, persist/reopen a clearly labeled demo, review its private site and email, receive its setup request, verify the person/dealer, and connect the correct existing or newly authorized dealership through the genuine setup flow. Verify this end to end before marking it complete.

Finish with a factual report: implemented, tested, integrated, hosted-verified, still blocked, exact next action and evidence owner. Green fixture tests do not establish real inventory coverage, vendor accuracy, production scheduling, successful delivery or launch readiness. Never fabricate IDs, test results, CI status, approvals or completion.
