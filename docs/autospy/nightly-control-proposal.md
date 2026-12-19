# Proposed Chevrolet V2 nightly controls

This is a disabled, owner-only proposal. Applying `supabase/proposed/autospy_v2_nightly_control.sql` creates no pilot plan, cron job, secret, application grant, provider request, or enabled release flag. It does not modify the existing Files.com scheduler.

The proposal follows the manual Files.com pattern of separate installation and explicit scheduling. Its cron commands contain only calls to owner functions with a plan UUID. They never embed a Vault bearer or HTTP headers.

## Explicit pilot plan

The owner creates a plan for one exact active Chevrolet watchlist and physical store. Planning requires current global release, no disabled tenant override, active Chevrolet entitlement, the expected shared-storage license, five to ten qualified selected MarketCheck dealers, and an enabled current-month budget with at least 100,000 microdollars of headroom. That headroom is a conservative preflight using the existing maximum allowed inventory-page rate, not a spending reservation or a certified rate.

The plan records the watchlist, tenant, physical store, contract, exact eligible dealer/provider identities, an approval fingerprint, a daily UTC hour/minute, an expiry no more than seven days away, and an asserted operator actor. Owner watchlist configuration and current license terms are included in the fingerprint. Pending and active members are equivalent; baseline timestamps and member generations are excluded. Normal pending-to-active baseline advancement therefore does not break the next nightly run. Paused/removed selections, changed provider mappings, and changed owner configuration invalidate the current scope while they differ from the approved plan.

Plan configuration cannot be updated, deleted, or truncated. An owner must create a new plan when configuration changes. Enable/stop generations, cron job IDs, and the current operational acceptance reference are control state. Enable and stop append the relevant control details to an audit log protected against update, delete, and truncate.

Only one plan can be enabled at a time, matching the edge job's explicit single-watchlist pilot. A stopped or expired plan does not authorize a new watchlist by itself. Application roles, including `service_role`, have no grants on these controls or receipts in the proposal.

## UTC scheduling and runtime secrets

The plan accepts an hour and minute, producing a fixed daily expression such as `15 8 * * *`. This means **08:15 UTC**. It is not interpreted as every dealership's local time. The owner must verify `cron.timezone` is `UTC`, `GMT`, or `Etc/UTC`; enable and dispatch refuse an unverified timezone. Functions also set their SQL session timezone to UTC so timestamp serialization cannot change the approval fingerprint.

Explicit enable creates two jobs:

1. A daily dispatch at the plan's UTC time.
2. A once-per-minute reconciler that only reads temporary `pg_net` results and writes durable receipt outcomes. It does not make HTTP or provider calls.

The dispatcher reads exactly one `supabase_url` and one `service_role_key` Vault entry at execution time. It accepts only the repository's pinned project origin, `https://onnbmmdbrsgytfozfozn.supabase.co`, and sends to exactly `/functions/v1/autospy-jobs/collect-v2`. It does not accept a caller-supplied endpoint. Secret rotation does not require rewriting a cron command.

The `Authorization` header necessarily exists in the transport's temporary request queue while `pg_net` sends it. It is never copied into the proposal's plan, audit, dispatch ledger, returned status, or cron command. Actual extension ACLs, transport retention, gateway behavior, and secret compatibility require hosted acceptance before enable.

## Durable dispatch and execution checks

The dispatcher rechecks the current plan, authorization, scope, license, budget, UTC timezone, and Vault configuration before enqueueing. It creates a durable receipt with a unique `(watchlist_id, UTC day)` constraint. Enqueue success stores the `pg_net` request ID and the state `queued`; it does not claim the collection succeeded.

The exact request body is:

```json
{
  "op": "scheduled_v2_collection",
  "watchlistId": "<approved-watchlist-uuid>",
  "dispatchId": "<durable-dispatch-uuid>"
}
```

The existing service/cron authentication and edge-function release/configuration/provider gates remain necessary. The job must call these owner-only candidate RPCs after authentication and before paid work:

- `autospy_v2_begin_dispatch_candidate(p_dispatch uuid, p_watchlist uuid, p_contract text)` locks and consumes one queued receipt. It checks the exact watchlist/contract, control generation, current scope, license and budget, current UTC day, and a two-minute queue deadline. A replay returns false.
- `autospy_v2_dispatch_current_candidate(p_dispatch uuid, p_watchlist uuid, p_contract text)` checks that the started receipt remains enabled, current, within the same UTC day and five-minute execution window, and bound to the approved scope. The job checks it before each provider page. The existing per-page sponsor reservation and provider/account admission remain authoritative for spend.

The per-page check permits an enabled budget whose last headroom was already reserved for the current page; it does not demand a second reservation's worth of remaining balance. It still refuses a disabled or overdrawn budget.

Stop advances the control generation and removes both cron jobs. Old queued and started receipts remain revoked even if the same plan is later re-enabled. Stop cannot recall a network request that has already left the process. It suppresses a queued request's start and later provider pages through the execution checks. If jobs cannot be removed, the disabled plan still refuses dispatch; status and the stop result expose the cleanup situation. Manual reconciliation may be needed for a request already queued when stop removed the response-reconciler job.

