# AutoSpy rollout: Chevrolet demo and Harte INFINITI operation

## Owner direction — 13 December 2026

Chevrolet is the first prospect to receive a demo. The first dealership that will operate AutoSpy is Ken's existing Harte INFINITI dealership in AutoLabels. Reuse its verified tenant, physical store, users and Files.com/SFTP inventory connection. Ken reports a four-hour import cadence; current hosted history must establish the actual delivery and application times.

This supersedes the earlier assumption that the first Chevrolet demonstration must also be the first operating pilot. Chevrolet remains the first presentation/OEM prototype. It does not consume the sole admitted operational watchlist merely because it has a private demo.

## Product completion paths

| Path | Required user journey |
| --- | --- |
| Prospect demo | Platform operator finds a real dealership, confirms its physical identity/OEM, selects qualified competitors, saves a durable campaign, builds a clearly labeled private website and email draft, reviews the output, and separately authorizes delivery. |
| Prospect conversion | Prospect clicks **Set up AutoSpy for this dealership**, records a setup request, verifies their account and dealership authority, and enters the authenticated existing- or new-dealership setup flow. Preserve authorized competitor selections and source context. |
| Existing Harte pilot | Resolve the existing Harte account/store, verify its feed and exact inventory/listing links, admit the INFINITI operating profile and evidence, select INFINITI competitors, then observe a real baseline and a later complete permitted collection. Current reports and the manager inbox follow their separate publication/delivery acceptance. |

Existing AutoLabels membership is not an AutoSpy operating entitlement. Pilot admission must be explicit and bounded; the existing `operator_pilot` source can be used through its admitted operator process rather than manufacturing a paid invoice. Current operational comparisons cover eligible **new INFINITI** inventory; the feed itself can continue to contain used and other stock. Unsupported inventory stays visible as excluded/unqualified where appropriate.

## What this development increment adds

- A prospect setup page under the currently authorized private demo link. The page appears only when the server explicitly advertises onboarding intake availability.
- A strict contact/consent/command request contract. Dealer, OEM and competitor references are copied from the stored snapshot inside the same transaction that checks current link expiry/revocation.
- Idempotent pending requests, a twenty-request limit per link, private global/per-demo administrator queues, and explicit handling of uncertain writes.
- A transient outreach email draft tied to the issued URL and snapshot, with sample disclosure, selected scope and actual link expiry. Copying a draft does not send a message.
- An informational existing-dealer readiness evaluator that preserves physical-store boundaries and the meanings of feed, price, source, factory, license and hosted evidence.

Intake records remain `verification_pending`. This increment does not implement verified claimant attachment, create a tenant or user membership, grant access, connect an actual Harte record, or activate monitoring. The candidate does not replace real directory search or add durable campaign CRUD: the existing Studio's search/generation still uses its labeled fixture source. These are explicit remaining implementation tasks, not completed integrations.

## Intake installation contract

`supabase/proposed/autospy_studio_onboarding.sql` depends on the existing Studio migration and administrator-role helper. It remains outside automatic migration deployment. It creates a private request table, two narrowly granted server-only RPCs and an owner-only purge function. Browser roles have no direct request-table or RPC access. The existing server validates platform administrators before listing; SQL checks the actor again.

The independent `AUTOSPY_STUDIO_ONBOARDING_ENABLED` switch defaults off and also depends on the existing Studio switch. Install and verify the proposed SQL, actual function entrypoint and runtime-role behavior before activation. The private link is a snapshot viewing/request capability, never dealership ownership or billing authorization.

Contact records have a thirty-day retention boundary. The owner-only purge removes at most 1,000 expired records per call. A real retention schedule and its execution identity are a hosted acceptance prerequisite; no schedule is created here. Public receipts contain only a request UUID, pending state and replay result. Raw demo tokens are not stored in requests, campaign metadata or logs.

The public intake accepts at most 8 KiB. Unknown fields, including tenant, store, competitor, plan, redirect and activation inputs, are refused. A timed-out write is uncertain; only an explicit retry reuses the exact frozen command and contact payload. A revoked or expired link cannot obtain a new request or replay an old receipt.

## Parallel engineering ownership

The parent candidate owns the demo CTA/intake, private queue, draft email and readiness preparation contract. Claude's primary complementary assignment is the OEM-aware INFINITI live/report/inbox/nightly path, actual application-role permissions, reviewed installation package, and authenticated existing-feed integration. The exact copy/paste assignment is [claude-harte-infiniti-production-handoff.md](claude-harte-infiniti-production-handoff.md).

Coordinate the remaining administrator directory, durable campaign and verified setup-claim contracts before either lane edits shared Studio files. Use the existing authenticated `admin_create_tenant` and `invite_tenant_member` paths after verifying current semantics. Harte must take the existing-account branch, with no duplicate feed or account.

## Release evidence still required

The actual Harte UUIDs, approved file path/DealerId, feed control state, recent applied snapshots, retained artifacts, price/time semantics, INFINITI decoder examples, current contract/rate/budget, manager grants, hosted schema/function versions and observed overnight runs remain unverified in this candidate.

The existing live stack contains Chevrolet-only constraints; neither a renamed page nor a different capability array establishes INFINITI operation. Generalize the server-authoritative OEM configuration and test cross-OEM denial as well as the INFINITI positive path. Reuse the source pipeline without paid calls during intake, price overwrite, legacy adoption, retirement or sharing changes.

Development tests use synthetic examples. Real demo selection, verified account conversion, hosted migration/permissions, live data accuracy, actual scheduling and publication remain release gates. Existing production and artwork holds remain until their applicable evidence is accepted.
