// Test-only answers for the administration routes, in the shapes ADMIN-SYSTEM-CONTRACT.md gives.
import type { AdminTransport } from "@/lib/marketpass/adminTransport";

export const A = "11111111-1111-4111-8111-111111111111";
export const S1 = "21111111-1111-4111-8111-111111111111";
export const S2 = "22222222-2222-4222-8222-222222222222";
export const U1 = "31111111-1111-4111-8111-111111111111";
export const U2 = "32222222-2222-4222-8222-222222222222";
export const ID = "41111111-1111-4111-8111-111111111111";
export const sha = (c: string) => c.repeat(64);
export const AT = "2027-01-02T10:00:00Z";
const P = "/api/marketpass/admin/";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export interface Fake { t: AdminTransport; posts: Array<{ path: string; body: Record<string, unknown> }>; gets: string[]; data: Record<string, unknown>; fail: { status: number; error: string; message: string } | "network" | null; readFail: number | null; result: unknown }

/** GETs answer from `data`; POSTs are recorded and answer `result`, or the configured refusal. */
export function fake(data: Record<string, unknown>): Fake {
  const f: Fake = { posts: [], gets: [], data, fail: null, readFail: null, result: { revision: "9" }, t: async (path, init) => {
    const p = path.replace(P, "");
    if (init.method === "POST") {
      f.posts.push({ path: p, body: JSON.parse(String(init.body)) });
      if (f.fail === "network") throw new TypeError("offline");
      return f.fail ? json(f.fail.status, { error: f.fail.error, message: f.fail.message }) : json(200, { ok: true, result: f.result });
    }
    f.gets.push(p);
    if (f.readFail) return json(f.readFail, { error: "forbidden", message: "not authorized" });
    return p in f.data ? json(200, { ok: true, result: f.data[p] }) : new Response(null, { status: 404 });
  } };
  return f;
}

export const SCOPE = { superAdmin: true, groups: [{ tenantId: A, groupId: ID, name: "Sample Group", canRead: true, canEdit: true, stores: [
  { storeId: S1, name: "Sample North", status: "active", subscriptionStatus: "subscribed", canEdit: true },
  { storeId: S2, name: "Sample South", status: "active", subscriptionStatus: "subscribed", canEdit: true }] }] };

export const ASSIGNMENTS = { assignments: [
  { id: ID, tenantId: A, userId: U1, scope: "store", storeId: S1, grantedBy: U2, grantedAt: AT, reason: "pilot", revokedBy: null, revokedAt: null, revokedReason: null }],
  members: [{ tenantId: A, userId: U1, role: "manager", groupWide: false }] };

export const CONTROLS = {
  policy: { revision: "4", emergencyShutdown: false, channels: ["marketpass"], conditions: { new: true, used: true, cpo: false }, defaults: { newMode: "original", usedMode: "original", cpoMode: "original", seasonMode: "year-round" } },
  controls: { revision: "2", enabled: true, preparation: true, paidGeneration: false, delivery: false, locks: { paidGeneration: true, delivery: true } },
  layouts: { new: { recorded: true, revision: "1", layouts: ["01-overview"] }, used: { recorded: true, revision: "3", layouts: [] }, cpo: { recorded: false, revision: "0", layouts: null } },
  modes: { newMode: ["original", "factory"], usedMode: ["original", "actual-enhanced"], cpoMode: ["original", "actual-enhanced"], seasonMode: ["year-round", "automatic"] },
};

const candidate = (over: Record<string, unknown>) => ({ tenantId: A, storeId: S1, vin: "TESTCAR12V4567890", renditionId: ID, compositionSha: sha("a"), objectSha: sha("b"), vehicleSha: sha("c"), backgroundSha: sha("d"), compositionCode: "MP-03", revoked: false, approvals: [], ...over });
export const CANDIDATES = [candidate({})];
export const APPROVED = [candidate({ approvals: [{ id: U2, layouts: ["01-overview"], approvedBy: U2, approvedAt: AT, reason: "ok", revokedBy: null, revokedAt: null, revokedReason: null }] })];
export const REVOKED = [candidate({ revoked: true })];

