# Approved AutoSpy financial transport contract (candidate)

PR #280 builds on #279. No hosted install, deployment or paid calls.

All inventory transport paths (V1, V2, and Claude's cycle endpoint) must use the same contract:

- Capture a stable UTC collection day at invocation. Do not dispatch after crossing it.
- Normalize the actual outgoing query with `canonicalInventoryParams(params)`; use that query for the URL and ledger.
- Call `ledgerReserve(rpc, { day, params: canonical, tenantId, rooftopId, path, runId, estimateMicrousd })`. Do not make up a request id. A SHA-256 of the full canonical page identity, scoped to sponsor/day, prevents truncation collisions and invocation-dependent duplicates. Existing shared collection claims and licensing still govern cross-sponsor overlap.
- Require an explicit fresh ticket, admitted provider gate with real event and account reservation, then ledger dispatch before network. Use the certified page estimate, not zero if one is known. Refuse redirects. Unknown outcomes remain accounted.
- The client calls only `autospy_rollout_reserve_approved`; no legacy fallback. The proposal revokes the old reservation RPC from service_role. Other paid endpoints (including enrichment) remain production-refused until their own canonical identity and admission are certified.

Cutover is owner-approved and quiescent: verify no in-flight jobs, reconcile legacy ledger and provider records, install proposal, read back effective ACL and function identity, deploy all compatible paths while release is held, run authorized scratch/sandbox acceptance. Never activate two architectures simultaneously. Same-day legacy records conservatively block dispatch. Do not delete spending history to unblock. Resume only after the approved release gate and explicit owner approval. Rollback must hold collection first; do not restore a bypass.

The aggregate ceiling is account-wide for the single Hartford pilot; per-rooftop expansion requires an explicit allocation policy. Fixed subscriptions and infrastructure are not part of the data-fee cap.
