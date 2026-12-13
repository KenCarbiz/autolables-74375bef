import { describe, expect, it } from "vitest";
import {
  assessExistingDealerReadiness, type ExistingDealerReadinessInput, type ReadinessArea, type ReadinessRead,
} from "./existingDealerReadiness.ts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hash = "a".repeat(64), commit = "b".repeat(40);
const scope = { tenantId: id(1), rooftopId: id(2), oem: "INFINITI" };
const known = <T>(value: T): ReadinessRead<T> => ({ state: "read", value });
function value<T>(r: ReadinessRead<T>): T {
  if (r.state !== "read" || r.value === null) throw Error("fixture_read_missing");
  return r.value;
}
function input(): ExistingDealerReadinessInput {
  return {
    requested: { ...scope }, evaluatedAt: "2026-12-13T12:00:00Z", candidateCommit: commit,
    maxSourceAgeSeconds: 28800, expectedCadence: { hours: 4, basis: "operator_reported" },
    authority: known({ scope: { ...scope }, authenticatedUserId: id(3),
      member: { id: id(4), userId: id(3), tenantId: id(1), role: "general_manager", acceptedAt: "2026-12-01T12:00:00Z", generation: 7 },
      grant: { scope: { ...scope }, userId: id(3), memberId: id(4), memberGeneration: 7, action: "read_management", enabled: true, grantedAt: "2026-12-12T12:00:00Z", expiresAt: "2026-12-14T12:00:00Z" } }),
    feed: known({
      store: { tenantId: id(1), rooftopId: id(2), groupId: id(5), active: true, feedEnabled: true, importPaused: false, listingSyncEnabled: true },
      controls: { ingestionPaused: false, emergencyStop: false },
      binding: { id: id(6), tenantId: id(1), path: "/fixture/dealer.csv", status: "approved", approvedAt: "2026-12-01T12:00:00Z" },
      mapping: { id: id(7), groupId: id(5), rooftopId: id(2), dealerId: "fixture-dealer", status: "approved", approvedAt: "2026-12-01T12:00:00Z", approvedIdentitySha256: hash },
      snapshot: { id: id(8), tenantId: id(1), rooftopId: id(2), groupId: id(5), bindingId: id(6), mappingId: id(7), path: "/fixture/dealer.csv", dealerId: "fixture-dealer", observedIdentitySha256: hash, status: "applied", clean: true,
        contentSha256: hash, sourceModifiedAt: "2026-12-13T11:00:00Z", stagedAt: "2026-12-13T11:03:00Z", appliedAt: "2026-12-13T11:05:00Z", artifact: { ref: "fixture-retained-source/8", sha256: hash } },
    }),
    inventory: known({ scope: { ...scope }, complete: true, rows: [{
      scope: { ...scope }, inventoryId: id(9), snapshotId: id(8), vin: "5N1AL0MM0FC123456", condition: "new", make: "INFINITI", presence: "present", sourceRowNumber: 2, feedPriceCents: 5000000, feedPriceStatus: "known",
      listing: { id: id(10), scope: { ...scope }, inventoryId: id(9), vin: "5N1AL0MM0FC123456", condition: "new", status: "active", archived: false, priceCents: 5000000 },
      priceReceipt: known({ scope: { ...scope }, listingId: id(10), vin: "5N1AL0MM0FC123456", receiptId: id(11), sourceSha256: hash, advertisedCents: 5000000, observedAt: "2026-12-13T10:50:00Z", expiresAt: "2026-12-13T16:00:00Z", priceBasis: "advertised_cash", originCertificationRef: "fixture-origin-cert", identityCertificationRef: "fixture-vin-cert", cashCertificationRef: "fixture-cash-cert", timeCertificationRef: "fixture-time-cert" }),
      factory: known({ scope: { ...scope }, vin: "5N1AL0MM0FC123456", decoderRevision: "fixture-infiniti/1", certificationRef: "fixture-factory-cert", sourceSha256: "c".repeat(64), sourceObservedAt: "2026-12-13T10:00:00Z", expiresAt: "2026-12-13T18:00:00Z", completeBuild: true, completeInstalledOptions: true }),
    }] }),
    factoryCertification: known({ oem: "INFINITI", decoderRevision: "fixture-infiniti/1", certificationRef: "fixture-factory-cert", contractRef: "fixture-contract", validUntil: "2026-12-14T12:00:00Z" }),
    license: known({ scope: { ...scope }, contractRef: "fixture-contract", validUntil: "2026-12-14T12:00:00Z", storageReuseAllowed: true, retentionSeconds: 86400, rateCertified: true, budgetEnabled: true }),
    entitlement: known({ scope: { ...scope }, status: "active", cancelAtPeriodEnd: false, paidThrough: "2026-12-14T12:00:00Z" }),
    watchlist: known({ scope: { ...scope }, id: id(12), status: "active", members: Array.from({ length: 5 }, (_, n) => ({ dealerId: `fixture-competitor-${n}`, providerDealerId: `fixture-provider-${n}`, oem: "INFINITI", mappingVerified: true, state: "active", observation: "fresh" })) }),
    hostedAcceptance: known({ scope: { ...scope }, releaseCommit: commit, acceptanceRef: "fixture-hosted-acceptance", acceptedAt: "2026-12-13T11:30:00Z", validUntil: "2026-12-14T12:00:00Z" }),
  };
}
const row = (i: ExistingDealerReadinessInput) => value(i.inventory).rows[0];
const assessment = (i: ExistingDealerReadinessInput, area: ReadinessArea) => assessExistingDealerReadiness(i).checks.find(c => c.area === area)!;

