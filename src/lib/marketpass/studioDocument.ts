// Dealer Image Studio document: the persisted preference document read from
// mp_dealer_image_studio and saved through mp_dealer_image_studio_save. The
// server limits are the only source of what a control may be set to; this
// module validates the read, compares drafts and explains each lock. The server
// re-validates every field on save, so nothing here grants anything.

export type NewMode = "original" | "factory";
export type UsedMode = "original" | "actual-enhanced" | "representative" | "intelligent";
export type SeasonSelection = "year-round" | "default" | "manual";
export type Season = "spring" | "summer" | "fall" | "winter";
export type Signage = "none" | "dealer-name" | "dealer-logo";
export type FacadeStyle = "default" | "straight-on" | "angled";
export interface FacadePreferences { marketpass: FacadeStyle; retailInventory: FacadeStyle }
export const DEFAULT_FACADES: FacadePreferences = { marketpass: "default", retailInventory: "default" };
const FACADE_STYLES = ["default", "straight-on", "angled"] as const;
export interface CompositionPreferences { marketpass: string; retailInventory: string }
export const DEFAULT_COMPOSITIONS: CompositionPreferences = { marketpass: "default", retailInventory: "default" };
export type CompositionFamily = "cinematic" | "retail-inventory";
export interface CompositionCatalogEntry {
  code: string; family: CompositionFamily; label: string; scene: string | null; anchor: string | null; buildingAngle: "straight-on" | "angled";
  cameraProfile: string; wheels: "straight" | "turned"; calibration: "pending-spec" | "calibrated"; requirements: string[]; enabled: boolean; revision: string; deviceProfiles: string[];
}
const COMPOSITION_CODE = /^(MP|RI)-0[1-4]$/;
const compositionCode = (v: unknown, family: "MP" | "RI") => typeof v === "string" && (v === "default" || (COMPOSITION_CODE.test(v) && v.startsWith(family)));

export interface VinOverride { stayId: string; vin: string; channel: string; choice: "original" | "artwork"; renditionId: string | null }
export interface StudioDocument {
  newMode: NewMode; usedMode: UsedMode; cpoMode: UsedMode; channels: string[];
  families: { cinematic: boolean; retailInventory: boolean };
  season: { selection: SeasonSelection; manualSeason: Season | null };
  branding: { signage: Signage; showroomUltrawide: boolean };
  // Optional during rollout to older document servers; new saves persist both.
  facades?: FacadePreferences;
  compositions?: CompositionPreferences;
  vinOverrides: VinOverride[];
}
export interface StudioLimits {
  base: boolean;
  restrictions: Array<{ code: string; message: string }>;
  families: { cinematic: boolean; retailInventory: boolean };
  channels: string[]; newModes: NewMode[]; usedModes: UsedMode[]; cpoModes: UsedMode[];
  seasonSelections: SeasonSelection[]; manualSeasons: Season[]; signage: Signage[]; showroomUltrawide: boolean; vinOverrides: boolean;
  facades?: { marketpass: FacadeStyle[]; retailInventory: FacadeStyle[] };
  compositions?: { marketpass: string[]; retailInventory: string[] };
  compositionCatalog?: CompositionCatalogEntry[];
  climate: { verified: boolean; region: string | null; timezone: string | null; stateCode: string | null; season: string; revision: string | null; verifiedAt: string | null };
  revisions: { platform: string; policy: string; rooftop: string | null; privilege: string | null };
}
export interface StudioRead {
  tenantId: string; storeId: string; storeName: string | null; role: string | null; canEdit: boolean; saved: boolean; revision: string; current: boolean | null;
  document: StudioDocument; limits: StudioLimits;
  inventory: Array<{ stayId: string; vin: string; condition: "new" | "used" | "cpo"; artwork: Array<{ renditionId: string; channel: string; profile: string; family: string | null }> }>;
}
export interface StudioHistoryEntry { revision: string; actorId: string; reason: string; at: string; document: StudioDocument }

