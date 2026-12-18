import { AutospyError } from "@/hooks/useAutospyCapabilities";
import { AUTOSPY_SCHEMA, type MorningReport, type PricePosition, type PriceChange, type StaffCapabilities } from "@/lib/autospy/contracts";
import { DEFAULT_SETTINGS } from "@/lib/autospy/settings";

// Development-only sample data for the AutoSpy design fixture. Every dealer is
// an "Example" name, every VIN is synthetic, and no figure comes from a real
// listing. Imported only by the DEV-registered fixture route.

export const FIXTURE_CAPS: StaffCapabilities = {
  schemaVersion: AUTOSPY_SCHEMA, available: true, setupRequired: false, plan: "autospy", oems: ["INFINITI"],
  canViewComparisons: true, canViewReports: true, canManageCompetitors: true, canManageRecipients: true,
  canRequestReview: true, canManageSubscription: true, canManageTerritory: false,
};

const T = "00000000-0000-4000-8000-000000000001";
const R = T;
const D = { A: "dir-example-a", B: "dir-example-b", C: "dir-example-c", D: "dir-example-d" };
const dir = (id: string, name: string, city: string, coverage = "available") => ({ id, name, city, state: "CT", zip: null, domain: `${name.toLowerCase().replace(/\s+/g, "")}.example`, franchises: ["INFINITI"], coverage, lat: null, lng: null });
const DIRS: Record<string, ReturnType<typeof dir>> = { [D.A]: dir(D.A, "Example INFINITI A", "North district"), [D.B]: dir(D.B, "Example INFINITI B", "West district"), [D.C]: dir(D.C, "Example INFINITI C", "South district"), [D.D]: dir(D.D, "Example INFINITI D", "East district", "pending") };
const at = (day: number, h: number, m = 0) => new Date(Date.UTC(2026, 11, day, h + 5, m)).toISOString();

const member = (id: string, state: string, baseline: string | null, run: { status: string; completed_at: string } | null) => ({
  dealer_id: id, state, added_at: at(7, 9), baseline_at: baseline, changed_at: at(7, 9), autospy_directory: DIRS[id], lastRun: run ? { ...run, reason: null } : null,
});
const MEMBERS = [
  member(D.A, "active", at(8, 6), { status: "fresh", completed_at: at(9, 6, 30) }),
  member(D.B, "active", at(8, 6), { status: "fresh", completed_at: at(9, 6, 30) }),
  member(D.C, "active", at(8, 6), { status: "stale", completed_at: at(9, 6, 30) }),
];

const L = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
const LISTINGS = [
  { id: L(1), vin: "5N1FX0EXAMPLE338815", ymm: "2027 INFINITI QX60", trim: "SPORT", stockNumber: "4664N", priceCents: 6_677_500, heroImageUrl: null },
  { id: L(2), vin: "JN8AZ3EXAMPLE613525", ymm: "2027 INFINITI QX65", trim: "SPORT", stockNumber: "4835N", priceCents: 5_903_500, heroImageUrl: null },
  { id: L(3), vin: "JN8AZ3EXAMPLE606497", ymm: "2027 INFINITI QX65", trim: "AUTOGRAPH", stockNumber: "4830N", priceCents: 7_124_000, heroImageUrl: null },
  { id: L(4), vin: "JN8AZ2EXAMPLE730002", ymm: "2027 INFINITI QX80", trim: "SPORT", stockNumber: "4705N", priceCents: 10_171_000, heroImageUrl: null },
  { id: L(5), vin: "JN8AZ3EXAMPLE613203", ymm: "2027 INFINITI QX65", trim: "SPORT", stockNumber: "4828N", priceCents: 6_024_000, heroImageUrl: null },
  { id: L(6), vin: "5N1FX0EXAMPLE330527", ymm: "2027 INFINITI QX60", trim: "LUXE", stockNumber: "4649N", priceCents: 6_164_000, heroImageUrl: null },
];
const pos = (i: number, low: number | null, dealer: string | null, gap: number | null, rank: [number, number] | null, tier: PricePosition["matchTier"], state: PricePosition["state"] = "ready"): PricePosition => ({
  schemaVersion: AUTOSPY_SCHEMA, resultVersion: "fixture", subject: { tenantId: T, rooftopId: R, oem: "INFINITI", listingInstanceId: LISTINGS[i].id, vin: LISTINGS[i].vin, condition: "new" },
  state, basis: "verified_comparable_total", ownComparableCents: LISTINGS[i].priceCents, lowestCompetitorComparableCents: low, lowestCompetitorRooftopId: dealer, gapCents: gap,
  rank: rank ? { kind: "vin", position: rank[0], denominatorIncludesSubject: rank[1], tiedCount: 0 } : null,
  dealerRank: rank ? { position: rank[0] === 1 ? 1 : 2, denominatorIncludesSubjectDealer: 3, tiedCount: 0 } : null,
  matchTier: tier, selectedDealerCount: 3, freshDealerCount: 2, eligibleCompetitorVinCount: rank ? rank[1] - 1 : 0,
  evidenceQuality: state === "stale" ? "stale" : rank ? "current_verified" : "none", excludedFromRankCount: 0,
  broaderComparisons: i === 0 ? [{ evidenceId: "obs-a-luxe", rooftopId: D.B, cents: 6_150_000, difference: "different trim" }] : [],
  sourceWindow: { from: at(8, 6), to: at(9, 6) }, calculatedAt: at(9, 6, 40), evidenceRefs: ["obs-a-new"], reasons: [],
});
const POSITIONS = [
  pos(0, 6_590_000, D.A, 87_500, [4, 8], "same_required_specs"),
  pos(1, 5_980_000, D.B, -76_500, [1, 6], "same_required_specs"),
  pos(2, 7_050_000, D.C, 74_000, [3, 5], "same_required_specs"),
  pos(3, 10_240_000, D.A, -69_000, [1, 4], "same_required_specs"),
  pos(4, null, null, null, null, "insufficient", "ambiguous_price"),
  pos(5, null, null, null, null, "insufficient", "stale"),
];

