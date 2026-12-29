# AutoSpy competitor entitlement architecture — approved direction

**Owner decision:** launch with five competitors per rooftop; support ten as the first expansion tier. Build the subscription allowance as configurable entitlement data, not a permanent product constant. Standard, Professional and custom tiers are commercial concepts, not newly activated billing plans or approved prices.

## Independent controls
- Commercial allowance: server-authoritative count per tenant, rooftop and applicable franchise/OEM scope; tier default plus explicitly authorized, audited rooftop override or purchased add-on. No client override. Existing billing entitlement remains required; capacity never grants access or payment status.
- Certified operating maximum: keep ten until larger coverage, pagination, spend, report and isolation tests pass; a configured allowance above a certified maximum remains unavailable. Provider batch size is a separate independently certified ceiling (currently at most ten). Do not confuse batch size with total allowed competitors.
- Rate, licensing, budget, release controls and daily claim idempotency remain independent fail-closed gates. Do not increase the ten-cent inventory-page rate ceiling. Never debit or call a provider merely because a higher tier is configured.
- Future pricing and tiers: operator-managed defaults, add-on amounts and custom agreements; no invented prices, billing events or checkout activation. Super Admin changes must be authenticated, tenant-scoped, version-checked and append-only audited. Reduce an allowance without deleting selected competitors silently: require an explicit retained set before collection resumes if over allowance. Read, write, claim and report gates must agree.

## Delivery order
1. Prove the merged collector and current evidence reader together on disposable PostgreSQL with one subject VIN and five competitors; also exercise ten (including a two-batch scenario), no duplicate spend, sponsor allocation, rate boundary, budget denial and cross-tenant read rejection.
2. Implement and certify tier/override data and effective allowance resolver, atomic watchlist selection enforcement, entitlement-aware claims and pricing/report coverage. Audit existing fixed ceilings in planBatch, scopedCollectionV2, claim SQL, vehiclePricingV2, watchlist and client APIs. Preserve all existing limits until replacement gates are proven. Include five, ten, eleven denied at ten, concurrent adds, downgrade, revoked/expired entitlement, same-group rooftop isolation, and invalid override tests.
3. Wire licensed current evidence to AutoLabels inventory and AutoFilm desktop/iOS; then reports, expense reconciliation and Super Admin controls. For larger custom tiers, separately certify multi-batch collection and cost before raising the operating maximum.

No live collection, billing, digests, provider requests, production migration or activation is authorized by this document.
