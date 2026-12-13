import type { AutospyScope } from "./contracts.ts";

/** A trusted server read, not a browser assertion. null means a completed read found no record. */
export type ReadinessRead<T> = { state: "read"; value: T | null } | { state: "not_checked" };
export type ReadinessStatus = "verified" | "blocked" | "unknown";
export type ReadinessArea = "authority" | "feed" | "listing_links" | "price_evidence" | "factory_evidence" | "license" | "entitlement" | "watchlist" | "hosted_acceptance";
export interface ReadinessCheck { area: ReadinessArea; status: ReadinessStatus; reasons: string[] }

interface Authority {
  scope: AutospyScope; authenticatedUserId: string;
  /** A lifecycle generation: the database's opaque UUID, or a positive revision number. */
  member: { id: string; userId: string; tenantId: string; role: string; acceptedAt: string; generation: number | string };
  grant: { scope: AutospyScope; userId: string; memberId: string; memberGeneration: number | string; action: string; enabled: boolean; grantedAt: string; expiresAt: string };
}
interface Feed {
  store: { tenantId: string; rooftopId: string; groupId: string; active: boolean; feedEnabled: boolean; importPaused: boolean; listingSyncEnabled: boolean };
  controls: { ingestionPaused: boolean; emergencyStop: boolean };
  binding: { id: string; tenantId: string; path: string; status: string; approvedAt: string };
  mapping: { id: string; groupId: string; rooftopId: string; dealerId: string; status: string; approvedAt: string; approvedIdentitySha256: string };
  snapshot: {
    id: string; tenantId: string; rooftopId: string; groupId: string; bindingId: string; mappingId: string;
    path: string; dealerId: string; observedIdentitySha256: string; status: string; clean: boolean;
    contentSha256: string; sourceModifiedAt: string; stagedAt: string; appliedAt: string;
    artifact: { ref: string; sha256: string } | null;
  };
}
interface PriceReceipt {
  scope: AutospyScope; listingId: string; vin: string; receiptId: string; sourceSha256: string;
  advertisedCents: number; observedAt: string; expiresAt: string;
  priceBasis: "advertised_cash" | "conditional" | "unknown";
  originCertificationRef: string | null; identityCertificationRef: string | null;
  cashCertificationRef: string | null; timeCertificationRef: string | null;
}
interface FactoryEvidence {
  scope: AutospyScope; vin: string; decoderRevision: string; certificationRef: string;
  sourceSha256: string; sourceObservedAt: string; expiresAt: string; completeBuild: boolean; completeInstalledOptions: boolean;
}
export interface ExistingInventoryReadinessRow {
  scope: AutospyScope; inventoryId: string; snapshotId: string; vin: string; condition: string; make: string | null; presence: string;
  sourceRowNumber: number; feedPriceCents: number | null; feedPriceStatus: string;
  listing: { id: string; scope: AutospyScope; inventoryId: string; vin: string; condition: string; status: string; archived: boolean; priceCents: number | null } | null;
  priceReceipt: ReadinessRead<PriceReceipt>; factory: ReadinessRead<FactoryEvidence>;
}
export interface ExistingDealerReadinessInput {
  requested: AutospyScope; evaluatedAt: string; candidateCommit: string;
  /** An explicit review policy, never inferred from the operator's expected delivery cadence. */
  maxSourceAgeSeconds: number;
  expectedCadence: { hours: number; basis: "operator_reported" } | null;
  authority: ReadinessRead<Authority>; feed: ReadinessRead<Feed>;
  inventory: ReadinessRead<{ scope: AutospyScope; complete: boolean; rows: ExistingInventoryReadinessRow[] }>;
  factoryCertification: ReadinessRead<{ oem: string; decoderRevision: string; certificationRef: string; contractRef: string; validUntil: string }>;
  license: ReadinessRead<{ scope: AutospyScope; contractRef: string; validUntil: string; storageReuseAllowed: boolean; retentionSeconds: number; rateCertified: boolean; budgetEnabled: boolean }>;
  entitlement: ReadinessRead<{ scope: AutospyScope; status: string; cancelAtPeriodEnd: boolean; paidThrough: string }>;
  watchlist: ReadinessRead<{ scope: AutospyScope; id: string; status: string; members: { dealerId: string; providerDealerId: string; oem: string; mappingVerified: boolean; state: string; observation: string }[] }>;
  /** An accepted hosted release record for this exact scope, not a frontend/runtime switch. */
  hostedAcceptance: ReadinessRead<{ scope: AutospyScope; releaseCommit: string; acceptanceRef: string; acceptedAt: string; validUntil: string }>;
}
export interface ExistingDealerReadiness {
  schema: "autospy-existing-dealer-readiness/1"; accountPath: "reuse_existing_dealership";
  scope: AutospyScope | null; status: ReadinessStatus; checks: ReadinessCheck[];
  inventory: { total: number; newOem: number; excluded: number; linked: number; priceEvidence: number; factoryEvidence: number } | null;
  cadence: { expectedHours: number | null; expectedBasis: "operator_reported" | null; sourceModifiedAt: string | null; appliedAt: string | null; observedCadence: "not_established" };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA = /^[0-9a-f]{64}$/;
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
const roles = new Set(["owner", "admin", "general_manager", "gsm", "manager", "sales_manager"]);
const generation = (v: unknown) => typeof v === "string" ? UUID.test(v) : Number.isSafeInteger(v) && (v as number) >= 1;
const present = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= 1000;
const money = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0 && (v as number) <= 1_000_000_000;
const same = (a: AutospyScope | null | undefined, b: AutospyScope) => !!a && a.tenantId === b.tenantId && a.rooftopId === b.rooftopId && a.oem === b.oem;
const validScope = (s: AutospyScope) => !!s && UUID.test(s.tenantId) && UUID.test(s.rooftopId) && /^[A-Z0-9][A-Z0-9 -]{1,39}$/.test(s.oem);
const time = (v: string): number => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(v);
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate() || +m[4] > 23 || +m[5] > 59 || +m[6] > 59 || +(m[7] ?? 0) > 23 || +(m[8] ?? 0) > 59) return NaN;
  return Date.parse(v);
};
const current = (start: string, end: string, at: number) => time(start) <= at && time(end) > at && time(end) > time(start);
const fresh = (stamp: string, at: number, maxAge: number) => time(stamp) <= at && at - time(stamp) <= maxAge * 1000;
const check = (area: ReadinessArea): ReadinessCheck => ({ area, status: "verified", reasons: [] });
const add = (c: ReadinessCheck, reason: string, status: "blocked" | "unknown" = "blocked") => {
  if (!c.reasons.includes(reason)) c.reasons.push(reason);
  if (status === "blocked" || c.status === "verified") c.status = status;
};
function read<T>(r: ReadinessRead<T>, c: ReadinessCheck, label: string): T | null {
  if (!r || typeof r !== "object") { add(c, `${label}_read_malformed`); return null; }
  if (r.state === "not_checked") { add(c, `${label}_not_checked`, "unknown"); return null; }
  if (r.state !== "read" || !Object.prototype.hasOwnProperty.call(r, "value")) { add(c, `${label}_read_malformed`); return null; }
  if (r.value === null) { add(c, `${label}_missing`); return null; }
  if (typeof r.value !== "object" || Array.isArray(r.value) || !r.value || Object.keys(r.value).length === 0) { add(c, `${label}_read_malformed`); return null; }
  return r.value;
}