const ev = (id: string, dealer: string, vin: string, oldC: number, newC: number, impacts: string[], obs: string): PriceChange => ({
  id, oldObservationId: `${obs}-old`, newObservationId: obs, competitorRooftopId: dealer, competitorListingId: `${dealer}-${vin}`, vin, metric: "verified_comparable_total", currency: "USD",
  oldCents: oldC, newCents: newC, decreaseCents: oldC - newC, observedWindow: { from: at(8, 6), to: at(9, 6) }, classification: "price_decrease", basisVersion: "nvc-1", affectedOwnListingIds: impacts,
});
const EVENTS = [
  ev("evt-a-129876", D.A, "5N1FX0EXAMPLE129876", 6_690_000, 6_590_000, [L(1)], "obs-a-new"),
  ev("evt-b-548203", D.B, "JN8AZ3EXAMPLE548203", 6_030_000, 5_980_000, [L(2), L(5)], "obs-b-new"),
  ev("evt-a-772190", D.A, "JN8AZ2EXAMPLE772190", 10_300_000, 10_240_000, [L(4)], "obs-c-new"),
];
const BUILDS: Record<string, { year: number; make: string; model: string; trim: string; drivetrain: string; stock: string }> = {
  "obs-a-new": { year: 2027, make: "INFINITI", model: "QX60", trim: "SPORT", drivetrain: "AWD", stock: "A1001" },
  "obs-b-new": { year: 2027, make: "INFINITI", model: "QX65", trim: "SPORT", drivetrain: "AWD", stock: "B2040" },
  "obs-c-new": { year: 2027, make: "INFINITI", model: "QX80", trim: "SPORT", drivetrain: "4WD", stock: "A1002" },
};
const REPORT: MorningReport & { allClear: boolean } = {
  schemaVersion: AUTOSPY_SCHEMA, tenantId: T, rooftopId: R, oem: "INFINITI", id: "rpt-2026-12-09", version: "1", localDate: "2026-12-09", timezone: "America/New_York",
  deliveryRequestedLocalTime: "07:00", generatedAt: at(9, 6, 45), coverage: "partial", selectedDealerIds: [D.A, D.B, D.C], freshDealerIds: [D.A, D.B], failedDealerIds: [], staleDealerIds: [D.C],
  events: EVENTS, distinctAffectedOwnListingIds: [L(1), L(2), L(4), L(5)], allClear: false,
  dealerCoverage: [
    { dealerId: D.A, status: "fresh", latestObservationAt: at(9, 6), reason: null },
    { dealerId: D.B, status: "fresh", latestObservationAt: at(9, 6), reason: null },
    { dealerId: D.C, status: "stale", latestObservationAt: at(7, 6), reason: null },
  ],
};
const NAMES = Object.fromEntries(Object.values(DIRS).map((d) => [d.id, d.name]));
const RECIPIENTS = [
  { userId: "00000000-0000-4000-8000-000000000201", role: "general_manager", name: "GM" },
  { userId: "00000000-0000-4000-8000-000000000202", role: "sales_manager", name: "Sales manager" },
  { userId: "00000000-0000-4000-8000-000000000203", role: "inventory_manager", name: "Inventory manager" },
];
const SETTINGS = { ...DEFAULT_SETTINGS, channels: ["in_app", "email"], recipientUserIds: RECIPIENTS.slice(0, 2).map((r) => r.userId) };
const obsRow = (id: string, day: number, cents: number) => ({
  id, observed_at: at(day, 6), fetched_at: at(day, 6, 2), stock: BUILDS["obs-a-new"].stock, source_url: "https://example.com/listing",
  build: BUILDS["obs-a-new"], price: { advertisedCents: cents, comparableTotalCents: cents, basis: "verified", reasons: [], mandatoryChargesOutsideHeadlineCents: 0, conditionalDiscountsEmbeddedCents: null },
});

