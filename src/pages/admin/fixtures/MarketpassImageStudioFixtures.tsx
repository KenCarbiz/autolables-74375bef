import type { AdminScreenFixture } from "./index";
import type { AdminTransport } from "@/lib/marketpass/adminTransport";
import type { StudioFixture } from "@/pages/admin/views/documents/marketpass/useImageStudio";
import { DEFAULT_DOCUMENT, type CompositionCatalogEntry, type StudioDocument, type StudioLimits, type StudioRead } from "@/lib/marketpass/studioDocument";
import { TEST_CARD_PNG_BASE64 } from "./marketpassImageStudioTestCard";

// Synthetic Image Studio screens for the parity harness and the component
// tests. Example ids and VINs only. The preview route answers with a neutral
// 16:9 test card, never a vehicle, so a screenshot cannot pass off substitute
// imagery as real artwork. The document route is an IN-MEMORY test stand-in for
// mp_dealer_image_studio / mp_dealer_image_studio_save: it mirrors their
// revision check and limit refusals so the screen can be exercised, and it
// persists nothing. The real save path is covered by the PostgreSQL suite.

const NOW = Date.parse("2026-12-10T17:00:00Z");
const STORE = "a0000000-0000-4000-8000-0000000000a1";
const TENANT = "a0000000-0000-4000-8000-0000000000a0";
const v = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const MP_DEVICES = ["mp-ref02-desktop", "mp-ref02-desktop-hidpi", "mp-ref02-tablet", "mp-ref02-mobile", "mp-ref02-ultrawide"];
const RI_DEVICES = ["inventory-oem-classic-3x2", "inventory-oem-classic-4x3", "inventory-oem-classic-square", "inventory-oem-signature-3x2", "inventory-oem-signature-4x3", "inventory-oem-signature-square"];
const mp = (code: string, label: string, scene: string, anchor: string): CompositionCatalogEntry => ({
  code, family: "cinematic", label, scene, anchor, buildingAngle: "angled", cameraProfile: "mp-locked-straight", wheels: "straight", calibration: "pending-spec",
  requirements: ["visible-sky", "regional-scenery"], enabled: true, revision: "1", deviceProfiles: MP_DEVICES,
});
const ri = (code: string, label: string, angle: "straight-on" | "angled", sport: boolean): CompositionCatalogEntry => ({
  code, family: "retail-inventory", label, scene: null, anchor: null, buildingAngle: angle, cameraProfile: sport ? "ri-sport-turned" : "ri-signature-straight",
  wheels: sport ? "turned" : "straight", calibration: "pending-spec", requirements: [], enabled: true, revision: "1", deviceProfiles: RI_DEVICES,
});
export const COMPOSITION_CATALOG: CompositionCatalogEntry[] = [
  mp("MP-01", "Signature Cinematic — Centered", "cinematic", "centered"), mp("MP-02", "Signature Cinematic — Right", "cinematic", "right"),
  mp("MP-03", "Signature Daylight — Centered", "daylight", "centered"), mp("MP-04", "Signature Daylight — Right", "daylight", "right"),
  ri("RI-01", "OEM Straight-on — Signature vehicle", "straight-on", false), ri("RI-02", "OEM Straight-on — Sport vehicle", "straight-on", true),
  ri("RI-03", "OEM Angled — Signature vehicle", "angled", false), ri("RI-04", "OEM Angled — Sport vehicle", "angled", true),
];
const ALL_MP = COMPOSITION_CATALOG.filter((c) => c.family === "cinematic").map((c) => c.code);
const ALL_RI = COMPOSITION_CATALOG.filter((c) => c.family === "retail-inventory").map((c) => c.code);

const LIMITS_OPEN: StudioLimits = {
  base: true,
  restrictions: [{ code: "delivery-closed", message: "Customer delivery of generated imagery is closed in this build." }],
  families: { cinematic: true, retailInventory: true },
  channels: ["marketpass", "customer-room", "autolabels-inventory", "website-vdp"],
  newModes: ["original", "factory"], usedModes: ["original", "actual-enhanced"], cpoModes: ["original", "actual-enhanced"],
  seasonSelections: ["year-round", "default", "manual"], manualSeasons: ["spring", "summer", "fall", "winter"],
  signage: ["none", "dealer-name", "dealer-logo"], showroomUltrawide: true, vinOverrides: true,
  facades: { marketpass: ["default", "angled"], retailInventory: ["default", "straight-on", "angled"] },
  compositions: { marketpass: ["default", ...ALL_MP], retailInventory: ["default", ...ALL_RI] },
  compositionCatalog: COMPOSITION_CATALOG,
  climate: { verified: true, region: "northeast", timezone: "America/New_York", stateCode: "CT", season: "winter", revision: "4", verifiedAt: "2026-11-02T15:00:00Z" },
  revisions: { platform: "11", policy: "3", rooftop: "7", privilege: "2" },
};

