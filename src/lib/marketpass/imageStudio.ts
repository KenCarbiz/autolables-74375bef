// Dealer Image Studio model. The server projection
// (mp_image_studio_projection_candidate via the dealer-admin adapter) is the
// only source of facts; this module validates it and derives what each section
// may honestly say. Four states are kept apart on purpose:
//   configured  - the dealership's saved preference asks for it
//   authorized  - Super Admin platform + rooftop controls and the subscription allow it
//   approved    - reviewed artwork exists for it (only known per VIN head)
//   delivering  - customers are actually being shown it
// Nothing here grants anything; the server rechecks every read and write.

export const STUDIO_CHANNELS = [
  ["marketpass", "MarketPASS"],
  ["customer-room", "Customer Room"],
  ["website-vdp", "Website vehicle detail"],
  ["website-srp", "Website inventory results"],
  ["inventory-feed", "Inventory feed"],
  ["my-domain-inventory", "My Domain inventory"],
  ["website-marketing", "Website marketing"],
  ["my-domain-marketing", "My Domain marketing"],
  ["social", "Social media"],
] as const;
export type StudioChannel = (typeof STUDIO_CHANNELS)[number][0];
export const STUDIO_PROFILES = ["wide-16x9", "compact-4x3", "landscape-4x3", "landscape-3x2", "square-1x1", "ultrawide-3440x1440"] as const;
export type StudioProfile = (typeof STUDIO_PROFILES)[number];
export const PROFILE_LABEL: Record<StudioProfile, string> = {
  "wide-16x9": "Wide 16:9", "compact-4x3": "Compact 4:3", "landscape-4x3": "Landscape 4:3",
  "landscape-3x2": "Landscape 3:2", "square-1x1": "Square 1:1", "ultrawide-3440x1440": "Showroom ultrawide 43:18",
};
export type NewMode = "original" | "factory";
export type UsedMode = "original" | "actual-enhanced" | "representative" | "intelligent";
export type SeasonMode = "year-round" | "automatic";

