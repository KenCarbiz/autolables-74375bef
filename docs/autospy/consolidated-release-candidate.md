# Hartford consolidated release candidate — development only

Inputs: Claude 22426c2c4f2de749ac5153b4dfc964820523f8da; approved financial candidate e12449b7942c8efede238b20e8e09e4283c64d0f; common parent 6eb4c647e8d28330903a554243a0af657182f4f8. No overlap between #280's delta and Claude's delta. This candidate integrates the approved reservation RPC, canonical sponsor/day/page IDs and account gate into the new cycle transport, refuses competing V1/V2 settings and requires explicit license/retention and entitlement/capacity gates. No live configuration or hosted writes.

Still required before release: independent review; exact-head full CI (including aggregate and cycle-store PostgreSQL 16/17); actual authenticated sandbox; verified physical rooftop identities; contractual rights and retention implementation (immutable snapshots need an authorized expiry/purge model); provider freshness and scheduler recovery; live snapshot publication/read integration; remaining live decisions/MarketProof/customer surfaces; visual acceptance. The existing license rows are unverified/empty as of the prior readback. Do not set any certification flags on the basis of this commit.

#190/#195 are separate management security proposals: refresh their certification and reconcile with #182/#183/#186 before integrating or installing. Do not merge their older dependencies blindly.

No production activation, no new paid calls, no deploy, no secret rotation. Main remains unchanged by this candidate. Financial cap is account-wide for Hartford pilot, not six independent budgets.