const ZIPS = ["06101", "06102", "06103", "06105", "06106", "06112", "06114", "06117", "06119", "06120", "06107", "06110", "06095", "06002", "06108", "06118", "06109", "06111", "06033", "06067", "06037", "06032", "06001", "06019", "06035", "06065", "06073", "06074", "06089", "06092"];
const TERRITORIES = (state: string) => [
  { territoryId: "ter-hartford", oem: "INFINITI", name: "Hartford territory · Example", boundaryVersion: "1",
    status: state === "unavailable" ? "unavailable" : state === "review" ? "review_requested" : state === "hold" ? "hold" : state === "active" ? "active" : "preview",
    effectiveAt: state === "active" ? at(1, 0) : null, expiresAt: state === "active" ? new Date(Date.UTC(2027, 11, 1, 5)).toISOString() : null,
    holdExpiresAt: state === "hold" ? at(12, 17) : null, coveredRooftopIds: state === "preview" || state === "unavailable" ? [] : [R],
    zips: ZIPS, containsHome: true, quoteNote: null, termNote: "12 months · Subject to agreement" },
  { territoryId: "ter-newhaven", oem: "INFINITI", name: "New Haven territory · Example", boundaryVersion: "2", status: "preview",
    effectiveAt: null, expiresAt: null, holdExpiresAt: null, coveredRooftopIds: [], zips: ["06510", "06511", "06513", "06515", "06517", "06519"], containsHome: false, quoteNote: null, termNote: null },
];

