// Server-only producer authority for MarketPASS native desktop delivery.
// It derives the expected pins that AutoFilm's consumer compares against the
// signed artwork reference, from server evidence only (never from the response).
// No route, credentials, storage write, generation, dispatch or activation.
import { createHash } from "node:crypto";

export const NATIVE_PINS_CONTRACT = "mp-native-delivery-pins-v1";
export const NATIVE_DESKTOP = Object.freeze({ profile: "wide-16x9", width: 1920, height: 1080 });
export const CALIBRATION_CANVAS = Object.freeze({ width: 2560, height: 1440 });
const LIGHTING = ["daylight", "dusk"];
const POSITIONS = ["center", "right"];
const CONDITIONS = ["new", "used", "cpo"];
const MATCH_KEYS = ["modelYear", "make", "model", "trim", "paintCode", "roofCode", "wheelCode"];
const REVISION_KEYS = ["platform", "rooftop", "preferences", "snapshot", "head", "custodySeq", "source", "publication", "media", "policy", "climate", "sign"];

const sha = (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const uuid = (v) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const token = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const vinOk = (v) => typeof v === "string" && /^[A-HJ-NPR-Z0-9]{17}$/.test(v);
const iso = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) && new Date(Date.parse(v)).toISOString() === v;
const deny = (reason, fallback = null) => Object.freeze({ ok: false, reason, fallback, publicationAuthorized: false, paidDispatch: false });

