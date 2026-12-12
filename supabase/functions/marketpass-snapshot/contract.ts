// marketpass-shared-1.0.1: the prepared MarketPASS vehicle snapshot that
// AutoLabels produces and AutoLabels public MarketPASS and AutoFilm (standalone
// /mp/ and the Customer Room) both read.
//
// THIS FILE IS BYTE-IDENTICAL IN BOTH REPOSITORIES:
//   AutoLabels supabase/functions/marketpass-snapshot/contract.ts
//   AutoFilm   supabase/functions/marketpass-link/shared_contract.ts
// Each repository's test pins its SHA-256; change both copies and both pins
// together, or neither. No imports, erasable TypeScript only, so Deno, Vite
// and Node (type stripping) all load it as is.
//
// What the snapshot is: the vehicle only. Scope is the AutoLabels tenant, store,
// custody instance (vehicle_instances.id) and VIN the server derived, never a
// browser value. `page` and `assessment` are exactly what auto(LABELS)'
// marketpass-assessment ?view=page answers today (the governed
// marketpass-page-1.0.0 projection and the public assessment), unchanged: every
// price, check, disclosure and freshness rule is already inside them, and
// consumers still run their own projection over them. The page's condition
// label must agree with `vehicle.condition`. `media.hero` is an approved, byte-verified
// Signature image or null. Nothing about a customer, lead, room, session or
// employee may appear anywhere in the body; that context is fetched separately
// by the consumer and is never cached with the vehicle.

export const MARKETPASS_SHARED_CONTRACT_VERSION = "marketpass-shared-1.0.1";
export const MARKETPASS_SHARED_PAGE_CONTRACT = "marketpass-page-1.0.0";

export type SharedCondition = "new" | "used" | "cpo";
export type SharedHeroMode = "factory" | "actual-enhanced" | "representative";

export interface SharedScope { tenantId: string; storeId: string; instanceId: string; vin: string }
export interface SharedRevisions { source: string; publication: string; media: string; custodySeq: number }
export interface SharedVehicle { vin: string; year: number; make: string; model: string; trim: string | null; condition: SharedCondition }
export interface SharedHero {
  family: "signature-v1";
  mode: SharedHeroMode;
  url: string;
  width: number;
  height: number;
  sha256: string;
  label: string;
  /** Exact verified build the artwork was made for. Required for factory artwork: no approximate colour or trim. */
  configurationSha: string | null;
  /** The governed delivery version that put this image on the channel; revocation is checked against it. */
  deliveryVersionId: string;
}
export interface MarketPassSharedSnapshot {
  contractVersion: "marketpass-shared-1.0.1";
  scope: SharedScope;
  revisions: SharedRevisions;
  vehicle: SharedVehicle;
  page: Record<string, unknown>;
  assessment: Record<string, unknown> | null;
  media: { hero: SharedHero | null };
}
export type SharedSnapshotResult = { ok: true; snapshot: MarketPassSharedSnapshot } | { ok: false; reason: string };

/** The disclosure each mode must carry, word for word. */
export const SHARED_HERO_LABELS: Readonly<Record<SharedHeroMode, string>> = Object.freeze({
  factory: "Vehicle illustration — not actual VIN photography.",
  "actual-enhanced": "Actual vehicle — background digitally enhanced.",
  representative: "Representative vehicle illustration — not a photo of this vehicle. Actual condition and equipment may differ.",
});

/** The page's hero.identity.conditionLabel for each condition (pageView.ts). */
export const SHARED_CONDITION_LABELS: Readonly<Record<SharedCondition, string>> = Object.freeze({
  new: "New", used: "Used", cpo: "Certified Pre-Owned",
});

/** Which hero modes each condition may ever show. New cars only show the exact factory build. */
export const SHARED_HERO_MODES: Readonly<Record<SharedCondition, readonly SharedHeroMode[]>> = Object.freeze({
  new: Object.freeze(["factory"] as SharedHeroMode[]),
  used: Object.freeze(["actual-enhanced", "representative"] as SharedHeroMode[]),
  cpo: Object.freeze(["actual-enhanced", "representative"] as SharedHeroMode[]),
});

const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA = /^[a-f0-9]{64}$/;
const IMAGE_URL = /^https:\/\/[a-z0-9.-]+(:[0-9]{1,5})?\/[A-Za-z0-9/_.-]+\.(webp|png|jpg|jpeg)$/;
// Keys that would carry a person or a private session. Searched at every depth.
const PRIVATE_KEYS = new Set([
  "customer", "customerid", "customername", "lead", "leadid", "room", "roomid", "roomtoken", "session", "sessionid",
  "visitor", "visitorid", "contact", "rep", "repid", "employee", "employeeid", "shortcode", "token",
]);
const TOP = ["contractVersion", "scope", "revisions", "vehicle", "page", "assessment", "media"];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const exactKeys = (o: Obj, keys: string[]): boolean => {
  const k = Object.keys(o);
  return k.length === keys.length && keys.every((x) => Object.prototype.hasOwnProperty.call(o, x));
};

