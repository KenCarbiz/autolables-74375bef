import type { CompositionCatalogEntry } from "./studioDocument";

// Super Admin Image Intelligence Command Center model. The four reads are
// server projections (mp_admin_command_center, mp_admin_rooftops,
// mp_admin_artwork_library, mp_admin_image_diagnostics); this module only
// validates their shape and derives display facts. A value the server sends as
// null is Unknown and is never rendered as zero or as success.

export const DIAGNOSTIC_STATUSES = ["Configured", "Authorized", "Artwork approved", "Ready", "Delivering", "Restricted", "Failed", "Unknown"] as const;
export type DiagnosticStatus = (typeof DIAGNOSTIC_STATUSES)[number];
export const LIBRARY_KINDS = [
  ["oem-background", "OEM background"],
  ["vehicle-master", "Vehicle master"],
  ["transparent-vehicle-layer", "Transparent vehicle layer"],
  ["finished-composition", "Finished composition"],
  ["regional-seasonal-variant", "Regional or seasonal variant"],
] as const;
export type LibraryKind = (typeof LIBRARY_KINDS)[number][0];
export type ApprovalState = "approved" | "expired" | "rejected" | "revoked" | "conflict" | "unreviewed";
export type Family = "cinematic" | "retail-inventory";
export const FAMILY_LABEL: Record<Family, string> = { cinematic: "Cinematic", "retail-inventory": "Retail inventory" };

export interface PlatformFlags { enabled: boolean; preparation: boolean; paid_generation: boolean; delivery: boolean }
export interface CommandCenterState {
  asOf: string;
  platform: { revision: string; enabled: boolean; preparation: boolean; paidGeneration: boolean; delivery: boolean; locks: { paidGeneration: boolean; delivery: boolean } };
  policy: {
    revision: string; emergencyShutdown: boolean; channels: string[];
    conditions: { new: boolean; used: boolean; cpo: boolean };
    defaults: { newMode: string; usedMode: string; cpoMode: string; seasonMode: string };
  };
  families: Array<{ family: Family; label: string }>;
  channels: Array<{ channel: string; family: Family; label: string }>;
  publicationGate: string;
  recentAudit: Array<{ scope: string; subject: string | null; storeId: string | null; revision: string | null; reason: string; at: string }>;
}

export const ROOFTOP_FLAG_KEYS = ["enabled", "preparation", "paid_generation", "geographic", "seasonal", "marketpass", "customer_room", "website_inventory",
  "inventory_feed", "my_domain_inventory", "marketing", "used_enhancement", "representative_used", "cpo"] as const;
export type RooftopFlagKey = (typeof ROOFTOP_FLAG_KEYS)[number];
export type RooftopFlags = Record<RooftopFlagKey, boolean>;

export interface RooftopRow {
  tenantId: string; storeId: string; name: string; oem: string | null;
  storeStatus: string; subscriptionStatus: string; entitlementStatus: string | null;
  climate: { status: "verified" | "unverified"; region: string | null; timezone: string | null; stateCode: string | null; season: string | null; revision: string | null; verifiedAt: string | null; evidenceSource: string | null };
  privilege: { status: "none" | "granted" | "suspended" | "revoked"; revision: string; cinematic: boolean; retailInventory: boolean; heldFlags: Record<string, boolean> | null };
  controls: (RooftopFlags & { revision: string }) | null;
  platformRevision: string;
  allowedChannels: string[];
  activeInventory: number | null; verifiedCoverage: number | null; missingArtwork: number | null; pendingApprovals: number | null; activeDelivery: number | null;
  conflicts: string[];
  lastVerifiedAt: string | null;
}

export interface ArtworkItem {
  assetKind: "master" | "background" | "rendition"; assetId: string; tenantId: string; libraryKind: LibraryKind; family: Family | null; sha256: string;
  approval: { state: ApprovalState; decisionRevision: string; policyRevision: string | null; reviewedAt: string | null; validUntil: string | null };
  detail: Record<string, unknown>;
}
export interface ArtworkDetail extends ArtworkItem {
  decisions: Array<{ revision: string; decision: string; sha256: string; policyRevision: string; reviewerId: string; reviewedAt: string; validUntil: string | null; evidence: string }>;
  events: Array<{ action: string; sha256: string; policyRevision: string; decisionRevision: string; relatedAssetId: string | null; actorId: string; reason: string; at: string }>;
  derived: Array<{ assetId: string; sha256: string; channel: string; profile: string }>;
}

