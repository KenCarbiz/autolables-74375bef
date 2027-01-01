# AutoSpy dealership onboarding

The same steps for every rooftop, in order. Each step has a check that must pass before the next one. Nothing here makes a paid request until step 11.

| # | Step | Who | Check |
| --- | --- | --- | --- |
| 1 | **Dealership identity.** Tenant exists; the rooftop is a `dealer_stores` row with its address. | Platform admin | Rooftop id and tenant id recorded |
| 2 | **OEM.** The franchise for this rooftop (AutoSpy compares one OEM per watchlist). | Platform admin | `autospy_entitlements` row for the OEM |
| 3 | **Physical rooftop mapping.** The rooftop's own MarketCheck `mc_rooftop_id`, if it has one. | Platform admin | Directory row, or "not in index" noted (Harte Hartford is not) |
| 4 | **Inventory feed.** SFTP feed bound and trusted; own prices come from the feed, not a paid request. | Dealer + admin | `inventory_store_state.last_trusted_at` within 36 h; no failure after it |
| 5 | **Competitors.** Five by default, same OEM, verified `mc_rooftop_id`, no sister stores. Up to ten only with the expansion entitlement, licensing and a financial approval. | Dealer manager in AutoSpy competitors | Watchlist active, 5 active members |
| 6 | **VIN evidence inventory.** Run `supabase/manual/autospy_vin_evidence_extract.sql` for the rooftop, then `scripts/autospy-vin-evidence-dryrun.ts`. It shows reusable decodes, tiers and what a decode would cost. | Platform admin | Report saved to the onboarding record; nothing bought |
| 7 | **Financial limits.** Rooftop ceiling inside the owner's combined limits ($75 recurring, $75 startup, 3,000 shared calls); no automatic increases. | Owner (ChatGPT ledger) | Ceiling rows present; Super Admin shows remaining allowance |
| 8 | **Reporting preferences.** Recipients (staff with tenant membership and an allowed role), time zone, delivery channel. | Dealer manager | Recipients listed; delivery still off |
| 9 | **Users and roles.** Manager, pricing analyst and sales staff roles on the tenant. | Dealer + admin | Each user signs in and sees only this rooftop |
| 10 | **Sandbox verification.** `scripts/autospy-sandbox-certify.ts` with the rooftop's competitor ids and a `mc_test_` key. | Platform admin | Certificate `passed: true` |
| 11 | **Operational acceptance.** One supervised `/cycle` run for the rooftop. | Platform admin + owner | First-day checklist in `hartford-release-candidate.md` section 10 |
| 12 | **Activation approval.** Add the rooftop to `AUTOSPY_CYCLE_ROOFTOPS`, then enable delivery. | Owner | Written approval recorded in the tracking issue |

## Reuse rules

- Stored decodes and factory evidence for a VIN are reused. A price change, a dealer transfer or a provider change never triggers another decode.
- Evidence is kept for AutoSpy only until the licensing terms allow other products or tenants to reuse it.
- A VIN is compared at the highest tier its evidence supports. It is never labeled an exact build without trusted installed codes and MSRP.

## Stopping a rooftop

The Super Admin tenant stop takes effect before the next request. To remove a rooftop from collection, take it out of `AUTOSPY_CYCLE_ROOFTOPS`.