export interface StudioProjection {
  tenant: string;
  role: string;
  store: { id: string; active: boolean; subscribed: boolean };
  platform: { revision: string; enabled: boolean; preparation: boolean; paidGeneration: boolean; delivery: boolean };
  rooftop: null | {
    revision: string; enabled: boolean; preparation: boolean; geographic: boolean; seasonal: boolean; marketpass: boolean;
    customerRoom: boolean; websiteInventory: boolean; inventoryFeed: boolean; myDomainInventory: boolean; marketing: boolean;
    usedEnhancement: boolean; representativeUsed: boolean; cpo: boolean;
  };
  preferences: null | {
    revision: string; platformRevision: string; rooftopRevision: string; current: boolean;
    newMode: NewMode; usedMode: UsedMode; cpoMode: UsedMode; seasonMode: SeasonMode; channels: StudioChannel[];
  };
  /** Verified rooftop climate. Absent until an authoritative geographic source exists. */
  climate?: null | { region: string; label: string; revision: string; timeZone: string; snowMonths: number[] };
  vinOverrides: Array<{
    stay: string; vin: string; condition: "new" | "used" | "cpo";
    heads: Array<{ channel: StudioChannel; profile: StudioProfile; revision: string; versionId: string; action: "assign" | "rollback" | "original" | "suppress" }>;
  }>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REV = /^(0|[1-9][0-9]{0,18})$/;
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const bools = (o: Record<string, unknown>, keys: string[]) => keys.every((k) => typeof o[k] === "boolean");
const channelIds = STUDIO_CHANNELS.map(([id]) => id) as string[];
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** Strict parse: anything unexpected yields null and the screen shows "unavailable", never a guess. */
export function parseStudioProjection(raw: unknown, storeId: string): StudioProjection | null {
  if (!isObj(raw) || !isUuid(storeId) || !isUuid(raw.tenant) || typeof raw.role !== "string") return null;
  const s = raw.store, g = raw.platform, r = raw.rooftop, p = raw.preferences, c = raw.climate;
  if (!isObj(s) || s.id !== storeId || !bools(s, ["active", "subscribed"])) return null;
  if (!isObj(g) || typeof g.revision !== "string" || !REV.test(g.revision) || !bools(g, ["enabled", "preparation", "paidGeneration", "delivery"])) return null;
  if (r !== null && (!isObj(r) || typeof r.revision !== "string" || !REV.test(r.revision) ||
    !bools(r, ["enabled", "preparation", "geographic", "seasonal", "marketpass", "customerRoom", "websiteInventory", "inventoryFeed", "myDomainInventory", "marketing", "usedEnhancement", "representativeUsed", "cpo"]))) return null;
  if (p !== null) {
    if (!isObj(p) || !["revision", "platformRevision", "rooftopRevision"].every((k) => typeof p[k] === "string" && REV.test(p[k] as string)) || typeof p.current !== "boolean") return null;
    if (!["original", "factory"].includes(p.newMode as string)) return null;
    for (const k of ["usedMode", "cpoMode"]) if (!["original", "actual-enhanced", "representative", "intelligent"].includes(p[k] as string)) return null;
    if (!["year-round", "automatic"].includes(p.seasonMode as string)) return null;
    if (!Array.isArray(p.channels) || !p.channels.every((x) => channelIds.includes(x as string)) || new Set(p.channels).size !== p.channels.length) return null;
  }
  if (c !== undefined && c !== null && (!isObj(c) || typeof c.region !== "string" || typeof c.label !== "string" || typeof c.revision !== "string" ||
    typeof c.timeZone !== "string" || !Array.isArray(c.snowMonths) || !c.snowMonths.every((m) => Number.isInteger(m) && (m as number) >= 1 && (m as number) <= 12))) return null;
  if (!Array.isArray(raw.vinOverrides) || raw.vinOverrides.length > 5000) return null;
  for (const o of raw.vinOverrides) {
    if (!isObj(o) || !isUuid(o.stay) || typeof o.vin !== "string" || !VIN.test(o.vin) || !["new", "used", "cpo"].includes(o.condition as string) || !Array.isArray(o.heads)) return null;
    for (const h of o.heads) {
      if (!isObj(h) || !channelIds.includes(h.channel as string) || !(STUDIO_PROFILES as readonly string[]).includes(h.profile as string) ||
        typeof h.revision !== "string" || !REV.test(h.revision) || !isUuid(h.versionId) || !["assign", "rollback", "original", "suppress"].includes(h.action as string)) return null;
    }
  }
  return raw as unknown as StudioProjection;
}

export type Tri = "yes" | "no" | "unknown";
export interface SectionStatus { configured: Tri; authorized: Tri; approved: Tri; delivering: Tri; notes: string[] }

/** Why nothing above the dealership's own choice can run. Super Admin and billing come first. */
export function restrictions(p: StudioProjection): string[] {
  const out: string[] = [];
  if (!p.store.active) out.push("This rooftop is disabled.");
  if (!p.store.subscribed) out.push("This rooftop has no active subscription.");
  if (!p.platform.enabled) out.push("MarketPASS imagery is suspended for the whole platform by the Super Admin.");
  else if (!p.platform.delivery) out.push("Image delivery is paused for the whole platform by the Super Admin.");
  if (!p.rooftop) out.push("The Super Admin has not set up imagery for this rooftop.");
  else if (!p.rooftop.enabled) out.push("The Super Admin has turned imagery off for this rooftop.");
  if (p.preferences && !p.preferences.current) out.push("Your saved choices predate a Super Admin change. They stay inactive until saved again against the current controls.");
  return out;
}

const base = (p: StudioProjection) => p.store.active && p.store.subscribed && p.platform.enabled && !!p.rooftop?.enabled;
const tri = (b: boolean): Tri => (b ? "yes" : "no");
// Shared snapshot publication keeps the hero empty in this build, so no
// generated image reaches a customer from any section.
export const DELIVERY_NOTE = "Not delivered: customer publication of generated imagery is closed in this build.";

function approvedFor(p: StudioProjection, condition: "new" | "used" | "cpo"): Tri {
  const rows = p.vinOverrides.filter((o) => o.condition === condition);
  if (rows.length === 0) return "unknown";
  return tri(rows.some((o) => o.heads.some((h) => h.action === "assign" || h.action === "rollback")));
}

export function newVehicleStatus(p: StudioProjection): SectionStatus {
  const authorized = base(p) && p.platform.delivery;
  return { configured: tri(p.preferences?.newMode === "factory" && p.preferences.current), authorized: tri(authorized),
    approved: approvedFor(p, "new"), delivering: "no",
    notes: ["Factory artwork is used only for an exact verified configuration; otherwise the original photo or a neutral image is kept.", DELIVERY_NOTE] };
}

export function usedModeAllowed(p: StudioProjection, mode: UsedMode, cpo: boolean): boolean {
  if (mode === "original") return true;
  const r = p.rooftop;
  if (!base(p) || !r || (cpo && !r.cpo)) return false;
  if (mode === "actual-enhanced") return r.usedEnhancement;
  if (mode === "representative") return r.representativeUsed;
  return r.usedEnhancement || r.representativeUsed;
}

export function usedStatus(p: StudioProjection, cpo: boolean): SectionStatus {
  const mode = cpo ? p.preferences?.cpoMode : p.preferences?.usedMode;
  const configured = !!mode && mode !== "original" && !!p.preferences?.current;
  const anyAllowed = (["actual-enhanced", "representative"] as UsedMode[]).some((m) => usedModeAllowed(p, m, cpo));
  return { configured: tri(configured), authorized: tri(anyAllowed), approved: approvedFor(p, cpo ? "cpo" : "used"), delivering: "no",
    notes: ["Original dealership photographs are kept unchanged. Enhancement never alters or hides vehicle condition.", DELIVERY_NOTE] };
}

export function geographicStatus(p: StudioProjection): SectionStatus {
  const verified = !!p.climate;
  return { configured: tri(verified), authorized: tri(base(p) && !!p.rooftop?.geographic), approved: "unknown", delivering: "no",
    notes: [verified ? "Scenery follows this rooftop's verified climate." : "Rooftop climate is not verified. Only neutral, snow-free scenery can be used.", DELIVERY_NOTE] };
}

export function seasonalAuthorized(p: StudioProjection): boolean {
  const r = p.rooftop;
  return base(p) && p.platform.preparation && !!r && r.preparation && r.geographic && r.seasonal;
}

export function seasonalStatus(p: StudioProjection): SectionStatus {
  const configured = p.preferences?.seasonMode === "automatic" && !!p.preferences.current;
  return { configured: tri(configured), authorized: tri(seasonalAuthorized(p)), approved: "unknown", delivering: "no",
    notes: [p.climate ? "Seasons change on this rooftop's local calendar." : "Seasonal scenery needs a verified rooftop climate first.", DELIVERY_NOTE] };
}

export function channelAuthorized(p: StudioProjection, c: StudioChannel): boolean {
  const r = p.rooftop;
  if (!base(p) || !p.platform.delivery || !r) return false;
  switch (c) {
    case "marketpass": return r.marketpass;
    case "customer-room": return r.customerRoom;
    case "website-vdp": case "website-srp": return r.websiteInventory;
    case "inventory-feed": return r.inventoryFeed;
    case "my-domain-inventory": return r.myDomainInventory;
    default: return r.marketing;
  }
}

export function channelsStatus(p: StudioProjection): SectionStatus {
  const chosen = p.preferences?.current ? p.preferences.channels : [];
  return { configured: tri(chosen.length > 0), authorized: tri(STUDIO_CHANNELS.some(([c]) => channelAuthorized(p, c))), approved: "unknown", delivering: "no", notes: [DELIVERY_NOTE] };
}

export function vinStatus(p: StudioProjection): SectionStatus {
  const heads = p.vinOverrides.flatMap((o) => o.heads);
  return { configured: tri(heads.length > 0), authorized: tri(base(p)), approved: p.vinOverrides.length === 0 ? "unknown" : tri(heads.some((h) => h.action === "assign" || h.action === "rollback")),
    delivering: "no", notes: ["Overrides belong to one inventory stay. A vehicle that leaves and returns starts with none.", DELIVERY_NOTE] };
}

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
