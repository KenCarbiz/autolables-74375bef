import type { AdminTransport } from "@/lib/marketpass/adminTransport";
import { COMPOSITION_CATALOG } from "@/pages/admin/fixtures/MarketpassImageStudioFixtures";
import { rooftopFlagLock, ROOFTOP_FLAG_KEYS, type ArtworkItem, type CompositionProgram, type CommandCenterState, type Diagnostics, type RooftopRow, type RooftopFlags } from "@/lib/marketpass/commandCenter";

// DESIGN FIXTURE. An in-memory stand-in for the command-center routes so the
// visual harness and the component tests can drive every control through the
// same adminRead/adminCommand path the live screen uses. Synthetic test
// rooftops and test digests only; nothing here is a real dealer, vehicle,
// photograph or measured figure, and nothing leaves the page.

const T1 = "11111111-1111-4111-8111-111111111111";
const S1 = "21111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
const S3 = "23333333-3333-4333-8333-333333333333";
const sha = (c: string) => c.repeat(64);
const AT = "2026-10-31T09:30:00Z";

const flags = (on: Partial<RooftopFlags> = {}): RooftopFlags & { revision: string } =>
  ({ ...Object.fromEntries(ROOFTOP_FLAG_KEYS.map((k) => [k, false])), ...on, revision: "1" }) as RooftopFlags & { revision: string };

export interface CommandCenterFixtureData { state: CommandCenterState; rooftops: RooftopRow[]; artwork: ArtworkItem[]; diagnostics: Diagnostics; compositions: CompositionProgram; events: Record<string, Array<{ action: string; relatedAssetId: string | null }>> }