export const DEFAULT_DOCUMENT: StudioDocument = {
  newMode: "original", usedMode: "original", cpoMode: "original", channels: [],
  families: { cinematic: false, retailInventory: false },
  season: { selection: "year-round", manualSeason: null },
  branding: { signage: "none", showroomUltrawide: false },
  facades: { ...DEFAULT_FACADES },
  compositions: { ...DEFAULT_COMPOSITIONS },
  vinOverrides: [],
};

export const CINEMATIC_CHANNELS = [["marketpass", "MarketPASS"], ["customer-room", "Customer Room"]] as const;
export const RETAIL_CHANNELS = [
  ["autolabels-inventory", "AutoLabels inventory"], ["autofilm-inventory", "AutoFilm inventory"], ["my-domain-inventory", "My Domain inventory"],
  ["website-vdp", "Website vehicle detail (VDP)"], ["website-srp", "Website search results (SRP)"], ["inventory-feed", "Authorized inventory feeds"],
] as const;
export const CHANNEL_LABEL: Record<string, string> = Object.fromEntries([...CINEMATIC_CHANNELS, ...RETAIL_CHANNELS]);
export const channelFamily = (c: string): "cinematic" | "retail-inventory" | null =>
  CINEMATIC_CHANNELS.some(([id]) => id === c) ? "cinematic" : RETAIL_CHANNELS.some(([id]) => id === c) ? "retail-inventory" : null;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REV = /^(0|[1-9][0-9]{0,18})$/;
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
const oneOf = <T extends string>(v: unknown, all: readonly T[]): v is T => typeof v === "string" && (all as readonly string[]).includes(v);
const USED: UsedMode[] = ["original", "actual-enhanced", "representative", "intelligent"];
const SEASONS: Season[] = ["spring", "summer", "fall", "winter"];
const strArr = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");

export function parseDocument(raw: unknown): StudioDocument | null {
  if (!isObj(raw) || !oneOf(raw.newMode, ["original", "factory"]) || !oneOf(raw.usedMode, USED) || !oneOf(raw.cpoMode, USED) || !strArr(raw.channels)) return null;
  const f = raw.families, s = raw.season, b = raw.branding;
  if (!isObj(f) || typeof f.cinematic !== "boolean" || typeof f.retailInventory !== "boolean") return null;
  if (!isObj(s) || !oneOf(s.selection, ["year-round", "default", "manual"]) || !(s.manualSeason === null || oneOf(s.manualSeason, SEASONS))) return null;
  if (!isObj(b) || !oneOf(b.signage, ["none", "dealer-name", "dealer-logo"]) || typeof b.showroomUltrawide !== "boolean") return null;
  if (raw.facades !== undefined && (!isObj(raw.facades) || Object.keys(raw.facades).length !== 2
    || !oneOf(raw.facades.marketpass, FACADE_STYLES) || !oneOf(raw.facades.retailInventory, FACADE_STYLES))) return null;
  if (raw.compositions !== undefined && (!isObj(raw.compositions) || Object.keys(raw.compositions).length !== 2
    || !compositionCode(raw.compositions.marketpass, "MP") || !compositionCode(raw.compositions.retailInventory, "RI"))) return null;
  if (!Array.isArray(raw.vinOverrides) || !raw.vinOverrides.every((o) => isObj(o) && typeof o.stayId === "string" && UUID.test(o.stayId) && typeof o.vin === "string" && VIN.test(o.vin)
    && typeof o.channel === "string" && oneOf(o.choice, ["original", "artwork"]) && (o.renditionId === null || (typeof o.renditionId === "string" && UUID.test(o.renditionId))))) return null;
  return raw as unknown as StudioDocument;
}