// Stable key order so producer and consumer hash identical pins identically.
export function canonicalJson(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(",")}}`;
}
export const pinsDigest = (pins) => createHash("sha256").update(canonicalJson(pins)).digest("hex");

// Super Admin sits above the rooftop: a rooftop can only narrow what Super Admin
// allows, never widen it. MarketPASS is read on its own; a Customer Room or
// Inventory grant is never accepted in its place.
export function effectiveMarketpassPermission(policy) {
  const sa = policy?.superAdmin?.marketpass, rt = policy?.rooftop?.marketpass;
  if (sa !== "enabled") return false;
  return rt === "enabled";
}

// No brand default: a missing or inexact match returns the honest fallback,
// actual VIN photography when authorized, otherwise neutral scenery.
const fallbackFor = (e) => (e?.vinPhotoAuthorized === true ? "actual-vin-photo" : "neutral-scenery");

export function createNativeDeliveryAuthority(config) {
  const layouts = Array.isArray(config?.approvedLayouts) ? Object.freeze([...config.approvedLayouts]) : null;
  if (!layouts || layouts.length !== 8 || new Set(layouts).size !== 8 || !layouts.every(token)) throw new Error("native-delivery: eight approved layouts required");
  if (typeof config.producerOrigin !== "string" || !/^https:\/\/[a-z0-9.-]+$/.test(config.producerOrigin)) throw new Error("native-delivery: fixed producer origin required");
  const brand = config.brand;
  if (!token(brand)) throw new Error("native-delivery: brand required");

  return Object.freeze({
    // evidence is assembled by trusted server ports: VIN decode, inventory stay,
    // registry head, revocation list, historical gate, policy and transport.
    deriveExpected(evidence, nowMs) {
      if (!Number.isSafeInteger(nowMs) || nowMs < 1e12) return deny("clock");
      const e = evidence, v = e?.vehicle, a = e?.artwork, r = a?.rendition;
      if (!effectiveMarketpassPermission(e?.policy)) return deny("permission");
      if (!e?.scope || !vinOk(e.scope.vin) || !["tenantId", "storeId", "instanceId"].every((k) => uuid(e.scope[k]))) return deny("scope");
      if (!v || v.vin !== e.scope.vin || !CONDITIONS.includes(v.condition) || v.make !== brand || !MATCH_KEYS.every((k) => v[k] !== undefined && v[k] !== null && v[k] !== "")) return deny("vehicle");
      if (e.inStock !== true || e.custodyVerified !== true) return deny("custody");
      if (!a) return deny("unmatched", fallbackFor(e));

      // Condition gates the source: new is exact factory artwork; used and CPO keep actual VIN photography only.
      if (v.condition === "new" && a.sourceKind !== "factory") return deny("source-kind", fallbackFor(e));
      if (v.condition !== "new" && a.sourceKind !== "actual-enhanced") return deny("source-kind", fallbackFor(e));
      if (a.sourceKind === "actual-enhanced" && a.vin !== v.vin) return deny("vin-photo-mismatch", fallbackFor(e));
      if (a.sourceKind === "factory") {
        const m = a.matchedConfiguration;
        if (!m || !MATCH_KEYS.every((k) => m[k] === v[k])) return deny("configuration-mismatch", fallbackFor(e));
        if (!sha(a.appearanceSha) || a.appearanceSha !== v.appearanceSha || !sha(a.configurationSha) || a.configurationSha !== v.configurationSha) return deny("appearance-mismatch", fallbackFor(e));
      }

      // Exact native output only. The private calibration canvas and any other size never deliver; nothing is resized here.
      if (!r || r.calibration === true || r.profile !== NATIVE_DESKTOP.profile || r.width !== NATIVE_DESKTOP.width || r.height !== NATIVE_DESKTOP.height) return deny("rendition");
      if (!uuid(r.versionId) || !sha(r.objectSha) || !["image/png", "image/jpeg", "image/webp"].includes(r.mime) || !Number.isInteger(r.byteCount) || r.byteCount < 1 || r.byteCount > 16777216) return deny("rendition");

      const c = a.composition;
      if (!c || !LIGHTING.includes(c.lighting) || !POSITIONS.includes(c.position) || !layouts.includes(c.layout)) return deny("composition");

      // Provenance, revision, revocation and the historical refusal set.
      if (!uuid(a.artworkId) || ![a.compositionSha, a.sourceSha, a.backgroundSha].every(sha)) return deny("provenance");
      const reg = e.registry;
      if (!reg || reg.artworkId !== a.artworkId || !token(reg.headRevision) || a.revision !== reg.headRevision || reg.supersededBy !== null || reg.approved !== true) return deny("revision");
      if (!(e.revoked instanceof Set) || [r.objectSha, a.compositionSha, a.sourceSha].some((d) => e.revoked.has(d))) return deny("revoked");
      const g = e.historicalGate;
      if (!g || g.ok !== true || typeof g.isHistorical !== "function" || [r.objectSha, a.compositionSha, a.sourceSha, a.backgroundSha].some((d) => g.isHistorical(d))) return deny("historical");

      const rv = e.revisions;
      if (!rv || Object.keys(rv).length !== REVISION_KEYS.length || !REVISION_KEYS.every((k) => typeof rv[k] === "string")) return deny("revisions");
      if (!iso(e.expiresAt) || Date.parse(e.expiresAt) <= nowMs) return deny("expiry");
      const transportVerified = e.transport?.verified === true && e.transport.origin === config.producerOrigin;
      if (!transportVerified) return deny("transport");

      const pins = Object.freeze({
        contract: NATIVE_PINS_CONTRACT,
        scope: Object.freeze({ tenantId: e.scope.tenantId, storeId: e.scope.storeId, instanceId: e.scope.instanceId, vin: e.scope.vin }),
        condition: v.condition,
        placement: Object.freeze({ app: "autofilm", channel: "marketpass", family: "signature-v1" }),
        revisions: Object.freeze(Object.fromEntries(REVISION_KEYS.map((k) => [k, rv[k]]))),
        identity: Object.freeze({
          artworkId: a.artworkId, compositionSha: a.compositionSha, sourceKind: a.sourceKind,
          appearanceSha: a.sourceKind === "factory" ? a.appearanceSha : null,
          configurationSha: a.sourceKind === "factory" ? a.configurationSha : null,
          sourceSha: a.sourceSha, backgroundSha: a.backgroundSha,
        }),
        rendition: Object.freeze({ versionId: r.versionId, objectSha: r.objectSha, mime: r.mime, byteCount: r.byteCount, width: r.width, height: r.height, profile: r.profile }),
        composition: Object.freeze({ lighting: c.lighting, position: c.position, layout: c.layout, registryRevision: reg.headRevision }),
        expiresAt: e.expiresAt,
      });
      // Shape accepted by validateCrossPlatformArtwork as `expected`; composition
      // and the digest are additional pins this authority enforces.
      const expected = Object.freeze({ ...pins, transportVerified: true, current: true, entitled: true, placementAuthorized: true, custodyVerified: true, inStock: true });
      return Object.freeze({ ok: true, expected, pinsDigest: pinsDigest(pins), publicationAuthorized: false, paidDispatch: false });
    },
  });
}