export interface DiagnosticsRow {
  tenantId: string; storeId: string; name: string; status: DiagnosticStatus;
  missingImages: number | null; failedAssignments: number | null; rejectedAssets: number | null; storageIntegrityProblems: number | null;
  generationCostCents: string | null; quarantinedResults: number | null; subscriptionRestricted: boolean;
}
export interface Diagnostics {
  asOf: string; emergencyShutdown: boolean; publicationGate: string;
  rooftops: DiagnosticsRow[];
  totals: { missingImages: number | null; failedAssignments: number | null; rejectedAssets: number | null; storageIntegrityProblems: number | null;
    generationCostCents: string | null; quarantinedResults: number | null; subscriptionRestrictions: number | null };
}

export interface CameraGeometry { vehicleYawDeg: number; cameraHeightM: number; lensMm: number; steeringDeg: number }
export interface CameraProfile {
  id: string; family: Family; wheels: "straight" | "turned"; label: string; calibration: "pending-spec" | "calibrated";
  geometry: CameraGeometry | null; specRef: string | null; revision: string; updatedAt: string | null;
  calibrationFingerprint?: string | null;
}
export interface DeviceProfileRow { id: string; family: Family; width: number; height: number; sourceRevision: string }
export interface CompositionProgram {
  contractRevision: string; program: string;
  compositions: CompositionCatalogEntry[]; cameraProfiles: CameraProfile[]; deviceProfiles: DeviceProfileRow[];
  bindings: Record<string, number>; historicalDigests: number;
  recentAudit: Array<{ seq: number; kind: string; subject: string; revision: string; reason: string; at: string }>;
}

export interface CommandCenterData { state: CommandCenterState; rooftops: RooftopRow[]; artwork: ArtworkItem[]; diagnostics: Diagnostics; compositions: CompositionProgram | null }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REV = /^(0|[1-9][0-9]{0,18})$/;
const SHA = /^[a-f0-9]{64}$/;
const str = (v: unknown) => typeof v === "string";
const nstr = (v: unknown) => v === null || typeof v === "string";
const nnum = (v: unknown) => v === null || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0);
const bools = (o: Record<string, unknown>, keys: readonly string[]) => keys.every((k) => typeof o[k] === "boolean");

export function parseState(raw: unknown): CommandCenterState | null {
  if (!isObj(raw) || !isObj(raw.platform) || !isObj(raw.policy) || !Array.isArray(raw.families) || !Array.isArray(raw.channels) || !Array.isArray(raw.recentAudit)) return null;
  const g = raw.platform, y = raw.policy;
  if (!str(g.revision) || !REV.test(g.revision as string) || !bools(g, ["enabled", "preparation", "paidGeneration", "delivery"]) || !isObj(g.locks) || !bools(g.locks, ["paidGeneration", "delivery"])) return null;
  if (!str(y.revision) || !REV.test(y.revision as string) || typeof y.emergencyShutdown !== "boolean" || !Array.isArray(y.channels) || !y.channels.every(str)
    || !isObj(y.conditions) || !bools(y.conditions, ["new", "used", "cpo"]) || !isObj(y.defaults)) return null;
  if (!raw.channels.every((c) => isObj(c) && str(c.channel) && (c.family === "cinematic" || c.family === "retail-inventory") && str(c.label))) return null;
  return raw as unknown as CommandCenterState;
}