/**
 * Pure preparation only. Feed timestamps retain their meaning; no receipt,
 * subscription, entitlement, provider request, grant or activation is created.
 * The future server adapter must authenticate, resolve every read from current
 * authoritative records, and recheck authorization before returning this DTO.
 */
export function assessExistingDealerReadiness(input: ExistingDealerReadinessInput): ExistingDealerReadiness {
  const at = time(input.evaluatedAt), scope = input.requested;
  const result: ExistingDealerReadiness = {
    schema: "autospy-existing-dealer-readiness/1", accountPath: "reuse_existing_dealership", scope: null, status: "unknown", checks: [], inventory: null,
    cadence: { expectedHours: null, expectedBasis: null, sourceModifiedAt: null, appliedAt: null, observedCadence: "not_established" },
  };
  const finish = () => { result.status = result.checks.some(c => c.status === "blocked") ? "blocked" : result.checks.some(c => c.status === "unknown") ? "unknown" : "verified"; return result; };
  const authority = check("authority"); result.checks.push(authority);
  if (!validScope(scope) || !Number.isFinite(at) || !/^[0-9a-f]{40}$/.test(input.candidateCommit) || !Number.isInteger(input.maxSourceAgeSeconds) || input.maxSourceAgeSeconds < 1 || input.maxSourceAgeSeconds > 86400) {
    add(authority, "invalid_assessment_scope_or_time_policy"); return finish();
  }
  const auth = read(input.authority, authority, "authority");
  if (!auth) return finish();
  const m = auth.member, g = auth.grant;
  if (!m || !g) { add(authority, "authority_read_malformed"); return finish(); }
  if (!same(auth.scope, scope) || !same(g.scope, scope) || !UUID.test(auth.authenticatedUserId) || !UUID.test(m.id) ||
    m.userId !== auth.authenticatedUserId || g.userId !== auth.authenticatedUserId || m.tenantId !== scope.tenantId || g.memberId !== m.id ||
    !generation(m.generation) || g.memberGeneration !== m.generation || !roles.has(m.role) ||
    !(time(m.acceptedAt) <= time(g.grantedAt)) || !g.enabled || g.action !== "read_management" || !current(g.grantedAt, g.expiresAt, at)) {
    add(authority, "current_physical_store_authority_required"); return finish();
  }
  result.scope = { ...scope };
  if (input.expectedCadence && input.expectedCadence.basis === "operator_reported" && Number.isFinite(input.expectedCadence.hours) && input.expectedCadence.hours > 0 && input.expectedCadence.hours <= 168) {
    result.cadence.expectedHours = input.expectedCadence.hours; result.cadence.expectedBasis = "operator_reported";
  }

  const feedCheck = check("feed"); result.checks.push(feedCheck);
  const feed = read(input.feed, feedCheck, "feed");
  if (feed) {
    const { store: s, binding: b, mapping: p, snapshot: n } = feed;
    if (s.tenantId !== scope.tenantId || s.rooftopId !== scope.rooftopId || b.tenantId !== scope.tenantId ||
      n.tenantId !== scope.tenantId || n.rooftopId !== scope.rooftopId || p.rooftopId !== scope.rooftopId ||
      !UUID.test(s.groupId) || p.groupId !== s.groupId || n.groupId !== s.groupId) {
      add(feedCheck, "feed_scope_mismatch"); return finish();
    }
    if (![b.id, p.id, n.id].every(v => UUID.test(v)) || n.bindingId !== b.id || n.mappingId !== p.id || !present(b.path) || n.path !== b.path || !present(p.dealerId) || n.dealerId !== p.dealerId) add(feedCheck, "feed_identity_link_mismatch");
    if (!s.active || !s.feedEnabled || s.importPaused || feed.controls.ingestionPaused || feed.controls.emergencyStop) add(feedCheck, "feed_not_operating");
    if (b.status !== "approved" || p.status !== "approved") add(feedCheck, "feed_binding_or_mapping_not_approved");
    if (!SHA.test(p.approvedIdentitySha256) || p.approvedIdentitySha256 !== n.observedIdentitySha256) add(feedCheck, "dealer_identity_changed_or_unverified");
    if (!(time(b.approvedAt) <= time(n.stagedAt)) || !(time(p.approvedAt) <= time(n.stagedAt))) add(feedCheck, "snapshot_precedes_current_approval");
    if (n.status !== "applied" || !n.clean) add(feedCheck, "clean_applied_snapshot_required");
    if (!SHA.test(n.contentSha256)) add(feedCheck, "snapshot_content_digest_missing");
    if (!fresh(n.sourceModifiedAt, at, input.maxSourceAgeSeconds) || !(time(n.sourceModifiedAt) <= time(n.stagedAt)) || !(time(n.stagedAt) <= time(n.appliedAt)) || !(time(n.appliedAt) <= at)) add(feedCheck, "source_time_stale_future_or_invalid");
    if (Number.isFinite(time(n.sourceModifiedAt))) result.cadence.sourceModifiedAt = n.sourceModifiedAt;
    if (Number.isFinite(time(n.appliedAt))) result.cadence.appliedAt = n.appliedAt;
  }

  const links = check("listing_links"), prices = check("price_evidence"), factories = check("factory_evidence");
  result.checks.push(links, prices, factories);
  if (!feed || feedCheck.status !== "verified") { add(links, "feed_readiness_unresolved", feedCheck.status === "unknown" ? "unknown" : "blocked"); }
  if (feed && !feed.store.listingSyncEnabled) add(links, "existing_listing_sync_not_enabled");
  const artifact = feed?.snapshot.artifact;
  if (!feed) add(prices, "source_artifact_not_checked", "unknown");
  else if (!artifact || !present(artifact.ref) || !SHA.test(artifact.sha256) || artifact.sha256 !== feed.snapshot.contentSha256) add(prices, "retained_source_artifact_missing_or_mismatched");
  const cert = read(input.factoryCertification, factories, "oem_factory_certification");
  if (cert && (cert.oem !== scope.oem || !present(cert.certificationRef) || !present(cert.decoderRevision) || !(time(cert.validUntil) > at))) add(factories, "oem_factory_certification_mismatched_or_expired");
  const providerLicense = input.license.state === "read" ? input.license.value : null;
  if (cert && (!providerLicense || cert.contractRef !== providerLicense.contractRef)) add(factories, "factory_contract_not_confirmed", input.license.state === "not_checked" ? "unknown" : "blocked");
  const inv = read(input.inventory, links, "inventory");
  if (!inv) { add(prices, "inventory_not_checked", "unknown"); add(factories, "inventory_not_checked", "unknown"); }
  else if (!same(inv.scope, scope) || inv.rows.some(r => !same(r.scope, scope) || (r.listing && !same(r.listing.scope, scope)) || (r.priceReceipt.state === "read" && r.priceReceipt.value && !same(r.priceReceipt.value.scope, scope)) || (r.factory.state === "read" && r.factory.value && !same(r.factory.value.scope, scope)))) {
    add(links, "inventory_or_evidence_scope_mismatch"); add(prices, "inventory_or_evidence_scope_mismatch"); add(factories, "inventory_or_evidence_scope_mismatch");
  } else if (!inv.complete || inv.rows.length === 0 || inv.rows.length > 2000) {
    add(links, "complete_bounded_inventory_required"); add(prices, "complete_bounded_inventory_required"); add(factories, "complete_bounded_inventory_required");
  } else {
    const counts = { total: inv.rows.length, newOem: 0, excluded: 0, linked: 0, priceEvidence: 0, factoryEvidence: 0 };
    result.inventory = counts;
    const seenVins = new Set<string>(), seenInventory = new Set<string>(), seenListings = new Set<string>();
    for (const row of inv.rows) {
      const duplicate = seenVins.has(row.vin) || seenInventory.has(row.inventoryId);
      if (duplicate) { add(links, "duplicate_inventory_identity"); }
      seenVins.add(row.vin); seenInventory.add(row.inventoryId);
      if (row.presence !== "present" || row.condition !== "new" || (row.make && row.make.toUpperCase() !== scope.oem)) { counts.excluded++; continue; }
      if (!row.make) { add(links, "inventory_oem_unclassified"); continue; }
      counts.newOem++;
      const listing = row.listing;
      const linked = !duplicate && !!listing && UUID.test(row.inventoryId) && UUID.test(listing.id) && row.snapshotId === feed?.snapshot.id &&
        VIN.test(row.vin) && Number.isSafeInteger(row.sourceRowNumber) && row.sourceRowNumber >= 2 &&
        listing.inventoryId === row.inventoryId && listing.vin === row.vin && listing.condition === "new" &&
        !listing.archived && ["active", "available", "published"].includes(listing.status) && !seenListings.has(listing.id);
      if (listing) seenListings.add(listing.id);
      if (linked) counts.linked++; else add(links, "current_exact_listing_link_required");
      if (row.feedPriceStatus !== "known" || !money(row.feedPriceCents)) add(prices, "feed_price_missing_zero_or_invalid");
      if (!linked || !money(listing?.priceCents) || listing.priceCents !== row.feedPriceCents) add(prices, "listing_price_link_or_value_mismatch");
      const receiptCheck = check("price_evidence"), receipt = read(row.priceReceipt, receiptCheck, "price_receipt");
      if (receipt && (!UUID.test(receipt.receiptId) || receipt.listingId !== listing?.id || receipt.vin !== row.vin || receipt.advertisedCents !== row.feedPriceCents || !money(receipt.advertisedCents) || receipt.sourceSha256 !== feed?.snapshot.contentSha256 || !SHA.test(receipt.sourceSha256))) add(receiptCheck, "price_receipt_identity_or_value_mismatch");
      if (receipt && (receipt.priceBasis !== "advertised_cash" || !present(receipt.cashCertificationRef))) add(receiptCheck, "cash_basis_not_certified");
      if (receipt && (!present(receipt.originCertificationRef) || !present(receipt.identityCertificationRef))) add(receiptCheck, "price_source_or_identity_not_certified");
      if (receipt && (!present(receipt.timeCertificationRef) || !current(receipt.observedAt, receipt.expiresAt, at) || !fresh(receipt.observedAt, at, input.maxSourceAgeSeconds))) add(receiptCheck, "price_observation_time_not_certified_or_current");
      if (linked && receiptCheck.status === "verified") counts.priceEvidence++;
      for (const reason of receiptCheck.reasons) add(prices, reason, receiptCheck.status === "unknown" ? "unknown" : "blocked");
      const factoryCheck = check("factory_evidence"), factory = read(row.factory, factoryCheck, "factory_evidence");
      if (factory && (!cert || factory.vin !== row.vin || factory.decoderRevision !== cert.decoderRevision || factory.certificationRef !== cert.certificationRef || !SHA.test(factory.sourceSha256) || !factory.completeBuild || !factory.completeInstalledOptions || !current(factory.sourceObservedAt, factory.expiresAt, at))) add(factoryCheck, "factory_evidence_incomplete_mismatched_or_expired");
      if (factory && providerLicense && (!same(providerLicense.scope, scope) || !Number.isInteger(providerLicense.retentionSeconds) || providerLicense.retentionSeconds <= 0 || !fresh(factory.sourceObservedAt, at, providerLicense.retentionSeconds) || !(time(providerLicense.validUntil) > at))) add(factoryCheck, "factory_source_retention_or_license_expired");
      if (linked && factoryCheck.status === "verified" && cert && cert.oem === scope.oem && time(cert.validUntil) > at) counts.factoryEvidence++;
      for (const reason of factoryCheck.reasons) add(factories, reason, factoryCheck.status === "unknown" ? "unknown" : "blocked");
    }
    if (counts.newOem === 0) { add(links, "no_current_new_oem_inventory"); add(prices, "no_current_new_oem_inventory"); add(factories, "no_current_new_oem_inventory"); }
  }

  const licenseCheck = check("license"); result.checks.push(licenseCheck);
  const license = read(input.license, licenseCheck, "licensed_provider_configuration");
  if (license && (!same(license.scope, scope) || !present(license.contractRef) || !(time(license.validUntil) > at) || !license.storageReuseAllowed || !Number.isInteger(license.retentionSeconds) || license.retentionSeconds <= 0 || !license.rateCertified || !license.budgetEnabled)) add(licenseCheck, "license_rate_or_budget_not_accepted_for_scope");
  const entitlementCheck = check("entitlement"); result.checks.push(entitlementCheck);
  const entitlement = read(input.entitlement, entitlementCheck, "autospy_entitlement");
  if (entitlement && (!same(entitlement.scope, scope) || !(time(entitlement.paidThrough) > at) || !(entitlement.status === "active" || (entitlement.status === "canceled" && entitlement.cancelAtPeriodEnd)))) add(entitlementCheck, "current_scope_entitlement_required");
  const watchlistCheck = check("watchlist"); result.checks.push(watchlistCheck);
  const watchlist = read(input.watchlist, watchlistCheck, "watchlist");
  if (watchlist) {
    if (!same(watchlist.scope, scope) || !UUID.test(watchlist.id) || watchlist.status !== "active" || watchlist.members.length < 5 || watchlist.members.length > 10) add(watchlistCheck, "qualified_watchlist_scope_or_size_required");
    if (new Set(watchlist.members.map(m => m.dealerId)).size !== watchlist.members.length || new Set(watchlist.members.map(m => m.providerDealerId)).size !== watchlist.members.length || watchlist.members.some(m => !present(m.dealerId) || !present(m.providerDealerId) || m.dealerId === scope.rooftopId || m.oem !== scope.oem || !m.mappingVerified || m.state !== "active")) add(watchlistCheck, "qualified_distinct_same_oem_competitors_required");
    if (watchlist.members.some(m => m.observation !== "fresh")) add(watchlistCheck, "baseline_or_current_collection_pending");
  }
  const hostedCheck = check("hosted_acceptance"); result.checks.push(hostedCheck);
  const hosted = read(input.hostedAcceptance, hostedCheck, "hosted_acceptance");
  if (hosted && (!same(hosted.scope, scope) || hosted.releaseCommit !== input.candidateCommit || !present(hosted.acceptanceRef) || !current(hosted.acceptedAt, hosted.validUntil, at))) add(hostedCheck, "current_hosted_acceptance_for_exact_scope_required");
  return finish();
}