const LIMITS_RESTRICTED: StudioLimits = {
  ...LIMITS_OPEN,
  base: false,
  restrictions: [
    { code: "subscription", message: "This rooftop has no active subscription." },
    { code: "platform-off", message: "Imagery is paused for the whole platform by the Super Admin." },
    { code: "delivery-closed", message: "Customer delivery of generated imagery is closed in this build." },
  ],
  families: { cinematic: false, retailInventory: false }, channels: [], newModes: ["original"], usedModes: ["original"], cpoModes: ["original"],
  seasonSelections: ["year-round"], manualSeasons: [], signage: ["none"], showroomUltrawide: false, vinOverrides: false,
  facades: { marketpass: ["default"], retailInventory: ["default"] },
  compositions: { marketpass: ["default"], retailInventory: ["default"] },
  climate: { verified: false, region: null, timezone: null, stateCode: null, season: "unknown", revision: null, verifiedAt: null },
  revisions: { platform: "12", policy: "3", rooftop: null, privilege: null },
};

const LIMITS_FLORIDA: StudioLimits = {
  ...LIMITS_OPEN,
  manualSeasons: ["spring", "summer", "fall"],
  climate: { verified: true, region: "florida-subtropical", timezone: "America/New_York", stateCode: "FL", season: "dry", revision: "2", verifiedAt: "2026-11-02T15:00:00Z" },
};

const SAVED: StudioDocument = {
  newMode: "factory", usedMode: "actual-enhanced", cpoMode: "original", channels: ["marketpass", "customer-room"],
  families: { cinematic: true, retailInventory: false }, season: { selection: "default", manualSeason: null },
  branding: { signage: "dealer-logo", showroomUltrawide: true },
  facades: { marketpass: "default", retailInventory: "default" },
  compositions: { marketpass: "default", retailInventory: "default" },
  vinOverrides: [{ stayId: v(1), vin: "JN1TESTADMN000001", channel: "marketpass", choice: "artwork", renditionId: v(11) }],
};

const INVENTORY: StudioRead["inventory"] = [
  { stayId: v(1), vin: "JN1TESTADMN000001", condition: "used", artwork: [{ renditionId: v(11), channel: "marketpass", profile: "wide-16x9", family: "cinematic" }] },
  { stayId: v(2), vin: "JN1TESTADMN000002", condition: "new", artwork: [] },
  { stayId: v(3), vin: "JN1TESTADMN000003", condition: "cpo", artwork: [{ renditionId: v(13), channel: "website-vdp", profile: "landscape-4x3", family: "retail-inventory" }] },
];

export function studioRead(kind: "open" | "restricted" | "readonly" | "unsaved"): StudioRead {
  const limits = kind === "restricted" ? LIMITS_RESTRICTED : kind === "readonly" ? LIMITS_FLORIDA : LIMITS_OPEN;
  const saved = kind !== "unsaved";
  return {
    tenantId: TENANT, storeId: STORE, storeName: "Example INFINITI", role: kind === "readonly" ? "sales" : kind === "restricted" ? "manager" : "general_manager",
    canEdit: kind !== "readonly", saved, revision: saved ? "3" : "0", current: saved ? kind !== "restricted" : null,
    document: JSON.parse(JSON.stringify(saved ? SAVED : DEFAULT_DOCUMENT)) as StudioDocument, limits: JSON.parse(JSON.stringify(limits)) as StudioLimits, inventory: kind === "restricted" ? [INVENTORY[0]] : INVENTORY,
  };
}

const DOC_KEYS = ["newMode", "usedMode", "cpoMode", "channels", "families", "season", "branding", "vinOverrides", "facades", "compositions"];