export function parseRooftops(raw: unknown): RooftopRow[] | null {
  if (!Array.isArray(raw)) return null;
  for (const r of raw) {
    if (!isObj(r) || !str(r.tenantId) || !UUID.test(r.tenantId as string) || !str(r.storeId) || !UUID.test(r.storeId as string) || !str(r.name) || !nstr(r.oem)) return null;
    if (!isObj(r.climate) || !(r.climate.status === "verified" || r.climate.status === "unverified") || !isObj(r.privilege) || !str(r.privilege.revision)) return null;
    if (!["none", "granted", "suspended", "revoked"].includes(r.privilege.status as string) || !Array.isArray(r.allowedChannels) || !Array.isArray(r.conflicts)) return null;
    if (!["activeInventory", "verifiedCoverage", "missingArtwork", "pendingApprovals", "activeDelivery"].every((k) => nnum(r[k]))) return null;
    if (r.controls !== null && (!isObj(r.controls) || !bools(r.controls, ROOFTOP_FLAG_KEYS) || !str(r.controls.revision))) return null;
  }
  return raw as RooftopRow[];
}

export function parseArtwork(raw: unknown): ArtworkItem[] | null {
  if (!Array.isArray(raw)) return null;
  const kinds = LIBRARY_KINDS.map(([k]) => k) as string[];
  for (const a of raw) {
    if (!isObj(a) || !["master", "background", "rendition"].includes(a.assetKind as string) || !str(a.assetId) || !UUID.test(a.assetId as string)) return null;
    if (!kinds.includes(a.libraryKind as string) || !str(a.sha256) || !SHA.test(a.sha256 as string) || !isObj(a.approval) || !isObj(a.detail)) return null;
    if (!["approved", "expired", "rejected", "revoked", "conflict", "unreviewed"].includes(a.approval.state as string)) return null;
  }
  return raw as ArtworkItem[];
}

export function parseArtworkDetail(raw: unknown): ArtworkDetail | null {
  if (!isObj(raw) || !parseArtwork([raw]) || !Array.isArray(raw.decisions) || !Array.isArray(raw.events) || !Array.isArray(raw.derived)) return null;
  return raw as unknown as ArtworkDetail;
}

export function parseDiagnostics(raw: unknown): Diagnostics | null {
  if (!isObj(raw) || !Array.isArray(raw.rooftops) || !isObj(raw.totals)) return null;
  for (const r of raw.rooftops) {
    if (!isObj(r) || !DIAGNOSTIC_STATUSES.includes(r.status as DiagnosticStatus) || !str(r.storeId) || !nstr(r.generationCostCents)) return null;
    if (!["missingImages", "failedAssignments", "rejectedAssets", "storageIntegrityProblems", "quarantinedResults"].every((k) => nnum(r[k]))) return null;
  }
  return raw as unknown as Diagnostics;
}

export function parseCompositions(raw: unknown): CompositionProgram | null {
  if (!isObj(raw) || !str(raw.contractRevision) || !str(raw.program) || !Array.isArray(raw.compositions) || !Array.isArray(raw.cameraProfiles)
    || !Array.isArray(raw.deviceProfiles) || !isObj(raw.bindings) || !nnum(raw.historicalDigests) || raw.historicalDigests === null || !Array.isArray(raw.recentAudit)) return null;
  const family = (v: unknown) => v === "cinematic" || v === "retail-inventory";
  const strs = (v: unknown) => Array.isArray(v) && v.every(str);
  const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  if (!raw.compositions.every((c) => isObj(c) && str(c.code) && /^(MP|RI)-0[1-4]$/.test(c.code as string) && family(c.family) && str(c.label) && nstr(c.scene) && nstr(c.anchor)
    && ["straight-on", "angled"].includes(c.buildingAngle as string) && str(c.cameraProfile) && ["straight", "turned"].includes(c.wheels as string)
    && ["pending-spec", "calibrated"].includes(c.calibration as string) && strs(c.requirements) && typeof c.enabled === "boolean" && str(c.revision) && REV.test(c.revision as string) && strs(c.deviceProfiles))) return null;
  if (!raw.cameraProfiles.every((k) => isObj(k) && str(k.id) && family(k.family) && ["straight", "turned"].includes(k.wheels as string) && str(k.label)
    && ["pending-spec", "calibrated"].includes(k.calibration as string) && str(k.revision) && REV.test(k.revision as string) && nstr(k.specRef) && nstr(k.updatedAt)
    && (k.calibrationFingerprint === undefined || k.calibrationFingerprint === null || (typeof k.calibrationFingerprint === "string" && SHA.test(k.calibrationFingerprint)))
    && (k.geometry === null || (isObj(k.geometry) && ["vehicleYawDeg", "cameraHeightM", "lensMm", "steeringDeg"].every((f) => finite((k.geometry as Record<string, unknown>)[f])))))) return null;
  if (!raw.deviceProfiles.every((d) => isObj(d) && str(d.id) && family(d.family) && Number.isSafeInteger(d.width) && Number.isSafeInteger(d.height) && str(d.sourceRevision))) return null;
  if (!Object.values(raw.bindings).every((n) => nnum(n) && n !== null)) return null;
  if (!raw.recentAudit.every((a) => isObj(a) && str(a.reason) && str(a.subject) && str(a.at))) return null;
  return raw as unknown as CompositionProgram;
}