describe("existing dealer readiness preparation", () => {
  it("reuses an existing INFINITI scope and keeps expected cadence separate from observed source/import times", () => {
    const i = input(), original = structuredClone(i), r = assessExistingDealerReadiness(i);
    expect(r.status).toBe("verified");
    expect(r.scope).toEqual(scope);
    expect(r.accountPath).toBe("reuse_existing_dealership");
    expect(r.checks).toHaveLength(9);
    expect(r.inventory).toEqual({ total: 1, newOem: 1, excluded: 0, linked: 1, priceEvidence: 1, factoryEvidence: 1 });
    expect(r.cadence).toEqual({ expectedHours: 4, expectedBasis: "operator_reported", sourceModifiedAt: "2026-12-13T11:00:00Z", appliedAt: "2026-12-13T11:05:00Z", observedCadence: "not_established" });
    expect(i).toEqual(original);
    expect(JSON.stringify(r)).not.toContain("5N1AL0MM0FC123456");
    expect(JSON.stringify(r)).not.toContain("/fixture/dealer.csv");
    expect(r).not.toHaveProperty("activate");
    expect(r).not.toHaveProperty("admission");
  });

  it.each<[string, (i: ExistingDealerReadinessInput) => void]>([
    ["sibling grant", i => { value(i.authority).grant.scope.rooftopId = id(99); }],
    ["foreign account", i => { value(i.authority).member.tenantId = id(99); }],
    ["revoked grant", i => { value(i.authority).grant.enabled = false; }],
    ["membership regrant", i => { value(i.authority).member.generation = 8; }],
    ["wrong authenticated employee", i => { value(i.authority).authenticatedUserId = id(99); }],
    ["future acceptance", i => { value(i.authority).member.acceptedAt = "2026-12-13T13:00:00Z"; }],
    ["grant predates accepted membership", i => { value(i.authority).member.acceptedAt = "2026-12-13T10:00:00Z"; }],
    ["expired grant", i => { value(i.authority).grant.expiresAt = i.evaluatedAt; }],
    ["nonmanagement role", i => { value(i.authority).member.role = "salesperson"; }],
  ])("withholds store details for %s", (_name, mutate) => {
    const i = input(); mutate(i); const r = assessExistingDealerReadiness(i);
    expect(r.status).toBe("blocked"); expect(r.scope).toBeNull(); expect(r.inventory).toBeNull(); expect(r.checks).toHaveLength(1);
    expect(r.cadence.sourceModifiedAt).toBeNull(); expect(r.cadence.expectedHours).toBeNull();
  });

  it("distinguishes an unperformed authority read from a completed missing-record read", () => {
    const i = input(); i.authority = { state: "not_checked" };
    expect(assessExistingDealerReadiness(i).status).toBe("unknown");
    i.authority = known(null);
    expect(assessExistingDealerReadiness(i).status).toBe("blocked");
  });

  it.each([undefined, {}, { state: "unexpected", value: {} }, { state: "read" }, { state: "read", value: undefined }, { state: "read", value: {} }])("never verifies an empty or malformed authority read %#", raw => {
    const i = input(); i.authority = raw as ExistingDealerReadinessInput["authority"];
    const r = assessExistingDealerReadiness(i);
    expect(r.status).toBe("blocked"); expect(r.scope).toBeNull(); expect(r.inventory).toBeNull();
  });

  it.each<[string, (i: ExistingDealerReadinessInput) => void, string]>([
    ["sibling store", i => { value(i.feed).snapshot.rooftopId = id(99); }, "feed_scope_mismatch"],
    ["foreign binding", i => { value(i.feed).binding.tenantId = id(99); }, "feed_scope_mismatch"],
    ["changed source path", i => { value(i.feed).snapshot.path = "/fixture/other.csv"; }, "feed_identity_link_mismatch"],
    ["unapproved DealerId", i => { value(i.feed).snapshot.dealerId = "other-dealer"; }, "feed_identity_link_mismatch"],
    ["revoked mapping", i => { value(i.feed).mapping.status = "revoked"; }, "feed_binding_or_mapping_not_approved"],
    ["changed dealer identity", i => { value(i.feed).snapshot.observedIdentitySha256 = "d".repeat(64); }, "dealer_identity_changed_or_unverified"],
    ["reapproved mapping", i => { value(i.feed).mapping.approvedAt = "2026-12-13T11:15:00Z"; }, "snapshot_precedes_current_approval"],
    ["held snapshot", i => { value(i.feed).snapshot.status = "held"; }, "clean_applied_snapshot_required"],
    ["unclean snapshot", i => { value(i.feed).snapshot.clean = false; }, "clean_applied_snapshot_required"],
    ["paused import", i => { value(i.feed).store.importPaused = true; }, "feed_not_operating"],
    ["future source time", i => { value(i.feed).snapshot.sourceModifiedAt = "2026-12-13T13:00:00Z"; }, "source_time_stale_future_or_invalid"],
    ["stale source time", i => { value(i.feed).snapshot.sourceModifiedAt = "2026-12-12T11:00:00Z"; }, "source_time_stale_future_or_invalid"],
    ["invalid calendar time", i => { value(i.feed).snapshot.sourceModifiedAt = "2026-02-30T11:00:00Z"; }, "source_time_stale_future_or_invalid"],
  ])("blocks %s", (_name, mutate, reason) => {
    const i = input(); mutate(i); expect(assessment(i, "feed")).toMatchObject({ status: "blocked", reasons: expect.arrayContaining([reason]) });
  });

  it("never lets a four-hour expectation refresh an old source", () => {
    const i = input(); value(i.feed).snapshot.sourceModifiedAt = "2026-12-12T11:00:00Z";
    const r = assessExistingDealerReadiness(i);
    expect(r.status).toBe("blocked"); expect(r.cadence.sourceModifiedAt).toBe("2026-12-12T11:00:00Z");
    expect(r.cadence.observedCadence).toBe("not_established");
  });

  it("can verify feed linkage while retained cash/time evidence remains unavailable", () => {
    const i = input(); value(i.feed).snapshot.artifact = null; row(i).priceReceipt = { state: "not_checked" };
    expect(assessment(i, "feed").status).toBe("verified");
    expect(assessment(i, "listing_links").status).toBe("verified");
    expect(assessment(i, "price_evidence")).toMatchObject({ status: "blocked", reasons: expect.arrayContaining(["retained_source_artifact_missing_or_mismatched", "price_receipt_not_checked"]) });
  });

  it.each<[string, (i: ExistingDealerReadinessInput) => void]>([
    ["empty inventory", i => { value(i.inventory).rows = []; }],
    ["partial inventory", i => { value(i.inventory).complete = false; }],
    ["disabled listing sync", i => { value(i.feed).store.listingSyncEnabled = false; }],
    ["wrong VIN listing link", i => { row(i).listing!.vin = "5N1AL0MM0FC123457"; }],
    ["different inventory record", i => { row(i).listing!.inventoryId = id(99); }],
    ["old snapshot link", i => { row(i).snapshotId = id(99); }],
    ["sold listing", i => { row(i).listing!.status = "sold"; }],
    ["duplicate VIN", i => { value(i.inventory).rows.push(structuredClone(row(i))); }],
  ])("does not qualify %s", (_name, mutate) => {
    const i = input(); mutate(i); expect(assessment(i, "listing_links").status).toBe("blocked");
  });

  it("withholds inventory details when any listing or receipt belongs to a sibling store", () => {
    for (const target of ["listing", "priceReceipt", "factory"] as const) {
      const i = input();
      if (target === "listing") row(i).listing!.scope.rooftopId = id(99);
      else if (target === "priceReceipt") value(row(i).priceReceipt).scope.rooftopId = id(99);
      else value(row(i).factory).scope.rooftopId = id(99);
      const r = assessExistingDealerReadiness(i);
      expect(r.inventory).toBeNull(); expect(r.status).toBe("blocked");
      expect(assessment(i, "listing_links").reasons).toContain("inventory_or_evidence_scope_mismatch");
    }
  });

  it.each<[string, (i: ExistingDealerReadinessInput) => void, string]>([
    ["zero feed price", i => { row(i).feedPriceCents = 0; }, "feed_price_missing_zero_or_invalid"],
    ["different listing price", i => { row(i).listing!.priceCents = 4900000; }, "listing_price_link_or_value_mismatch"],
    ["missing cash certification", i => { value(row(i).priceReceipt).cashCertificationRef = null; }, "cash_basis_not_certified"],
    ["conditional price", i => { value(row(i).priceReceipt).priceBasis = "conditional"; }, "cash_basis_not_certified"],
    ["missing source verification", i => { value(row(i).priceReceipt).originCertificationRef = null; }, "price_source_or_identity_not_certified"],
    ["missing time certification", i => { value(row(i).priceReceipt).timeCertificationRef = null; }, "price_observation_time_not_certified_or_current"],
    ["future observed price", i => { value(row(i).priceReceipt).observedAt = "2026-12-13T13:00:00Z"; }, "price_observation_time_not_certified_or_current"],
    ["expired receipt", i => { value(row(i).priceReceipt).expiresAt = i.evaluatedAt; }, "price_observation_time_not_certified_or_current"],
    ["receipt for different source bytes", i => { value(row(i).priceReceipt).sourceSha256 = "d".repeat(64); }, "price_receipt_identity_or_value_mismatch"],
  ])("rejects %s as admitted cash evidence", (_name, mutate, reason) => {
    const i = input(); mutate(i); expect(assessment(i, "price_evidence")).toMatchObject({ status: "blocked", reasons: expect.arrayContaining([reason]) });
  });

  it.each<[string, (i: ExistingDealerReadinessInput) => void]>([
    ["Chevrolet certification for Harte", i => { value(i.factoryCertification).oem = "CHEVROLET"; }],
    ["uncertified decoder", i => { value(row(i).factory).decoderRevision = "other/1"; }],
    ["different contract", i => { value(i.factoryCertification).contractRef = "other-contract"; }],
    ["partial factory evidence", i => { value(row(i).factory).completeInstalledOptions = false; }],
    ["expired source retention", i => { value(i.license).retentionSeconds = 3600; }],
  ])("blocks %s", (_name, mutate) => {
    const i = input(); mutate(i); expect(assessment(i, "factory_evidence").status).toBe("blocked");
  });

  it("retains pending production acceptance independently of verified feed data", () => {
    const i = input(); i.hostedAcceptance = { state: "not_checked" };
    expect(assessment(i, "feed").status).toBe("verified");
    expect(assessment(i, "hosted_acceptance").status).toBe("unknown");
    expect(assessExistingDealerReadiness(i).status).toBe("unknown");
    i.hostedAcceptance = known(null);
    expect(assessment(i, "hosted_acceptance").status).toBe("blocked");
  });

  it.each<[ReadinessArea, (i: ExistingDealerReadinessInput) => void]>([
    ["license", i => { value(i.license).budgetEnabled = false; }],
    ["license", i => { value(i.license).rateCertified = false; }],
    ["license", i => { value(i.license).storageReuseAllowed = false; }],
    ["entitlement", i => { value(i.entitlement).scope.rooftopId = id(99); }],
    ["entitlement", i => { value(i.entitlement).paidThrough = i.evaluatedAt; }],
    ["watchlist", i => { value(i.watchlist).members[0].observation = "baseline"; }],
    ["watchlist", i => { value(i.watchlist).members[0].oem = "CHEVROLET"; }],
    ["watchlist", i => { value(i.watchlist).members[0].providerDealerId = value(i.watchlist).members[1].providerDealerId; }],
    ["watchlist", i => { value(i.watchlist).members = []; }],
    ["hosted_acceptance", i => { value(i.hostedAcceptance).releaseCommit = "d".repeat(40); }],
    ["hosted_acceptance", i => { value(i.hostedAcceptance).scope.oem = "CHEVROLET"; }],
  ])("keeps the %s operating requirement independent", (area, mutate) => {
    const i = input(); mutate(i); expect(assessment(i, area).status).toBe("blocked");
  });
});