There is no automatic same-day retry. A blocked, failed, rejected, or unknown attempt consumes that watchlist's day. A new plan or re-enable cannot bypass the unique receipt. The existing per-dealer daily claim remains a separate defense against duplicate paid work across watchlists.

## Response outcomes and retention

Reconciliation interprets the actual HTTP response, not pg_cron's queueing result. It checks the response's dispatch/watchlist IDs, schema, selected/claimed counts, selected dealer identities, persisted summaries, and explicit expense-evidence label. Only bounded aggregate counts and allowlisted outcome codes enter durable storage; raw bodies, provider reasons, transport error text, and headers are discarded.

| Durable outcome | Meaning |
|---|---|
| `queued` | Request ID stored; collection outcome is not yet known. |
| `started` | The job consumed the current receipt once. This is not proof of completed provider work. |
| `blocked` | Preflight refused, or the existing job explicitly reported one of the recognized not-configured/license skips. |
| `enqueue_failed` | Queue outcome could not be confirmed. No automatic retry is allowed. |
| `succeeded` | The bound response reports persisted results for all selected dealers. It is not invoice reconciliation or proof that the dashboard has complete comparable evidence. |
| `baseline_pending` | Persisted results include first-baseline onboarding. This must not be described as a completed fresh-change collection. |
| `partial` | Only part of the selected scope has a successful persisted result in this dispatch. Shared prior claims may explain missing work; no complete-coverage claim is inferred. |
| `no_claims` | No dealer work was claimed. This is not evidence that the selected scope was refreshed. |
| `rejected` | HTTP 400, 401, 403, or 409 rejected the request. HTTP 401 is never cron success. |
| `failed` | A valid bound collection response reports no successfully persisted dealer result. |
| `unknown` | HTTP 5xx/other ambiguous status, timeout, unavailable or malformed response, inconsistent contract, or expired response window. Paid work may already have happened. |

The response window is five minutes from queueing. A response missing after that deadline becomes unknown. A later bound response may resolve unknown without a new request. Once interpreted, the durable outcome survives deletion of the temporary `pg_net` response.

Operational receipts and immutable control audit records have **no automatic purge** in this narrow proposal. They contain no raw inventory response. A production retention policy and controlled archival/purge procedure remain unimplemented and require review. Unknown outcomes never release reservations or imply zero cost. Expense evidence remains `reserved_not_reconciled`, or unknown when the response cannot establish even that contract.

## Owner interface

The SQL owner may call the following functions. No function below is granted to an application role by this proposal:

| Operation | Function |
|---|---|
| Plan, without scheduling | `autospy_v2_nightly_plan_candidate(watchlist, contract, utc_hour, utc_minute, valid_until, actor, reason)` |
| Explicit enable | `autospy_v2_nightly_enable_candidate(plan, actor, reason, acceptance_ref)` |
| Explicit stop | `autospy_v2_nightly_stop_candidate(plan, actor, reason)` |
| Status and response reconciliation | `autospy_v2_nightly_status_candidate(plan, actor, reason)` |
| Reconcile without network | `autospy_v2_nightly_reconcile_candidate(plan)` |

`actor` is an owner-asserted operator UUID. The authenticated database principal is separately recorded as `database_role = current_user`. This proposal does not authenticate a human solely from the supplied actor UUID. Reasons and acceptance references must contain operator explanations/references, never credentials.

Status reports plan expiry, scope validity, cron job IDs/presence, bounded recent receipts, and any earlier plan's dispatch that already consumed the current watchlist/day. An expired enabled plan remains unable to dispatch paid work; the owner should explicitly stop its jobs.

## Synthetic certification and remaining acceptance

Run `bash scripts/test-autospy-nightly-candidate.sh` only after the existing AutoSpy and accountability foundations in a disposable PostgreSQL 16 or 17 database named exactly `autospy_test`. The runner refuses another name or existing real `pg_cron`, `pg_net`, Vault extensions/schemas. Its plainly labeled fake services only insert synthetic rows. They do not start workers, send network requests, or read real secrets. Successful checks remove those fake schemas again.

The checks cover inert apply/replay, owner-only grants, immutable records, explicit UTC controls, exact endpoint/body, secret rotation without command rewriting, one daily receipt, single-use begin, stop/re-enable generations, queue/day expiry, pending-to-active continuity, scope/budget revocation, HTTP interpretation, partial/baseline results, missing/late response handling, and durable sanitized outcomes.

Synthetic SQL checks cannot establish actual extension signatures/permissions, cron execution identity/timezone, gateway acceptance, Vault secret compatibility, environment pilot/rate flags, or operational timing. The two dispatch RPC application grants remain withheld, as do production scheduler activation and provider calls. Final release needs exact-commit PostgreSQL 16/17 results and separate hosted operational acceptance. No per-rooftop IANA scheduling, automatic paid retry, provider-invoice reconciliation, in-flight cancellation, or audit-retention purge is implemented here.