export const CONFLICT_LABEL: Record<string, string> = {
  "stale-preferences": "Dealer preferences predate a control change",
  "controls-without-privilege": "Controls on without a granted privilege",
  "seasonal-without-verified-climate": "Seasonal on without a verified climate",
  "channel-not-globally-authorized": "Channel on that the platform policy does not authorize",
  "channel-without-family": "Channel on without its image family",
};

export const REGION_LABEL: Record<string, string> = {
  northeast: "Northeast", southeast: "Southeast", "florida-subtropical": "Florida subtropical", midwest: "Midwest", "great-plains": "Great Plains",
  mountain: "Mountain", "southwest-desert": "Southwest desert", "pacific-northwest": "Pacific Northwest", "california-coastal": "California coastal", unknown: "Unclassified",
};

export function formatCents(v: string | null): string | null {
  if (v === null || !/^\d{1,18}$/.test(v)) return null;
  const n = Number(v);
  return (n / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** Why a rooftop control cannot be turned on right now, or null when it can. Mirrors mp_admin_set_rooftop_controls. */
export function rooftopFlagLock(state: CommandCenterState, row: RooftopRow, key: RooftopFlagKey): string | null {
  if (key === "paid_generation") return "Locked in this build: paid generation cannot be turned on.";
  if (key === "marketing") return "Marketing channels are outside the governed image families.";
  if (state.policy.emergencyShutdown) return "Emergency shutdown is engaged.";
  if (row.privilege.status !== "granted") return row.privilege.status === "none" ? "Grant the rooftop first." : `Rooftop privilege is ${row.privilege.status}.`;
  const ch = state.policy.channels;
  if ((key === "marketpass" || key === "customer_room") && !row.privilege.cinematic) return "Enable the cinematic family first.";
  if ((key === "website_inventory" || key === "inventory_feed" || key === "my_domain_inventory") && !row.privilege.retailInventory) return "Enable the retail inventory family first.";
  const global: Partial<Record<RooftopFlagKey, boolean>> = {
    marketpass: ch.includes("marketpass"), customer_room: ch.includes("customer-room"), website_inventory: ch.includes("website-vdp") || ch.includes("website-srp"),
    inventory_feed: ch.includes("inventory-feed"), my_domain_inventory: ch.includes("my-domain-inventory"),
  };
  if (global[key] === false) return "The platform channel policy does not authorize this channel.";
  if (["marketpass", "customer_room", "website_inventory", "inventory_feed", "my_domain_inventory"].includes(key) && !state.platform.delivery)
    return "Requires platform delivery authorization, which is locked in this build.";
  if (key === "cpo" && !state.policy.conditions.cpo) return "The platform condition policy does not authorize CPO.";
  if ((key === "used_enhancement" || key === "representative_used") && !state.policy.conditions.used) return "The platform condition policy does not authorize used vehicles.";
  return null;
}

export const ROOFTOP_FLAG_LABEL: Record<RooftopFlagKey, string> = {
  enabled: "Imagery enabled", preparation: "Preparation", paid_generation: "Paid generation", geographic: "Geographic intelligence", seasonal: "Seasonal backgrounds",
  marketpass: "MarketPASS", customer_room: "Customer Room", website_inventory: "Website inventory (VDP/SRP)", inventory_feed: "Authorized inventory feeds",
  my_domain_inventory: "My Domain inventory", marketing: "Marketing channels", used_enhancement: "Used: enhanced actual photo", representative_used: "Used: representative imagery", cpo: "Certified pre-owned",
};