/** Test stand-in for the studio routes: document read and save, history, and the neutral test-card preview. */
export function createStudioFixtureTransport(seed: StudioRead | null): AdminTransport & { saves: StudioDocument[] } {
  const db = seed ? (JSON.parse(JSON.stringify(seed)) as StudioRead) : null;
  const saves: StudioDocument[] = [];
  const t = (async (path: string, init: RequestInit) => {
    if (init.signal?.aborted) throw new DOMException("aborted", "AbortError");
    if (path.endsWith("/history")) return json(200, { ok: true, result: [] });
    if (path.endsWith("/document")) {
      if (!db) return new Response(null, { status: 404 });
      if (init.method !== "POST") return json(200, { ok: true, result: db });
      const body = JSON.parse(String(init.body)) as { expectedRevision: string; document: Record<string, unknown> };
      if (!db.canEdit) return json(403, { error: "forbidden", message: "not permitted: role: only dealer administrators can change Image Studio" });
      if (body.expectedRevision !== db.revision) return json(409, { error: "stale", message: "stale revision: Image Studio changed since it was read" });
      const extra = Object.keys(body.document).find((k) => !DOC_KEYS.includes(k));
      if (extra) return json(422, { error: "invalid", message: `unknown field: ${extra}` });
      const d = body.document as unknown as StudioDocument, l = db.limits;
      const refuse = (field: string, message: string) => json(403, { error: "forbidden", message: `not permitted: ${field}: ${message}` });
      if (!l.newModes.includes(d.newMode)) return refuse("newMode", "not granted for this rooftop");
      if (!l.usedModes.includes(d.usedMode)) return refuse("usedMode", "not granted for this rooftop");
      if (!l.cpoModes.includes(d.cpoMode)) return refuse("cpoMode", "not granted for this rooftop");
      if (d.families.cinematic && !l.families.cinematic) return refuse("families.cinematic", "the Super Admin has not enabled this family");
      if (d.families.retailInventory && !l.families.retailInventory) return refuse("families.retailInventory", "the Super Admin has not enabled this family");
      if (d.facades && (!l.facades?.marketpass.includes(d.facades.marketpass) || !l.facades?.retailInventory.includes(d.facades.retailInventory))) return refuse("facades", "not granted for this rooftop");
      if (d.compositions) {
        if (!l.compositions) return refuse("compositions", "not offered by this server");
        for (const [surface, family] of [["marketpass", "cinematic"], ["retailInventory", "retail-inventory"]] as const) {
          const code = d.compositions[surface];
          if (!l.compositions[surface].includes(code)) return refuse(`compositions.${surface}`, "not granted for this rooftop");
          const entry = l.compositionCatalog?.find((c) => c.code === code && c.family === family);
          if (code !== "default" && !entry) return refuse(`compositions.${surface}`, "unknown composition");
          if (entry && d.facades && d.facades[surface] !== "default" && d.facades[surface] !== entry.buildingAngle) return refuse("facades", `contradicts ${code}`);
          if (entry && d.facades) d.facades[surface] = entry.buildingAngle;
        }
      }
      const notAllowed = d.channels.find((c) => !l.channels.includes(c));
      if (notAllowed) return refuse(`channels.${notAllowed}`, "not granted for this rooftop");
      if (!l.seasonSelections.includes(d.season.selection)) return refuse("season", "not available for this rooftop");
      if (d.season.selection === "manual" && (!d.season.manualSeason || !l.manualSeasons.includes(d.season.manualSeason))) return refuse("season.manualSeason", "no approved artwork for this season in the verified region");
      if (!l.signage.includes(d.branding.signage)) return refuse("branding.signage", "not granted for this rooftop");
      if (d.branding.showroomUltrawide && !l.showroomUltrawide) return refuse("branding.showroomUltrawide", "not granted for this rooftop");
      for (const o of d.vinOverrides) {
        if (!l.vinOverrides) return refuse("vinOverrides", "not granted for this rooftop");
        const stay = db.inventory.find((i) => i.stayId === o.stayId && i.vin === o.vin);
        if (!stay) return refuse("vinOverrides", "the vehicle is not in stock at this rooftop");
        if (o.choice === "artwork" && !stay.artwork.some((a) => a.renditionId === o.renditionId && a.channel === o.channel)) return refuse("vinOverrides", "only approved artwork for this exact VIN and channel can be chosen");
      }
      db.document = JSON.parse(JSON.stringify(d)) as StudioDocument;
      db.revision = String(Number(db.revision) + 1);
      db.saved = true;
      db.current = true;
      saves.push(db.document);
      return json(200, { ok: true, result: { changed: true, revision: db.revision } });
    }
    const bytes = Uint8Array.from(atob(TEST_CARD_PNG_BASE64), (c) => c.charCodeAt(0));
    return new Response(bytes, { status: 200, headers: { "content-type": "image/png", "content-length": String(bytes.length), "cache-control": "private, no-store" } });
  }) as AdminTransport & { saves: StudioDocument[] };
  t.saves = saves;
  return t;
}