function privateKeyPath(v: unknown, path: string, depth: number): string | null {
  if (depth > 32) return path;
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) { const p = privateKeyPath(v[i], `${path}[${i}]`, depth + 1); if (p) return p; }
    return null;
  }
  if (!isObj(v)) return null;
  for (const [k, x] of Object.entries(v)) {
    if (PRIVATE_KEYS.has(k.toLowerCase().replace(/[_-]/g, ""))) return `${path}.${k}`;
    const p = privateKeyPath(x, `${path}.${k}`, depth + 1);
    if (p) return p;
  }
  return null;
}

export function sameScope(a: unknown, b: unknown): boolean {
  if (!isObj(a) || !isObj(b)) return false;
  return ["tenantId", "storeId", "instanceId"].every((k) => typeof a[k] === "string" && UUID.test(a[k] as string) && a[k] === b[k])
    && typeof a.vin === "string" && VIN.test(a.vin) && a.vin === b.vin;
}

/**
 * Accept a snapshot only for the scope the caller derived on the server.
 * Fails closed: any unknown key, mismatch or missing disclosure is a refusal,
 * and a refusal means "use the current governed route or show unavailable",
 * never "generate something".
 */
export function validateSharedSnapshot(raw: unknown, expected: SharedScope): SharedSnapshotResult {
  const no = (reason: string): SharedSnapshotResult => ({ ok: false, reason });
  if (!isObj(raw) || !exactKeys(raw, TOP)) return no("shape");
  if (raw.contractVersion !== MARKETPASS_SHARED_CONTRACT_VERSION) return no("contract_version");
  const scope = raw.scope;
  if (!isObj(scope) || !exactKeys(scope, ["tenantId", "storeId", "instanceId", "vin"]) || !sameScope(scope, expected)) return no("scope");
  const r = raw.revisions;
  if (!isObj(r) || !exactKeys(r, ["source", "publication", "media", "custodySeq"])
      || !str(r.source, 256) || !str(r.publication, 256) || !str(r.media, 256)
      || typeof r.custodySeq !== "number" || !Number.isSafeInteger(r.custodySeq) || r.custodySeq < 0) return no("revisions");
  const v = raw.vehicle;
  if (!isObj(v) || !exactKeys(v, ["vin", "year", "make", "model", "trim", "condition"]) || v.vin !== expected.vin
      || typeof v.year !== "number" || !Number.isInteger(v.year) || v.year < 1900 || v.year > 2100
      || !str(v.make, 120) || !str(v.model, 120) || !(v.trim === null || str(v.trim, 120))
      || !(v.condition === "new" || v.condition === "used" || v.condition === "cpo")) return no("vehicle");
  const page = raw.page;
  if (!isObj(page) || page.contractVersion !== MARKETPASS_SHARED_PAGE_CONTRACT || page.audience !== "public"
      || page.vin !== expected.vin) return no("page");
  const identity = isObj(page.hero) && isObj(page.hero.identity) ? page.hero.identity : null;
  if (!identity || identity.conditionLabel !== SHARED_CONDITION_LABELS[v.condition as SharedCondition]) return no("page_condition");
  const a = raw.assessment;
  if (a !== null && (!isObj(a) || !isObj(a.vehicle) || a.vehicle.vin !== expected.vin)) return no("assessment");
  const m = raw.media;
  if (!isObj(m) || !exactKeys(m, ["hero"])) return no("media");
  const h = m.hero;
  if (h !== null) {
    if (!isObj(h) || !exactKeys(h, ["family", "mode", "url", "width", "height", "sha256", "label", "configurationSha", "deliveryVersionId"]) || h.family !== "signature-v1"
        || typeof h.mode !== "string" || !Object.prototype.hasOwnProperty.call(SHARED_HERO_LABELS, h.mode)
        || typeof h.url !== "string" || !IMAGE_URL.test(h.url) || h.url.includes("..")
        || typeof h.width !== "number" || !Number.isInteger(h.width) || h.width < 1 || h.width > 16384
        || typeof h.height !== "number" || !Number.isInteger(h.height) || h.height < 1 || h.height > 16384
        || typeof h.sha256 !== "string" || !SHA.test(h.sha256)) return no("hero");
    const mode = h.mode as SharedHeroMode;
    if (h.label !== SHARED_HERO_LABELS[mode]) return no("hero_disclosure");
    if (!SHARED_HERO_MODES[v.condition as SharedCondition].includes(mode)) return no("hero_mode");
    if (typeof h.deliveryVersionId !== "string" || !UUID.test(h.deliveryVersionId)) return no("hero_delivery");
    if (h.configurationSha !== null && (typeof h.configurationSha !== "string" || !SHA.test(h.configurationSha))) return no("hero_configuration");
    if (mode === "factory" && h.configurationSha === null) return no("hero_configuration");
  }
  const leak = privateKeyPath(raw, "$", 0);
  if (leak) return no("private_key");
  return { ok: true, snapshot: raw as unknown as MarketPassSharedSnapshot };
}
