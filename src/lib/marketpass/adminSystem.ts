// Reads of the MarketPASS administration routes, as the contract in
// services/marketpass-media-storage/ADMIN-SYSTEM-CONTRACT.md describes them.
// Each parser checks the fields a screen acts on and returns null otherwise, so
// a malformed answer is never drawn. A null or absent figure stays "not
// recorded"; nothing here turns it into a number.

export const NOT_RECORDED = "Not recorded";

/** The eight registered MarketPASS layouts; pinned to marketpass-layout-registry-v1.json by a test. */
export const MARKETPASS_LAYOUTS = [
  { id: "01-overview", label: "Overview" },
  { id: "02-advisor", label: "Advisor Connect" },
  { id: "03-verified", label: "Verified Report" },
  { id: "04-scenic", label: "Scenic Showcase" },
  { id: "05-intelligence", label: "Intelligence Dashboard" },
  { id: "06-dashboard", label: "Detailed Dashboard" },
  { id: "07-dealership", label: "Dealership" },
  { id: "08-mountain", label: "Mountain History" },
] as const;

export const CONDITIONS = ["new", "used", "cpo"] as const;
export type Condition = (typeof CONDITIONS)[number];
export const CONDITION_LABEL: Record<Condition, string> = { new: "New", used: "Used", cpo: "Certified pre-owned" };

export const MODE_KEYS = ["newMode", "usedMode", "cpoMode", "seasonMode"] as const;
export type ModeKey = (typeof MODE_KEYS)[number];
export const FLAG_KEYS = ["newEligible", "usedEligible", "cpoEligible"] as const;
export type FlagKey = (typeof FLAG_KEYS)[number];
export const SETTING_LABEL: Record<ModeKey | FlagKey, string> = {
  newMode: "New vehicle imagery", usedMode: "Used vehicle imagery", cpoMode: "Certified pre-owned imagery", seasonMode: "Season",
  newEligible: "New vehicle artwork", usedEligible: "Used vehicle artwork", cpoEligible: "Certified pre-owned artwork",
};
export const MODE_VALUE_LABEL: Record<string, string> = {
  original: "Original photography", factory: "Approved factory imagery", "actual-enhanced": "Enhanced actual photo",
  representative: "Representative imagery (never used for used or CPO)", intelligent: "Intelligent selection (no longer permitted)",
  "year-round": "Year-round scenery", automatic: "Season follows the rooftop climate",
};
// Used and certified pre-owned vehicles are shown by their own photographs or not at all.
export const MODE_OPTIONS: Record<ModeKey, readonly string[]> = {
  newMode: ["original", "factory"], usedMode: ["original", "actual-enhanced"], cpoMode: ["original", "actual-enhanced"], seasonMode: ["year-round", "automatic"],
};
export const CONDITION_KEYS: Record<Condition, { mode: ModeKey; flag: FlagKey }> = {
  new: { mode: "newMode", flag: "newEligible" }, used: { mode: "usedMode", flag: "usedEligible" }, cpo: { mode: "cpoMode", flag: "cpoEligible" },
};
export const valueLabel = (v: string | boolean | null): string =>
  v === null ? "Inherit" : typeof v === "boolean" ? (v ? "Eligible" : "Not eligible") : MODE_VALUE_LABEL[v] ?? v;

export type Source = "rooftop" | "group" | "platform";
export const SOURCE_LABEL: Record<Source, string> = { rooftop: "This rooftop", group: "Dealer group", platform: "Platform default" };
export const LIMIT_LABEL: Record<string, string> = {
  "platform-off": "The platform switch for imagery is off.",
  "rooftop-off": "Imagery is switched off for this rooftop.",
  "store-not-subscribed": "This store is not active and subscribed.",
  "condition-not-eligible": "This vehicle condition is not eligible.",
  "delivery-closed": "Customer delivery is locked in this build.",
  "not-granted": "The Super Admin has not granted this rooftop what it needs.",
  "representative-never": "Representative imagery is never used for used or certified pre-owned vehicles.",
};

export type SettingsDocument = Record<ModeKey, string | null> & Record<FlagKey, boolean | null>;

export interface ScopeStore { storeId: string; name: string; status: string; subscriptionStatus: string; canEdit: boolean }
export interface ScopeGroup { tenantId: string; groupId: string; name: string; canRead: boolean; canEdit: boolean; stores: ScopeStore[] }
export interface MediaScope { superAdmin: boolean; groups: ScopeGroup[] }