const granted = {
  tenant: TENANT, role: "general_manager", memberRevision: "f".repeat(64),
  store: { id: STORE, active: true, subscribed: true },
  platform: { revision: "11", enabled: true, preparation: true, paidGeneration: false, delivery: true },
  rooftop: { revision: "7", enabled: true, preparation: true, geographic: true, seasonal: true, marketpass: true, customerRoom: true,
    websiteInventory: true, inventoryFeed: false, myDomainInventory: false, marketing: false, usedEnhancement: true, representativeUsed: false, cpo: true },
  preferences: { revision: "3", platformRevision: "11", rooftopRevision: "7", current: true, newMode: "factory", usedMode: "actual-enhanced",
    cpoMode: "original", seasonMode: "automatic", channels: ["marketpass", "customer-room"] },
  climate: { region: "northeast", label: "Northeast and inland New England", revision: "clim-2026-11", timeZone: "America/New_York", snowMonths: [1, 2, 12] },
  vinOverrides: [
    { stay: v(1), vin: "JN1TESTADMN000001", condition: "used", heads: [
      { channel: "marketpass", profile: "wide-16x9", revision: "2", versionId: v(11), action: "assign" },
      { channel: "customer-room", profile: "landscape-3x2", revision: "1", versionId: v(12), action: "suppress" },
    ] },
    { stay: v(2), vin: "JN1TESTADMN000002", condition: "new", heads: [] },
    { stay: v(3), vin: "JN1TESTADMN000003", condition: "cpo", heads: [{ channel: "marketpass", profile: "wide-16x9", revision: "1", versionId: v(13), action: "original" }] },
  ],
};

const restricted = {
  ...granted,
  role: "manager",
  store: { id: STORE, active: true, subscribed: false },
  platform: { revision: "12", enabled: true, preparation: false, paidGeneration: false, delivery: false },
  preferences: { ...granted.preferences, current: false },
  climate: null,
  vinOverrides: [{ stay: v(4), vin: "JN1TESTADMN000004", condition: "used", heads: [] }],
};

const readonly = { ...granted, role: "sales", climate: { region: "florida-subtropical", label: "Florida subtropical", revision: "clim-2026-11", timeZone: "America/New_York", snowMonths: [] } };

/** Fresh fixture data (each call has its own in-memory store, so one test's save never leaks into another). */
export function studioFixture(key: string): StudioFixture {
  const base = { storeId: STORE, storeName: "Example INFINITI" };
  switch (key) {
    case "mp-image-studio": return { ...base, projection: granted, transport: createStudioFixtureTransport(studioRead("open")) };
    case "mp-image-studio-restricted": return { ...base, projection: restricted, transport: createStudioFixtureTransport(studioRead("restricted")) };
    case "mp-image-studio-readonly": return { ...base, projection: readonly, transport: createStudioFixtureTransport(studioRead("readonly")) };
    case "mp-image-studio-unsaved": return { ...base, projection: { ...granted, preferences: null }, transport: createStudioFixtureTransport(studioRead("unsaved")) };
    case "mp-image-studio-preview-only": return { ...base, projection: granted, transport: createStudioFixtureTransport(null) };
    default: return { ...base, projection: { ...granted, store: { id: v(99), active: true, subscribed: true } } };
  }
}

export const studioScreen = (key: string, label: string): AdminScreenFixture => ({
  tabId: "marketpass-image-studio",
  fixture: { label, now: NOW, views: { "marketpass-image-studio": studioFixture(key), brand: { settings: { dealer_name: "Example INFINITI" } } } },
});

export const MARKETPASS_IMAGE_STUDIO_FIXTURES: Record<string, AdminScreenFixture> = {
  "mp-image-studio": studioScreen("mp-image-studio", "MarketPASS Image Studio"),
  "mp-image-studio-restricted": studioScreen("mp-image-studio-restricted", "MarketPASS Image Studio (restricted)"),
  "mp-image-studio-readonly": studioScreen("mp-image-studio-readonly", "MarketPASS Image Studio (read only)"),
  "mp-image-studio-unsaved": studioScreen("mp-image-studio-unsaved", "MarketPASS Image Studio (never saved)"),
  "mp-image-studio-invalid": studioScreen("mp-image-studio-invalid", "MarketPASS Image Studio (invalid answer)"),
};