function validCatalogEntry(e: unknown): boolean {
  if (!isObj(e) || typeof e.code !== "string" || !COMPOSITION_CODE.test(e.code) || !oneOf(e.family, ["cinematic", "retail-inventory"])) return false;
  if ((e.family === "cinematic") !== e.code.startsWith("MP")) return false;
  return typeof e.label === "string" && (e.scene === null || typeof e.scene === "string") && (e.anchor === null || typeof e.anchor === "string")
    && oneOf(e.buildingAngle, ["straight-on", "angled"]) && typeof e.cameraProfile === "string" && oneOf(e.wheels, ["straight", "turned"])
    && oneOf(e.calibration, ["pending-spec", "calibrated"]) && strArr(e.requirements) && typeof e.enabled === "boolean"
    && typeof e.revision === "string" && REV.test(e.revision) && strArr(e.deviceProfiles);
}

export function parseStudioRead(raw: unknown, storeId: string): StudioRead | null {
  if (!isObj(raw) || raw.storeId !== storeId || typeof raw.tenantId !== "string" || !UUID.test(raw.tenantId) || typeof raw.canEdit !== "boolean"
    || typeof raw.revision !== "string" || !REV.test(raw.revision) || typeof raw.saved !== "boolean") return null;
  if (!parseDocument(raw.document)) return null;
  const l = raw.limits;
  if (!isObj(l) || typeof l.base !== "boolean" || !Array.isArray(l.restrictions) || !isObj(l.families) || !strArr(l.channels) || !strArr(l.newModes) || !strArr(l.usedModes)
    || !strArr(l.cpoModes) || !strArr(l.seasonSelections) || !strArr(l.manualSeasons) || !strArr(l.signage) || typeof l.showroomUltrawide !== "boolean"
    || !isObj(l.climate) || typeof l.climate.verified !== "boolean" || !isObj(l.revisions)) return null;
  if (l.facades !== undefined && (!isObj(l.facades) || !Array.isArray(l.facades.marketpass) || !Array.isArray(l.facades.retailInventory)
    || !l.facades.marketpass.every((v) => oneOf(v, FACADE_STYLES)) || !l.facades.retailInventory.every((v) => oneOf(v, FACADE_STYLES))
    || !l.facades.marketpass.includes("default") || !l.facades.retailInventory.includes("default"))) return null;
  if (l.compositions !== undefined && (!isObj(l.compositions) || !Array.isArray(l.compositions.marketpass) || !Array.isArray(l.compositions.retailInventory)
    || !l.compositions.marketpass.every((c) => compositionCode(c, "MP")) || !l.compositions.retailInventory.every((c) => compositionCode(c, "RI"))
    || !l.compositions.marketpass.includes("default") || !l.compositions.retailInventory.includes("default"))) return null;
  if (l.compositionCatalog !== undefined && (!Array.isArray(l.compositionCatalog) || !l.compositionCatalog.every(validCatalogEntry))) return null;
  if (!Array.isArray(raw.inventory) || !raw.inventory.every((i) => isObj(i) && typeof i.stayId === "string" && UUID.test(i.stayId) && typeof i.vin === "string" && VIN.test(i.vin) && Array.isArray(i.artwork))) return null;
  return raw as unknown as StudioRead;
}

export const sameDocument = (a: StudioDocument, b: StudioDocument) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
function normalize(d: StudioDocument): StudioDocument {
  return {
    newMode: d.newMode, usedMode: d.usedMode, cpoMode: d.cpoMode, channels: [...d.channels].sort(),
    families: { cinematic: d.families.cinematic, retailInventory: d.families.retailInventory },
    season: { selection: d.season.selection, manualSeason: d.season.selection === "manual" ? d.season.manualSeason : null },
    branding: { signage: d.branding.signage, showroomUltrawide: d.branding.showroomUltrawide },
    facades: { marketpass: d.facades?.marketpass ?? "default", retailInventory: d.facades?.retailInventory ?? "default" },
    compositions: { marketpass: d.compositions?.marketpass ?? "default", retailInventory: d.compositions?.retailInventory ?? "default" },
    vinOverrides: [...d.vinOverrides].sort((x, y) => `${x.stayId}|${x.channel}`.localeCompare(`${y.stayId}|${y.channel}`))
      .map((o) => ({ stayId: o.stayId, vin: o.vin, channel: o.channel, choice: o.choice, renditionId: o.choice === "artwork" ? o.renditionId : null })),
  };
}