export interface HistoryEntry { level: "group" | "rooftop" | "rooftop-studio"; revision: string; actorId: string | null; reason: string; at: string; before: SettingsDocument | null; after: SettingsDocument }
export interface StoreSettings {
  tenantId: string; storeId: string; storeName: string; canEdit: boolean; saved: boolean; revision: string; override: SettingsDocument;
  settings: Record<ModeKey, { value: string; source: Source; effective: string; limitedBy: string[] }>;
  eligibility: Record<Condition, { eligible: boolean; source: Source }>;
  platform: { conditions: Record<Condition, boolean>; delivery: boolean };
  rooftopGrants: null | { enabled: boolean; usedEnhancement: boolean; cpo: boolean; preparation: boolean; geographic: boolean; seasonal: boolean };
  history: HistoryEntry[];
}
export interface GroupSettings {
  tenantId: string; saved: boolean; revision: string; canEdit: boolean; document: SettingsDocument;
  platform: { defaults: Record<ModeKey, string>; conditions: Record<Condition, boolean> };
  history: HistoryEntry[];
}

export interface LayoutRecord { recorded: boolean; revision: string; layouts: string[] | null; updatedBy?: string | null; updatedAt?: string | null }
export interface ArtworkControls {
  policy: { revision: string; emergencyShutdown: boolean; channels: string[]; conditions: Record<Condition, boolean>; defaults: Record<ModeKey, string> };
  controls: { revision: string; enabled: boolean; preparation: boolean; paidGeneration: boolean; delivery: boolean; locks: { paidGeneration: boolean; delivery: boolean } };
  layouts: Record<Condition, LayoutRecord>;
  modes: Record<ModeKey, string[]>;
}
export interface ScopeAssignment { id: string; tenantId: string; userId: string; scope: "group" | "store"; storeId: string | null; grantedBy: string; grantedAt: string; reason: string; revokedBy: string | null; revokedAt: string | null; revokedReason: string | null }
export interface ScopeMember { tenantId: string; userId: string; role: string; groupWide: boolean }
export interface ScopeAssignments { assignments: ScopeAssignment[]; members: ScopeMember[] }

export interface DeliveryApproval { id: string; layouts: string[]; approvedBy: string; approvedAt: string; reason: string; revokedBy: string | null; revokedAt: string | null; revokedReason: string | null }
export interface DeliveryCandidate { tenantId: string; storeId: string; vin: string; renditionId: string; compositionSha: string; objectSha: string; vehicleSha: string; backgroundSha: string; compositionCode: string; revoked: boolean; approvals: DeliveryApproval[] }

export interface PhotoDecision { decision: string; decidedBy: string; decidedAt: string; evidenceRef: string }
export interface Photograph {
  id: string; tenantId: string; storeId: string; stayId: string; vin: string; sha256: string; mimeType: string; byteCount: number; width: number; height: number;
  sourceRef: string; rightsEvidenceRef: string; intakeBy: string; intakeAt: string; status: "pending" | "approved" | "rejected" | "revoked"; eligible: boolean; decisions: PhotoDecision[];
}
export interface Stay { stayId: string; tenantId: string; storeId: string; storeName: string; vin: string; condition: string }
export interface Photographs { stays: Stay[]; photographs: Photograph[] }

export interface Verification { verdict: string; verifiedBy: string; verifiedAt: string; evidenceRef: string; seen: { calibration: boolean; width: number | null; height: number | null } }
export interface CalibrationDigest {
  sha256: string; basis: string; calibration: boolean; width: number | null; height: number | null; recordedVia: string | null; recordedAt: string; recordedBy: "database" | "person";
  flaggedBy: string | null; flaggedAt: string | null; flagReason: string | null; standing: "verified" | "unverified" | "disagrees"; verifications: Verification[];
}
export interface CameraEvidence { status: string; evidenceRef: string; evidenceSha256: string; recordedBy: string; recordedAt: string; geometryEditedBy: string | null; verifiedBy: string | null; verifiedAt: string | null }
export interface CalibrationCamera { profile: string; revision: string; calibration: string; geometryFingerprint: string | null; calibrationFingerprint: string | null; evidence: CameraEvidence | null }
export interface Calibration { digests: CalibrationDigest[]; cameras: CalibrationCamera[] }

export interface ReviewQueue { digests: Array<{ sha256: string; basis: string; recordedAt: string }>; photographs: Array<{ id: string; sha256: string; mimeType: string; intakeAt: string }> }

export interface ApprovalEvent { at: string; kind: string; action: string; subject: string; tenantId: string | null; actorId: string | null; note: string | null }