export function fixtureCall(op: string, body: Record<string, unknown>, opts: { setup?: boolean; territory?: string; offer?: string; variant?: string; action?: string } = {}): unknown {
  const ok = (x: Record<string, unknown>) => ({ schemaVersion: AUTOSPY_SCHEMA, ...x });
  const watch = opts.setup ? null : { id: "wl-1", status: "active", oem: "INFINITI", origin_kind: "dealership", origin_zip: null, radius_miles: 50, same_brand_only: true, hide_own_group: true, version: 4 };
  switch (op) {
    case "overview":
      return ok({ oem: "INFINITI", watchlist: watch && { status: watch.status, version: 4, radiusMiles: 50, activatedAt: at(7, 9) }, dealers: opts.setup ? [] : MEMBERS,
        counts: { eligible: 61, competitive: 32, reviewPrice: 18, needsEvidence: 11 },
        lastReport: { id: REPORT.id, version: 1, localDate: REPORT.localDate, coverage: "partial", eventCount: 3, impactCount: 5 } });
    case "positions":
      return ok({ positions: POSITIONS, listings: LISTINGS, dealerNames: NAMES });
    case "position_detail":
      return ok({ position: POSITIONS.find((p) => p.subject.listingInstanceId === body.listingId) ?? POSITIONS[0], evidence: [{ ...obsRow("obs-a-new", 9, 6_590_000), vin: "5N1FX0EXAMPLE129876", autospy_directory: { name: "Example INFINITI A" } }], dealerNames: NAMES });
    case "reports_list":
      return ok({ reports: [{ id: REPORT.id, version: 1, local_date: "2026-12-09", coverage: "partial", generated_at: REPORT.generatedAt }, { id: "rpt-2026-12-08", version: 1, local_date: "2026-12-08", coverage: "baseline_pending", generated_at: at(8, 6, 45) }] });
    case "report_get":
      return ok({ report: opts.variant === "no-price-changes" ? { ...REPORT, coverage: "complete", freshDealerIds: [...REPORT.selectedDealerIds], staleDealerIds: [], failedDealerIds: [], events: [], distinctAffectedOwnListingIds: [], allClear: true } : REPORT, version: 1, generatedAt: REPORT.generatedAt, delivery: [{ channel: "in_app", status: "held", attempts: 0, sent_at: null, recipient_user_id: RECIPIENTS[0].userId }, { channel: "email", status: "held", attempts: 0, sent_at: null, recipient_user_id: RECIPIENTS[0].userId }], builds: BUILDS, dealerNames: NAMES });
    case "changes_list":
      return ok({ events: EVENTS.map((e) => ({ id: e.id, dealer_id: e.competitorRooftopId, vin: e.vin, classification: e.classification, metric: e.metric, old_cents: e.oldCents, new_cents: e.newCents, window_from: e.observedWindow.from, window_to: e.observedWindow.to, basis_version: "nvc-1", new_observation_id: e.newObservationId, listing_instance_id: e.competitorListingId, autospy_directory: { name: NAMES[e.competitorRooftopId] } })), reviews: [{ event_id: "evt-b-548203", state: "done", assigned_to: null, version: 2 }], builds: BUILDS });
    case "change_detail": {
      const e = EVENTS.find((x) => x.id === body.eventId) ?? EVENTS[0];
      return ok({
        event: { id: e.id, dealer_id: e.competitorRooftopId, vin: e.vin, classification: e.classification, metric: e.metric, old_cents: e.oldCents, new_cents: e.newCents, window_from: e.observedWindow.from, window_to: e.observedWindow.to, basis_version: "nvc-1", new_observation_id: e.newObservationId, autospy_directory: { name: NAMES[e.competitorRooftopId], domain: "exampleinfinitia.example" } },
        observations: [obsRow(e.oldObservationId, 8, e.oldCents), obsRow(e.newObservationId, 9, e.newCents)],
        ownImpacts: [{ ...LISTINGS[0], position: POSITIONS[0] }],
        ownExcluded: [{ id: LISTINGS[5].id, label: "QX60 LUXE", stockNumber: LISTINGS[5].stockNumber, difference: "different trim" }],
        ownImpactsNoLongerEligible: 0, ownImpactCount: 1, review: null,
      });
    }
    case "dealer_profile":
      return ok({
        member: MEMBERS.find((m) => m.dealer_id === body.dealerId) ?? MEMBERS[0],
        inventory: [
          { id: "o1", listing_instance_id: "li1", vin: "5N1FX0EXAMPLE334871", observed_at: at(9, 6), price: { comparableTotalCents: 6_590_000, advertisedCents: 6_590_000 }, build: { year: 2027, make: "INFINITI", model: "QX60", trim: "SPORT" }, stock: "A1001" },
          { id: "o2", listing_instance_id: "li2", vin: "JN8AZ2EXAMPLE730002", observed_at: at(9, 6), price: { comparableTotalCents: 10_240_000, advertisedCents: 10_240_000 }, build: { year: 2027, make: "INFINITI", model: "QX80", trim: "SPORT" }, stock: "A1002" },
          { id: "o3", listing_instance_id: "li3", vin: "JN8AZ3EXAMPLE606497", observed_at: at(9, 6), price: { comparableTotalCents: 7_050_000, advertisedCents: 7_050_000 }, build: { year: 2027, make: "INFINITI", model: "QX65", trim: "AUTOGRAPH" }, stock: "A1003" },
        ],
        events: [
          { id: "evt-a-129876", vin: "5N1FX0EXAMPLE334871", old_cents: 6_690_000, new_cents: 6_590_000, classification: "price_decrease", window_to: new Date().toISOString(), listing_instance_id: "li1" },
          { id: "evt-a-772190", vin: "JN8AZ2EXAMPLE730002", old_cents: 10_300_000, new_cents: 10_240_000, classification: "price_decrease", window_to: new Date().toISOString(), listing_instance_id: "li2" },
        ],
        runs: [{ status: "fresh", reason: null, started_at: at(9, 6), completed_at: at(9, 6, 30), row_count: 80, skipped: 0, pages: 1 }, { status: "baseline_pending", reason: null, started_at: at(8, 6), completed_at: at(8, 6, 28), row_count: 79, skipped: 0, pages: 1 }],
      });
    case "watchlist_get":
      return ok({ watchlist: watch ?? { id: "wl-1", status: "draft", oem: "INFINITI", origin_kind: "dealership", origin_zip: null, radius_miles: 50, same_brand_only: true, hide_own_group: true, version: 1 }, members: opts.setup ? MEMBERS.map((m) => ({ ...m, state: "pending", baseline_at: null, lastRun: null })) : MEMBERS, settings: SETTINGS });
    case "directory_search": {
      const loc = { [D.A]: { lat: 41.93, lng: -72.70, address: "100 Example Road", zip: "06095" }, [D.B]: { lat: 41.80, lng: -73.10, address: "200 Example Street", zip: "06790" }, [D.C]: { lat: 41.30, lng: -72.80, address: "300 Example Avenue", zip: "06473" }, [D.D]: { lat: 41.62, lng: -71.90, address: "400 Example Lane", zip: "06360" } };
      const row = (id: string, miles: number) => ({ ...DIRS[id], location: { lat: loc[id].lat, lng: loc[id].lng }, address: loc[id].address, zip: loc[id].zip, groupId: null, distanceMiles: miles });
      if (body.origin === "zip" && body.zip === "00000") return ok({ state: "geocode_unavailable", originInfo: { kind: "zip", label: "ZIP 00000", address: null }, results: [] });
      if (Number(body.radiusMiles) <= 10) return ok({ state: "no_results", origin: { lat: 41.76, lng: -72.68 }, originInfo: { kind: "dealership", label: "Example INFINITI", address: "1 Example Plaza, Hartford, CT 06103" }, radiusMiles: Number(body.radiusMiles), results: [] });
      return ok({ state: "ok", origin: { lat: 41.76, lng: -72.68 }, originInfo: { kind: "dealership", label: "Example INFINITI", address: "1 Example Plaza, Hartford, CT 06103" }, radiusMiles: Number(body.radiusMiles) || 50, distanceBasis: "straight_line_miles",
        results: [row(D.A, 12), row(D.B, 28), row(D.C, 41), row(D.D, 47)] });
    }
    case "recipient_search":
      return ok({ recipients: RECIPIENTS });
    case "territory_get":
      return ok({ oem: "INFINITI", homeZip: "06106", standardBlocked: opts.territory === "unavailable" ? false : null, territories: TERRITORIES(opts.territory ?? "preview") });
    case "subscription_get":
      return ok({ rooftopId: R, entitlements: [{ oem: "INFINITI", plan: opts.territory ? "autospy_premium" : "autospy", status: "active", paidThrough: new Date(Date.UTC(2027, 0, 1, 5)).toISOString(), cancelAtPeriodEnd: false, source: "billing", updatedAt: at(1, 9) }],
        history: [{ action: "billing_event_applied", actorKind: "billing", at: at(1, 9) }, { action: "activation_requested", actorKind: "staff", at: at(1, 8, 40) }] });
    case "offer_get":
      return opts.offer === "none" ? Promise.reject(Object.assign(new Error("not_found"), { code: "not_found", status: 404 })) : ok({ rooftopId: R, offers: [{ oem: "INFINITI", standardNote: null, premiumNote: null, premiumOffered: true, expiresAt: at(31, 17),
        standardEligibility: opts.offer === "blocked" ? "review_required" : "eligible", openRequest: null }],
        checkout: { available: opts.offer !== "nocheckout", exclusive: false }, listPrices: { standalone: 99_500, addon: 59_900, exclusive: 219_500 } });
    case "checkout_start":
      return Promise.reject(new AutospyError("autofilm_required", 409));
    case "billing_portal":
      return Promise.reject(new AutospyError("no_billing_account", 404));
    case "operator_territories_list":
      return ok({ territories: [{ id: "ter-hartford", oem: "INFINITI", name: "Hartford territory · Example", boundary_version: 1, status: "published", quote_note: null, term_note: "12 months · Subject to agreement", zips: ZIPS }, { id: "ter-newhaven", oem: "INFINITI", name: "New Haven territory · Example", boundary_version: 2, status: "draft", quote_note: null, term_note: null, zips: ["06510", "06511"] }],
        allocations: [{ id: "al-1", territory_id: "ter-hartford", oem: "INFINITI", tenant_id: T, rooftop_ids: [R], status: "review_requested", hold_expires_at: null, effective_at: null, expires_at: null, contract_ref: null, tenants: { name: "Example Auto Group" } }] });
    case "operator_offers_list":
      return ok({ offers: [{ id: "of-1", tenant_id: T, rooftop_id: R, oem: "INFINITI", standard_note: null, premium_note: null, premium_offered: true, expires_at: at(31, 17), tenants: { name: "Example Auto Group" } }],
        requests: [{ id: "rq-1", tenant_id: T, rooftop_id: R, oem: "INFINITI", plan: "autospy_premium", status: "requested", created_at: at(9, 9), tenants: { name: "Example Auto Group" } }] });
    case "admin_summary":
      return ok({
        oem: "INFINITI", group: { tenantId: T, name: "Example Motors Group" },
        rooftop: { rooftopId: R, name: "Example INFINITI", address: "100 Example Drive, Example City, CT 00000", geocoded: true },
        crossRooftop: true,
        rooftops: [
          { rooftopId: R, name: "Example INFINITI", entitlements: [{ oem: "INFINITI", plan: "autospy", status: "active", paidThrough: new Date(Date.UTC(2027, 0, 1, 5)).toISOString(), source: "billing", updatedAt: at(9, 10) }] },
          { rooftopId: "store-nissan", name: "Example Nissan", entitlements: [{ oem: "NISSAN", plan: "autospy", status: "active", paidThrough: new Date(Date.UTC(2027, 0, 1, 5)).toISOString(), source: "billing", updatedAt: at(9, 10) }] },
          { rooftopId: "store-hyundai", name: "Example Hyundai", entitlements: [] },
        ],
        watchlist: { version: 4, status: "active", radiusMiles: 50, origin: "dealership", originZip: null, sameBrandOnly: true, hideOwnGroup: true, settings: SETTINGS },
        competitors: [
          { dealerId: D.A, name: "Example INFINITI A", coverage: "available", state: "active", lastRunStatus: "fresh", lastRunAt: at(9, 6, 30), latestObservationAt: at(9, 6) },
          { dealerId: D.B, name: "Example INFINITI B", coverage: "available", state: "active", lastRunStatus: "fresh", lastRunAt: at(9, 6, 30), latestObservationAt: at(9, 6) },
          { dealerId: D.C, name: "Example INFINITI C", coverage: "available", state: "active", lastRunStatus: "stale", lastRunAt: at(9, 6, 30), latestObservationAt: at(7, 6) },
        ],
        latestReport: { id: REPORT.id, version: 1, coverage: "partial", generatedAt: REPORT.generatedAt },
        providers: { inventorySourceKey: false, emailSenderKey: false, collectionEnabled: false, deliveryEnabled: false, releaseEnabled: false },
        evidence: { lastSuccessfulRunAt: null, lastSentAt: null, lastReportAt: null },
        audit: [
          { action: "billing_event_applied", actorKind: "billing", mine: false, subject: "INFINITI", at: at(9, 10) },
          { action: "settings_saved", actorKind: "staff", mine: false, subject: "INFINITI", at: at(9, 9, 45) },
          { action: "watchlist_saved", actorKind: "staff", mine: true, subject: "INFINITI", at: at(9, 9, 40) },
        ],
      });
    case "admin_search_defaults_save":
      return ok({ version: 5 });
    case "access_screen":
      return ok({ entitled: false, variantId: opts.variant ?? "spy-gear", action: opts.action ?? "view_plans" });
    case "operator_appearance_get":
      return ok({ config: { version: 3, mode: opts.variant === "selected" ? "selected" : opts.variant === "round_robin" ? "round_robin" : "default", selected_variant_id: "cover-blown", enabled_variant_ids: ["spy-gear", "cover-blown", "rooftop", "mission-control"], updated_at: at(9, 9), updated_by: null } });
    case "operator_appearance_save":
      return ok({ result: "ok" });
    case "territory_request_review": case "activation_request":
      return ok({ fixture: true, status: "requested", duplicate: false });
    case "member_set_state": case "watchlist_save": case "settings_save": case "event_review": case "review_request": case "watchlist_activate":
      return ok({ fixture: true, version: 5 });
    default:
      return ok({});
  }
}