export function commandCenterSeed(): CommandCenterFixtureData {
  const rooftop = (storeId: string, name: string, region: string | null, stateCode: string | null, over: Partial<RooftopRow>): RooftopRow => ({
    tenantId: T1, storeId, name, oem: null, storeStatus: "active", subscriptionStatus: "active", entitlementStatus: "active",
    climate: region
      ? { status: "verified", region, timezone: "America/New_York", stateCode, season: region === "florida-subtropical" ? "dry" : "fall", revision: "3", verifiedAt: AT, evidenceSource: "test-fixture" }
      : { status: "unverified", region: null, timezone: null, stateCode: null, season: null, revision: null, verifiedAt: null, evidenceSource: null },
    privilege: { status: "none", revision: "0", cinematic: false, retailInventory: false, heldFlags: null },
    controls: null, platformRevision: "4", allowedChannels: [],
    activeInventory: null, verifiedCoverage: null, missingArtwork: null, pendingApprovals: null, activeDelivery: null, conflicts: [], lastVerifiedAt: null, ...over,
  });
  return {
    state: {
      asOf: AT,
      platform: { revision: "4", enabled: true, preparation: true, paidGeneration: false, delivery: false, locks: { paidGeneration: true, delivery: true } },
      policy: { revision: "2", emergencyShutdown: false, channels: ["marketpass", "customer-room", "autolabels-inventory", "website-vdp"],
        conditions: { new: true, used: true, cpo: false }, defaults: { newMode: "original", usedMode: "original", cpoMode: "original", seasonMode: "year-round" } },
      families: [{ family: "cinematic", label: "Cinematic" }, { family: "retail-inventory", label: "Retail inventory" }],
      channels: [
        { channel: "marketpass", family: "cinematic", label: "MarketPASS" }, { channel: "customer-room", family: "cinematic", label: "Customer Room" },
        { channel: "autolabels-inventory", family: "retail-inventory", label: "AutoLabels inventory" }, { channel: "autofilm-inventory", family: "retail-inventory", label: "AutoFilm inventory" },
        { channel: "my-domain-inventory", family: "retail-inventory", label: "My Domain inventory" }, { channel: "website-vdp", family: "retail-inventory", label: "Website VDP" },
        { channel: "website-srp", family: "retail-inventory", label: "Website SRP" }, { channel: "inventory-feed", family: "retail-inventory", label: "Inventory feeds" },
      ],
      publicationGate: "closed",
      recentAudit: [
        { scope: "platform-policy", subject: null, storeId: null, revision: "2", reason: "Test fixture: authorize four channels", at: AT },
        { scope: "rooftop-privilege", subject: "granted", storeId: S1, revision: "1", reason: "Test fixture: pilot rooftop", at: AT },
      ],
    },
    rooftops: [
      rooftop(S1, "Test Rooftop A (fixture)", "northeast", "CT", {
        privilege: { status: "granted", revision: "2", cinematic: true, retailInventory: true, heldFlags: null },
        controls: flags({ enabled: true, preparation: true, geographic: true, seasonal: true }), activeInventory: 42, verifiedCoverage: 0, missingArtwork: 42, pendingApprovals: 3, activeDelivery: 0, lastVerifiedAt: AT,
      }),
      rooftop(S2, "Test Rooftop B (fixture)", "florida-subtropical", "FL", {
        privilege: { status: "suspended", revision: "3", cinematic: false, retailInventory: false, heldFlags: { enabled: true } },
        controls: flags(), activeInventory: 17, verifiedCoverage: 0, missingArtwork: 17, pendingApprovals: 0, activeDelivery: 0, conflicts: ["stale-preferences"], lastVerifiedAt: AT,
      }),
      rooftop(S3, "Test Rooftop C (fixture)", null, null, { subscriptionStatus: "unknown", entitlementStatus: null }),
    ],
    artwork: [
      { assetKind: "background", assetId: "31111111-1111-4111-8111-111111111111", tenantId: T1, libraryKind: "oem-background", family: "cinematic", sha256: sha("a"),
        approval: { state: "approved", decisionRevision: "2", policyRevision: "policy-2", reviewedAt: AT, validUntil: "2027-10-31T00:00:00Z" },
        detail: { season: "fall", profile: "cinematic-21x9", origin: "original", catalogFamily: "signature-v1" } },
      { assetKind: "background", assetId: "32222222-2222-4222-8222-222222222222", tenantId: T1, libraryKind: "regional-seasonal-variant", family: "cinematic", sha256: sha("b"),
        approval: { state: "unreviewed", decisionRevision: "0", policyRevision: null, reviewedAt: null, validUntil: null },
        detail: { season: "winter", profile: "cinematic-21x9", origin: "original", catalogFamily: "signature-v1" } },
      { assetKind: "master", assetId: "33333333-3333-4333-8333-333333333333", tenantId: T1, libraryKind: "transparent-vehicle-layer", family: null, sha256: sha("c"),
        approval: { state: "revoked", decisionRevision: "3", policyRevision: "policy-2", reviewedAt: AT, validUntil: null },
        detail: { sourceKind: "factory", origin: "original" } },
      { assetKind: "rendition", assetId: "34444444-4444-4444-8444-444444444444", tenantId: T1, libraryKind: "finished-composition", family: "retail-inventory", sha256: sha("d"),
        approval: { state: "expired", decisionRevision: "1", policyRevision: "policy-1", reviewedAt: AT, validUntil: "2026-09-01T00:00:00Z" },
        detail: { channel: "website-vdp", profile: "retail-4x3", origin: "derived", masterId: "33333333-3333-4333-8333-333333333333", backgroundId: null } },
    ],
    diagnostics: {
      asOf: AT, emergencyShutdown: false, publicationGate: "closed",
      rooftops: [
        { tenantId: T1, storeId: S1, name: "Test Rooftop A (fixture)", status: "Authorized", missingImages: 42, failedAssignments: 0, rejectedAssets: 1, storageIntegrityProblems: 0, generationCostCents: null, quarantinedResults: 0, subscriptionRestricted: false },
        { tenantId: T1, storeId: S2, name: "Test Rooftop B (fixture)", status: "Restricted", missingImages: 17, failedAssignments: 0, rejectedAssets: 0, storageIntegrityProblems: 0, generationCostCents: null, quarantinedResults: 0, subscriptionRestricted: false },
        { tenantId: T1, storeId: S3, name: "Test Rooftop C (fixture)", status: "Unknown", missingImages: null, failedAssignments: null, rejectedAssets: null, storageIntegrityProblems: null, generationCostCents: null, quarantinedResults: null, subscriptionRestricted: true },
      ],
      totals: { missingImages: null, failedAssignments: null, rejectedAssets: null, storageIntegrityProblems: null, generationCostCents: null, quarantinedResults: null, subscriptionRestrictions: 1 },
    },
    compositions: {
      contractRevision: "2026-12-11-r1", program: "mp-native-2026-12",
      compositions: JSON.parse(JSON.stringify(COMPOSITION_CATALOG)) as CompositionProgram["compositions"],
      cameraProfiles: [
        { id: "mp-locked-straight", family: "cinematic", wheels: "straight", label: "MarketPASS locked vehicle camera (original), straight wheels", calibration: "pending-spec", geometry: null, specRef: null, revision: "1", updatedAt: null },
        { id: "ri-signature-straight", family: "retail-inventory", wheels: "straight", label: "Retail Signature vehicle profile, straight wheels", calibration: "pending-spec", geometry: null, specRef: null, revision: "1", updatedAt: null },
        { id: "ri-sport-turned", family: "retail-inventory", wheels: "turned", label: "Retail Sport vehicle profile, turned front wheels", calibration: "pending-spec", geometry: null, specRef: null, revision: "1", updatedAt: null },
      ],
      deviceProfiles: [
        ...["mp-ref02-desktop:1920:1080", "mp-ref02-desktop-hidpi:2560:1440", "mp-ref02-tablet:1600:1200", "mp-ref02-mobile:1280:960", "mp-ref02-ultrawide:3440:1440"]
          .map((x) => x.split(":")).map(([id, w, h]) => ({ id, family: "cinematic" as const, width: Number(w), height: Number(h), sourceRevision: "2026-12-11-r1" })),
        ...["inventory-oem-classic-3x2:1920:1280", "inventory-oem-classic-4x3:1920:1440", "inventory-oem-classic-square:1280:1280", "inventory-oem-signature-3x2:1920:1280", "inventory-oem-signature-4x3:1920:1440", "inventory-oem-signature-square:1280:1280"]
          .map((x) => x.split(":")).map(([id, w, h]) => ({ id, family: "retail-inventory" as const, width: Number(w), height: Number(h), sourceRevision: "2026-12-11-r1" })),
      ],
      bindings: {}, historicalDigests: 716,
      recentAudit: [],
    },
    events: {},
  };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const ok = (result: unknown) => json(200, { ok: true, result });
const fail = (status: 409 | 403 | 422, message: string) => json(status, { error: status === 409 ? "stale" : status === 403 ? "forbidden" : "invalid", message });
const bump = (r: string) => String(Number(r) + 1);

/** The in-memory command-center server behind the design fixture. */
export function createCommandCenterFixtureTransport(seed: CommandCenterFixtureData = commandCenterSeed()): AdminTransport {
  const db = JSON.parse(JSON.stringify(seed)) as CommandCenterFixtureData;
  const audit = (scope: string, reason: string, revision: string, storeId: string | null = null) =>
    db.state.recentAudit.unshift({ scope, subject: null, storeId, revision, reason, at: AT });
  return async (path, init) => {
    const p = path.replace("/api/marketpass/admin/command-center/", "");
    if (init.method !== "POST") {
      if (p === "state") return ok(db.state);
      if (p === "artwork-controls") return ok({ policy: db.state.policy, controls: { revision: db.state.platform.revision, enabled: db.state.platform.enabled, preparation: db.state.platform.preparation, paidGeneration: db.state.platform.paidGeneration, delivery: db.state.platform.delivery, locks: db.state.platform.locks },
        layouts: Object.fromEntries(["new", "used", "cpo"].map((c) => [c, { recorded: false, revision: "0", layouts: null }])),
        modes: { newMode: ["original", "factory"], usedMode: ["original", "actual-enhanced"], cpoMode: ["original", "actual-enhanced"], seasonMode: ["year-round", "automatic"] } });
      if (p === "rooftops") return ok(db.rooftops);
      if (p === "artwork") return ok(db.artwork);
      if (p === "diagnostics") return ok(db.diagnostics);
      if (p === "compositions") return ok(db.compositions);
      const m = /^artwork\/(master|background|rendition)\/(.+)$/.exec(p);
      const a = m && db.artwork.find((x) => x.assetKind === m[1] && x.assetId === m[2]);
      if (a) return ok({ ...a, decisions: a.approval.reviewedAt ? [{ revision: a.approval.decisionRevision, decision: a.approval.state === "revoked" ? "revoked" : "approved", sha256: a.sha256, policyRevision: a.approval.policyRevision ?? "", reviewerId: "test-reviewer", reviewedAt: a.approval.reviewedAt, validUntil: a.approval.validUntil, evidence: "Test fixture review" }] : [],
        events: (db.events[a.assetId] ?? []).map((e) => ({ ...e, sha256: a.sha256, policyRevision: "policy-2", decisionRevision: a.approval.decisionRevision, actorId: "test-reviewer", reason: "Test fixture", at: AT })),
        derived: db.artwork.filter((x) => x.detail.masterId === a.assetId || x.detail.backgroundId === a.assetId).map((x) => ({ assetId: x.assetId, sha256: x.sha256, channel: String(x.detail.channel ?? ""), profile: String(x.detail.profile ?? "") })) });
      return new Response(null, { status: 404 });
    }
    const b = JSON.parse(String(init.body)) as Record<string, unknown>;
    const reason = typeof b.reason === "string" ? b.reason.trim() : "";
    if (!reason || reason.length > 256) return fail(422, "a reason of 1 to 256 characters is required");
    const st = db.state;
    if (p === "platform-controls") {
      if (b.expectedRevision !== st.platform.revision) return fail(409, "stale revision: platform controls changed");
      const f = b.flags as Record<string, boolean>;
      if ((f.paid_generation && !st.platform.paidGeneration) || (f.delivery && !st.platform.delivery)) return fail(403, "not permitted: activation is locked in this build");
      if (st.policy.emergencyShutdown && (f.enabled || f.preparation)) return fail(403, "not permitted: emergency shutdown is engaged");
      Object.assign(st.platform, { enabled: f.enabled, preparation: f.preparation, paidGeneration: f.paid_generation, delivery: f.delivery, revision: bump(st.platform.revision) });
      audit("platform-controls", reason, st.platform.revision);
      return ok({ changed: true, revision: st.platform.revision });
    }
    if (p === "platform-policy") {
      if (b.expectedRevision !== st.policy.revision) return fail(409, "stale revision: platform policy changed");
      const y = b.policy as { channels: string[]; conditions: CommandCenterState["policy"]["conditions"]; defaults: CommandCenterState["policy"]["defaults"] };
      Object.assign(st.policy, { channels: y.channels, conditions: y.conditions, defaults: y.defaults, revision: bump(st.policy.revision) });
      audit("platform-policy", reason, st.policy.revision);
      return ok({ changed: true, revision: st.policy.revision });
    }
    if (p === "emergency-shutdown") {
      if (b.expectedRevision !== st.policy.revision) return fail(409, "stale revision: platform policy changed");
      if (b.engage === true && b.confirm !== "SHUTDOWN") return fail(422, "type SHUTDOWN to confirm");
      st.policy.emergencyShutdown = b.engage === true;
      st.policy.revision = bump(st.policy.revision);
      db.diagnostics.emergencyShutdown = st.policy.emergencyShutdown;
      if (st.policy.emergencyShutdown) {
        Object.assign(st.platform, { enabled: false, preparation: false, revision: bump(st.platform.revision) });
        for (const r of db.rooftops) if (r.controls) r.controls = { ...flags(), revision: bump(r.controls.revision) };
      }
      audit("emergency-shutdown", reason, st.policy.revision);
      return ok({ changed: true, revision: st.policy.revision, emergencyShutdown: st.policy.emergencyShutdown });
    }
    if (p === "composition-enabled") {
      const c = db.compositions.compositions.find((x) => x.code === b.code);
      if (!c) return fail(422, "unknown composition");
      if (b.expectedRevision !== c.revision) return fail(409, "stale revision");
      if (typeof b.enabled !== "boolean") return fail(422, "invalid request");
      if (c.enabled === b.enabled) return ok({ changed: false, revision: c.revision });
      c.enabled = b.enabled;
      c.revision = bump(c.revision);
      db.compositions.recentAudit.unshift({ seq: db.compositions.recentAudit.length + 1, kind: "composition", subject: c.code, revision: c.revision, reason, at: AT });
      return ok({ changed: true, revision: c.revision });
    }
    if (p === "camera-geometry") {
      const k = db.compositions.cameraProfiles.find((x) => x.id === b.profile);
      if (!k) return fail(422, "unknown camera profile");
      if (b.expectedRevision !== k.revision) return fail(409, "stale revision");
      const g = b.geometry as (CompositionProgram["cameraProfiles"][number]["geometry"] & { specRef: string }) | null;
      if (g && (k.wheels === "straight" ? g.steeringDeg !== 0 : g.steeringDeg === 0)) return fail(422, `geometry outside the permitted range for a ${k.wheels} wheel profile`);
      k.calibration = g ? "calibrated" : "pending-spec";
      k.geometry = g ? { vehicleYawDeg: g.vehicleYawDeg, cameraHeightM: g.cameraHeightM, lensMm: g.lensMm, steeringDeg: g.steeringDeg } : null;
      k.specRef = g ? g.specRef.trim() : null;
      k.revision = bump(k.revision);
      k.updatedAt = AT;
      for (const c of db.compositions.compositions) if (c.cameraProfile === k.id) c.calibration = k.calibration;
      db.compositions.recentAudit.unshift({ seq: db.compositions.recentAudit.length + 1, kind: "camera-profile", subject: k.id, revision: k.revision, reason, at: AT });
      return ok({ changed: true, revision: k.revision, calibration: k.calibration });
    }
    const row = db.rooftops.find((r) => r.storeId === b.storeId && r.tenantId === b.tenantId);
    if (p.startsWith("rooftop-")) {
      if (!row) return fail(422, "unknown rooftop");
      const pv = row.privilege;
      if (p === "rooftop-privilege") {
        if (b.expectedRevision !== pv.revision) return fail(409, "stale revision: rooftop privilege changed");
        if (b.action === "suspend" && pv.status !== "granted") return fail(422, "only a granted rooftop can be suspended");
        const status = b.action === "grant" ? "granted" : b.action === "suspend" ? "suspended" : "revoked";
        if (status !== "granted" && row.controls) row.controls = { ...flags(), revision: bump(row.controls.revision) };
        row.privilege = { status, revision: bump(pv.revision), cinematic: false, retailInventory: false, heldFlags: status === "suspended" ? { enabled: true } : null };
        audit("rooftop-privilege", reason, row.privilege.revision, row.storeId);
        return ok({ changed: true, revision: row.privilege.revision, status });
      }
      if (p === "rooftop-families") {
        if (b.expectedRevision !== pv.revision) return fail(409, "stale revision: rooftop privilege changed");
        if (pv.status !== "granted") return fail(403, "not permitted: the rooftop is not granted");
        Object.assign(pv, { cinematic: b.cinematic === true, retailInventory: b.retailInventory === true, revision: bump(pv.revision) });
        audit("rooftop-families", reason, pv.revision, row.storeId);
        return ok({ changed: true, revision: pv.revision });
      }
      if (p === "rooftop-controls") {
        const cur = row.controls ?? { ...flags(), revision: "0" };
        if (b.platformRevision !== st.platform.revision || b.expectedRevision !== cur.revision) return fail(409, "stale revision: rooftop controls changed");
        const f = b.flags as RooftopFlags;
        for (const k of ROOFTOP_FLAG_KEYS) if (f[k] && !cur[k]) { const lock = rooftopFlagLock(st, row, k); if (lock) return fail(403, `not permitted: ${k}: ${lock}`); }
        row.controls = { ...f, revision: bump(cur.revision) };
        audit("rooftop-controls", reason, row.controls.revision, row.storeId);
        return ok({ changed: true, revision: row.controls.revision });
      }
    }
    if (p.startsWith("artwork-")) {
      const find = (id: unknown) => db.artwork.find((x) => x.assetId === id && x.assetKind === b.assetKind);
      const event = (id: string, action: string, related: string | null = null) => (db.events[id] ??= []).unshift({ action, relatedAssetId: related });
      const approve = (a: ArtworkItem, validUntil: string) => { a.approval = { state: "approved", decisionRevision: bump(a.approval.decisionRevision), policyRevision: String(b.policyRevision), reviewedAt: AT, validUntil }; };
      if (p === "artwork-approve" || p === "artwork-revoke") {
        const a = find(b.assetId);
        if (!a) return fail(422, "unknown artwork");
        if (b.expectedRevision !== a.approval.decisionRevision) return fail(409, "stale revision: approval changed");
        if (b.sha256 !== a.sha256) return fail(422, "digest does not match the stored artwork");
        if (p === "artwork-approve") {
          if (a.approval.state === "revoked") return fail(403, "not permitted: revoked artwork cannot be reapproved");
          approve(a, String(b.validUntil)); event(a.assetId, "approve");
        } else { a.approval = { ...a.approval, state: "revoked", decisionRevision: bump(a.approval.decisionRevision), reviewedAt: AT }; event(a.assetId, "revoke"); }
        return ok({ revision: a.approval.decisionRevision, state: a.approval.state });
      }
      if (p === "artwork-replace") {
        const o = find(b.oldId), n = find(b.newId);
        if (!o || !n) return fail(422, "unknown artwork");
        if (b.oldExpectedRevision !== o.approval.decisionRevision || b.newExpectedRevision !== n.approval.decisionRevision) return fail(409, "stale revision: approval changed");
        if (o.family !== n.family) return fail(422, "cross-family substitution refused");
        if (n.approval.state === "revoked") return fail(403, "not permitted: revoked artwork cannot be reapproved");
        o.approval = { ...o.approval, state: "rejected", decisionRevision: bump(o.approval.decisionRevision), reviewedAt: AT };
        approve(n, String(b.validUntil)); event(o.assetId, "replace", n.assetId); event(n.assetId, "replace", o.assetId);
        return ok({ revision: n.approval.decisionRevision });
      }
      if (p === "artwork-rollback") {
        const r = find(b.replacementId), pv = find(b.previousId);
        if (!r || !pv) return fail(422, "unknown artwork");
        if (pv.approval.state === "revoked") return fail(403, "not permitted: revoked artwork cannot be restored");
        if (!(db.events[r.assetId] ?? []).some((e) => e.action === "replace" && e.relatedAssetId === pv.assetId)) return fail(422, "no replacement to roll back");
        r.approval = { ...r.approval, state: "rejected", decisionRevision: bump(r.approval.decisionRevision), reviewedAt: AT };
        approve(pv, String(b.validUntil)); event(pv.assetId, "rollback", r.assetId);
        return ok({ revision: pv.approval.decisionRevision });
      }
    }
    return fail(422, "The request does not match the command.");
  };
}