export interface GenerationJob {
  id: string; oem: string; provider: string; model: string; state: string; attempt: number; createdAt: string; lastError: string | null; resultSha256: string | null; authorizationId: string | null;
  estimateCents: number | null; reservedCents: number | null; actualCents: number | null; providerCharge: null | { cents: number; chargeId: string; recordedAt: string };
  events: Array<{ kind: string; actor: string | null; at: string }>;
}
export interface GenerationHistory {
  asOf: string; control: { mode: string | null; emergencyStop: boolean | null }; jobsByState: Record<string, number>; jobCount: number; jobs: GenerationJob[];
  authorizations: Array<{ id: string; status: string; oems: string[]; maxJobs: number; usedJobs: number; maxTotalCents: number; reservedCents: number; settledCents: number; createdAt: string; expiresAt: string; reason: string | null; approval: null | { mode: string; approvedBy: string; approvedAt: string } }>;
  budgets: Array<{ periodStart: string; capCents: number; reservedCents: number; settledCents: number; frozen: boolean }>;
  rooftopMediaBudgets: Array<{ tenantId: string; storeId: string; periodStart: string; capCents: number; reservedCents: number; settledCents: number; enabled: boolean; frozen: boolean }>;
  perRooftopGenerationCost: { recorded: boolean; reason?: string };
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string";
const nstr = (v: unknown) => v === null || str(v);
const flag = (v: unknown): v is boolean => typeof v === "boolean";
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const nnum = (v: unknown) => v === null || num(v);
const list = (v: unknown, item: (x: Obj) => boolean) => Array.isArray(v) && v.every((x) => obj(x) && item(x));
const strs = (v: unknown) => Array.isArray(v) && v.every(str);
const has = (o: Obj, keys: string[], test: (v: unknown) => boolean) => keys.every((k) => test(o[k]));
const conditions = (v: unknown) => obj(v) && CONDITIONS.every((c) => flag(v[c]));
const modes = (v: unknown, test: (x: unknown) => boolean) => obj(v) && MODE_KEYS.every((k) => test(v[k]));
const source = (v: unknown) => v === "rooftop" || v === "group" || v === "platform";
const document = (v: unknown) => obj(v) && MODE_KEYS.every((k) => nstr(v[k])) && FLAG_KEYS.every((k) => v[k] === null || flag(v[k]));
const history = (v: unknown) => list(v, (h) => str(h.level) && str(h.revision) && nstr(h.actorId) && str(h.reason) && str(h.at) && (h.before === null || document(h.before)) && document(h.after));
const parser = <T,>(test: (o: Obj) => boolean) => (raw: unknown): T | null => (obj(raw) && test(raw) ? (raw as unknown as T) : null);

export const parseScope = parser<MediaScope>((o) => flag(o.superAdmin) && list(o.groups, (g) => has(g, ["tenantId", "groupId", "name"], str) && has(g, ["canRead", "canEdit"], flag) &&
  list(g.stores, (s) => has(s, ["storeId", "name", "status", "subscriptionStatus"], str) && flag(s.canEdit))));

export const parseStoreSettings = parser<StoreSettings>((o) => has(o, ["tenantId", "storeId", "storeName", "revision"], str) && has(o, ["canEdit", "saved"], flag) && document(o.override) &&
  modes(o.settings, (s) => obj(s) && str(s.value) && str(s.effective) && source(s.source) && strs(s.limitedBy)) &&
  obj(o.eligibility) && CONDITIONS.every((c) => { const e = (o.eligibility as Obj)[c]; return obj(e) && flag(e.eligible) && source(e.source); }) &&
  obj(o.platform) && conditions(o.platform.conditions) && flag(o.platform.delivery) &&
  (o.rooftopGrants === null || (obj(o.rooftopGrants) && has(o.rooftopGrants, ["enabled", "usedEnhancement", "cpo", "preparation", "geographic", "seasonal"], flag))) && history(o.history));

export const parseGroupSettings = parser<GroupSettings>((o) => has(o, ["tenantId", "revision"], str) && has(o, ["saved", "canEdit"], flag) && document(o.document) &&
  obj(o.platform) && conditions(o.platform.conditions) && modes(o.platform.defaults, str) && history(o.history));

export const parseArtworkControls = parser<ArtworkControls>((o) => {
  const y = o.policy, g = o.controls, l = o.layouts, m = o.modes;
  return obj(y) && str(y.revision) && flag(y.emergencyShutdown) && strs(y.channels) && conditions(y.conditions) && modes(y.defaults, str) &&
    obj(g) && str(g.revision) && has(g, ["enabled", "preparation", "paidGeneration", "delivery"], flag) &&
    obj(l) && CONDITIONS.every((c) => { const x = l[c]; return obj(x) && flag(x.recorded) && str(x.revision) && (x.layouts === null || strs(x.layouts)); }) &&
    modes(m, strs);
});

export const parseScopeAssignments = parser<ScopeAssignments>((o) =>
  list(o.assignments, (a) => has(a, ["id", "tenantId", "userId", "grantedBy", "grantedAt", "reason"], str) && (a.scope === "group" || a.scope === "store") && has(a, ["storeId", "revokedBy", "revokedAt", "revokedReason"], nstr)) &&
  list(o.members, (m) => has(m, ["tenantId", "userId", "role"], str) && flag(m.groupWide)));

export const parseDeliveryCandidates = (raw: unknown): DeliveryCandidate[] | null =>
  list(raw, (c) => has(c, ["tenantId", "storeId", "vin", "renditionId", "compositionSha", "objectSha", "vehicleSha", "backgroundSha", "compositionCode"], str) && flag(c.revoked) &&
    list(c.approvals, (a) => has(a, ["id", "approvedBy", "approvedAt", "reason"], str) && strs(a.layouts) && has(a, ["revokedBy", "revokedAt", "revokedReason"], nstr)))
    ? (raw as DeliveryCandidate[]) : null;

export const parsePhotographs = parser<Photographs>((o) =>
  list(o.stays, (s) => has(s, ["stayId", "tenantId", "storeId", "storeName", "vin", "condition"], str)) &&
  list(o.photographs, (p) => has(p, ["id", "tenantId", "storeId", "stayId", "vin", "sha256", "mimeType", "sourceRef", "rightsEvidenceRef", "intakeBy", "intakeAt"], str) &&
    has(p, ["byteCount", "width", "height"], num) && ["pending", "approved", "rejected", "revoked"].includes(p.status as string) && flag(p.eligible) &&
    list(p.decisions, (d) => has(d, ["decision", "decidedBy", "decidedAt", "evidenceRef"], str))));

export const parseCalibration = parser<Calibration>((o) =>
  list(o.digests, (d) => has(d, ["sha256", "basis", "recordedAt"], str) && flag(d.calibration) && nnum(d.width) && nnum(d.height) && ["verified", "unverified", "disagrees"].includes(d.standing as string) &&
    has(d, ["flaggedBy", "flaggedAt", "flagReason"], nstr) && list(d.verifications, (v) => has(v, ["verdict", "verifiedBy", "verifiedAt", "evidenceRef"], str) && obj(v.seen))) &&
  list(o.cameras, (c) => has(c, ["profile", "revision", "calibration"], str) && has(c, ["geometryFingerprint", "calibrationFingerprint"], nstr) &&
    (c.evidence === null || (obj(c.evidence) && has(c.evidence, ["status", "evidenceRef", "evidenceSha256", "recordedBy", "recordedAt"], str) && has(c.evidence, ["geometryEditedBy", "verifiedBy", "verifiedAt"], nstr)))));

export const parseReviewQueue = parser<ReviewQueue>((o) =>
  list(o.digests, (d) => has(d, ["sha256", "basis", "recordedAt"], str)) && list(o.photographs, (p) => has(p, ["id", "sha256", "mimeType", "intakeAt"], str)));

export const parseApprovalHistory = (raw: unknown): ApprovalEvent[] | null =>
  list(raw, (e) => has(e, ["at", "kind", "action", "subject"], str) && has(e, ["tenantId", "actorId", "note"], nstr)) ? (raw as ApprovalEvent[]) : null;

export const parseGenerationHistory = parser<GenerationHistory>((o) => str(o.asOf) && obj(o.control) && obj(o.jobsByState) && num(o.jobCount) &&
  list(o.jobs, (j) => has(j, ["id", "oem", "provider", "model", "state", "createdAt"], str) && has(j, ["estimateCents", "reservedCents", "actualCents"], nnum) &&
    (j.providerCharge === null || (obj(j.providerCharge) && num(j.providerCharge.cents))) && Array.isArray(j.events)) &&
  list(o.authorizations, (a) => has(a, ["id", "status", "createdAt", "expiresAt"], str) && strs(a.oems) && (a.approval === null || obj(a.approval))) &&
  list(o.budgets, (b) => str(b.periodStart) && has(b, ["capCents", "reservedCents", "settledCents"], nnum)) &&
  list(o.rooftopMediaBudgets, (b) => has(b, ["tenantId", "storeId", "periodStart"], str) && has(b, ["capCents", "reservedCents", "settledCents"], nnum)) &&
  obj(o.perRooftopGenerationCost) && flag(o.perRooftopGenerationCost.recorded));

/** Cents as dollars. An absent figure is "Not recorded", never zero. */
export const money = (cents: number | null | undefined): string =>
  typeof cents === "number" ? (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" }) : NOT_RECORDED;
export const when = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : NOT_RECORDED);
export const shortId = (v: string): string => (v.length > 13 ? `${v.slice(0, 8)}…` : v);
/** An account, by the ends of its id: no name is stored. */
export const accountId = (v: string): string => (v.length > 13 ? `${v.slice(0, 8)}…${v.slice(-4)}` : v);
export const sha256Hex = async (bytes: ArrayBuffer): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