export const PHOTOS = { stays: [{ stayId: ID, tenantId: A, storeId: S1, storeName: "Sample North", vin: "TESTCAR12V4567890", condition: "used" }], photographs: [
  { id: U1, tenantId: A, storeId: S1, stayId: ID, vin: "TESTCAR12V4567890", sha256: sha("e"), mimeType: "image/jpeg", byteCount: 5000, width: 4032, height: 3024, sourceRef: "ticket", rightsEvidenceRef: "licence", intakeBy: U2, intakeAt: AT, status: "pending", eligible: false, decisions: [] }] };

export const calibration = (evidence: Record<string, unknown> | null, calibrated = "calibrated") => ({ digests: [
  { sha256: sha("f"), basis: "stored-object", calibration: false, width: null, height: null, recordedVia: "mp_media_objects", recordedAt: AT, recordedBy: "database", flaggedBy: null, flaggedAt: null, flagReason: null, standing: "unverified", verifications: [] }],
  cameras: [{ profile: "mp-locked-straight", revision: "2", calibration: calibrated, geometryFingerprint: sha("1"), calibrationFingerprint: sha("2"), evidence }] });
export const pendingEvidence = { status: "pending", evidenceRef: "sheet 7", evidenceSha256: sha("3"), recordedBy: U1, recordedAt: AT, geometryEditedBy: U1, verifiedBy: null, verifiedAt: null };

export const HISTORY = [{ at: AT, kind: "camera-evidence", action: "approved", subject: "mp-locked-straight r2", tenantId: null, actorId: null, note: null }];
export const GENERATION = { asOf: AT, control: { mode: "mock", emergencyStop: false }, jobsByState: { queued: 1 }, jobCount: 1, jobs: [
  { id: ID, oem: "infiniti", provider: "mock", model: "mock-1", state: "queued", attempt: 0, createdAt: AT, lastError: null, resultSha256: null, authorizationId: null, estimateCents: 4, reservedCents: 4, actualCents: null, providerCharge: null, events: [] }],
  authorizations: [], budgets: [], rooftopMediaBudgets: [], perRooftopGenerationCost: { recorded: false, reason: "The generation queue records no rooftop." } };

export const QUEUE = { digests: [{ sha256: sha("9"), basis: "oem-document", recordedAt: AT }], photographs: [{ id: U1, sha256: sha("e"), mimeType: "image/jpeg", intakeAt: AT }] };

const doc = (over: Record<string, unknown> = {}) => ({ newMode: null, usedMode: null, cpoMode: null, seasonMode: null, newEligible: null, usedEligible: null, cpoEligible: null, ...over });
const chosen = (value: string, source: string, effective = value, limitedBy: string[] = []) => ({ value, source, effective, limitedBy });
export const STORE = (over: Record<string, unknown> = {}) => ({ tenantId: A, storeId: S1, storeName: "Sample North", canEdit: true, saved: true, revision: "2",
  override: doc({ newMode: "factory" }),
  settings: { newMode: chosen("factory", "rooftop", "original", ["delivery-closed"]), usedMode: chosen("actual-enhanced", "group"), cpoMode: chosen("original", "platform"), seasonMode: chosen("year-round", "platform") },
  eligibility: { new: { eligible: true, source: "platform" }, used: { eligible: true, source: "group" }, cpo: { eligible: false, source: "platform" } },
  platform: { conditions: { new: true, used: true, cpo: false }, delivery: false },
  rooftopGrants: { enabled: true, usedEnhancement: false, cpo: false, preparation: true, geographic: true, seasonal: true },
  history: [{ level: "rooftop", revision: "2", actorId: null, reason: "set", at: AT, before: null, after: doc({ newMode: "factory" }) }], ...over });
export const GROUP = { tenantId: A, saved: true, revision: "1", canEdit: true, document: doc({ usedMode: "actual-enhanced" }),
  platform: { defaults: { newMode: "original", usedMode: "original", cpoMode: "original", seasonMode: "year-round" }, conditions: { new: true, used: true, cpo: false } }, history: [] };