/** The changed top-level sections, for the save bar count. */
export function changedSections(a: StudioDocument, b: StudioDocument): string[] {
  const x = normalize(a), y = normalize(b);
  const changed = (Object.keys(x) as Array<keyof StudioDocument>).filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k]));
  return changed.includes("compositions") ? changed.filter((k) => k !== "facades") : changed;
}

/** Client-side check before Save; the server is still the authority. */
export function firstDraftError(d: StudioDocument): string | undefined {
  if (d.season.selection === "manual" && !d.season.manualSeason) return "choose a season for manual seasonal scenery";
  if (d.vinOverrides.some((o) => o.choice === "artwork" && !o.renditionId)) return "choose the approved artwork for each VIN override";
  for (const [surface, family] of [["marketpass", "cinematic"], ["retailInventory", "retail-inventory"]] as const) {
    const chosen = d.compositions?.[surface];
    if (chosen && chosen !== "default" && (!(surface === "marketpass" ? d.families.cinematic : d.families.retailInventory) || !d.channels.some((c) => channelFamily(c) === family)))
      return `turn on the ${family === "cinematic" ? "cinematic" : "retail"} family and choose one of its channels before choosing ${chosen}`;
  }
  return undefined;
}

/** The single sentence explaining why a control is locked, or null when it can be changed. */
export function lockReason(read: StudioRead, allowed: boolean): string | null {
  if (!read.canEdit) return "Read only: only dealer administrators can change Image Studio.";
  if (allowed) return null;
  const first = read.limits.restrictions.find((r) => r.code !== "delivery-closed");
  return first ? first.message : "Not granted by the Super Admin for this rooftop.";
}

/** The saved document with everything returned to original photography: the server still has to accept the save. */
export const restoredOriginal = (): StudioDocument => JSON.parse(JSON.stringify(DEFAULT_DOCUMENT)) as StudioDocument;

export const SEASON_LABEL: Record<Season, string> = { spring: "Spring", summer: "Summer", fall: "Fall", winter: "Winter (snow)" };

// Clean-start UI preflight. Preserve existing settings for review; never silently
// rewrite historical preferences. New unsafe selections stay held. Server and
// delivery authority remain independent and must enforce the same restrictions.
export const CUSTOMER_ROOM_HOLD = "Customer Room artwork is held until its separate native compositions are approved.";
export const USED_SOURCE_HOLD = "The new artwork program permits actual VIN photography only for used and CPO vehicles.";
export function cleanStartPreferenceIssue(draft: StudioDocument, saved: StudioDocument): string | undefined {
  if (draft.channels.includes("customer-room") && !saved.channels.includes("customer-room")) return CUSTOMER_ROOM_HOLD;
  for (const key of ["usedMode", "cpoMode"] as const) {
    if (draft[key] !== saved[key] && (draft[key] === "representative" || draft[key] === "intelligent")) return USED_SOURCE_HOLD;
  }
  for (const o of draft.vinOverrides) {
    if (o.channel === "customer-room" && o.choice === "artwork" && !saved.vinOverrides.some(s => s.stayId === o.stayId && s.vin === o.vin && s.channel === o.channel && s.choice === o.choice && s.renditionId === o.renditionId)) return CUSTOMER_ROOM_HOLD;
  }
  const mp = draft.compositions?.marketpass ?? "default";
  if (mp !== "default" && !draft.channels.includes("marketpass") &&
      (mp !== (saved.compositions?.marketpass ?? "default") || saved.channels.includes("marketpass"))) {
    return "Choose the MarketPASS channel before selecting a MarketPASS composition. Customer Room is not a substitute.";
  }
  return undefined;
}
