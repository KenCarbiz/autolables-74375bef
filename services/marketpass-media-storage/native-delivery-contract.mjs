// Shared shape of marketpass-native-delivery/1: constants, validators and pins.
// Pure: no I/O, credentials or clock. AutoFilm may vendor this file together
// with marketpass-layout-registry-v1.json and cross-platform-artwork.mjs.
import { createHash } from "node:crypto";
import registry from "./marketpass-layout-registry-v1.json" with { type: "json" };

export const NATIVE_DELIVERY_VERSION = "marketpass-native-delivery/1";
export const NATIVE_PINS_CONTRACT = "mp-native-delivery-pins-v2";
export const NATIVE_DESKTOP = Object.freeze({ profile: "wide-16x9", deviceProfile: "mp-ref02-desktop", width: 1920, height: 1080, mime: "image/webp" });
export const CALIBRATION_CANVAS = Object.freeze({ width: 2560, height: 1440 });
export const NATIVE_GATEWAY_PATH = "/private-marketpass-media/v1/";
export const NATIVE_GATEWAY_AUDIENCE = "autolabels-private-marketpass-media";
export const PRODUCER = "autolabels-server";
export const CONSUMER = "autofilm-server";
export const PLACEMENT = Object.freeze({ app: "autofilm", channel: "marketpass", family: "signature-v1" });
export const FALLBACKS = Object.freeze(["actual-vin-photo", "neutral-scenery"]);

// Refusals a correctly signed request receives inside a signed reply.
export const SIGNED_REFUSALS = Object.freeze([
  "custody", "permission", "vehicle", "composition", "unmatched", "source-kind", "configuration-mismatch", "vin-photo-mismatch",
  "rendition", "revisions", "registry", "approval", "historical", "revoked", "calibration", "lineage", "reference", "evidence-stale",
  "evidence-unavailable", "pins-stale", "media-grant", "expiry",
]);
// Refusals answered by the same empty 404 as an unauthenticated request.
export const SILENT_REFUSALS = Object.freeze(["request", "grant", "clock"]);

export const SCOPE_KEYS = Object.freeze(["tenantId", "storeId", "instanceId", "vin"]);
export const REVISION_KEYS = Object.freeze(["platform", "rooftop", "preferences", "snapshot", "head", "custodySeq", "source", "publication", "media", "policy", "climate", "sign"]);
const IDENTITY_KEYS = ["artworkId", "compositionSha", "sourceKind", "appearanceSha", "configurationSha", "sourceSha", "backgroundSha"];
const RENDITION_KEYS = ["versionId", "objectSha", "mime", "byteCount", "width", "height", "profile"];
const COMPOSITION_KEYS = ["layout", "lighting", "position"];
const PINS_KEYS = ["contract", "issuer", "audience", "environment", "producerOrigin", "gatewayAudience", "scope", "condition", "placement", "grant", "revisions", "identity", "rendition", "composition", "lineage"];
export const TARGET_KEYS = Object.freeze(["environment", "producerOrigin", "operation", "scope", "channel", "profile", "grantId", "grantRevision", "mappingRevision", "mediaGrantId", "mediaAccessRevision", "composition", "registryRevision", "pinsDigest"]);

export const exact = (o, ks) => !!o && typeof o === "object" && !Array.isArray(o) && Object.keys(o).length === ks.length && ks.every((k) => Object.hasOwn(o, k));
export const sha = (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
export const uuid = (v) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
export const slug = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v);
// token, revision and timestamp are the rules cross-platform-artwork.mjs applies but
// does not export; the suite compares both over a shared corpus.
export const token = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
export const revision = (v) => typeof v === "string" && /^(0|[1-9][0-9]{0,18})$/.test(v) && BigInt(v) <= 9223372036854775807n;
export const timestamp = (v) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)) return NaN;
  const ms = Date.parse(v);
  return Number.isFinite(ms) && new Date(ms).toISOString() === v ? ms : NaN;
};
export const validRevisions = (r) => exact(r, REVISION_KEYS) && REVISION_KEYS.slice(0, 6).every((k) => revision(r[k])) && r.snapshot !== "0" && r.head !== "0" && REVISION_KEYS.slice(6).every((k) => token(r[k]));
export const validScope = (s) => exact(s, SCOPE_KEYS) && SCOPE_KEYS.slice(0, 3).every((k) => uuid(s[k])) && typeof s.vin === "string" && /^[A-HJ-NPR-Z0-9]{17}$/.test(s.vin);

// One origin rule for the producer's own configuration, the request and the pins.
export function validProducerOrigin(v) {
  if (typeof v !== "string" || !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(v)) return false;
  try { return new URL(v).origin === v; } catch { return false; }
}

export const REGISTRY_IDS_SHA256 = "314e43d73c05e2d5fa2e048dcd283110483a567dc9146ca8c294d07faf3d5960";
const digestOf = (v) => createHash("sha256").update(canonicalJson(v)).digest("hex");
export function loadLayoutRegistry(r) {
  const ids = Array.isArray(r?.layouts) ? r.layouts.map((l) => l?.id) : [];
  const comps = Array.isArray(r?.compositions) ? r.compositions.map((c) => [c?.code, c?.lighting, c?.position]) : [];
  // Eight unique tokens are not enough: only the registered set hashes to the pin.
  if (r?.schema !== "marketpass-layout-registry-v1" || digestOf([ids, comps]) !== REGISTRY_IDS_SHA256) throw new Error("native-delivery: layout registry mismatch");
  return Object.freeze({ layouts: Object.freeze(ids), codes: Object.freeze(Object.fromEntries(comps.map(([code, l, p]) => [`${l}/${p}`, code]))) });
}

// Stable key order so producer and consumer hash identical pins identically.
export function canonicalJson(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(",")}}`;
}
export const pinsDigest = digestOf;

const REGISTRY = loadLayoutRegistry(registry);
export const REGISTERED_LAYOUTS = REGISTRY.layouts;
export const compositionCode = (c) => (Object.hasOwn(REGISTRY.codes, `${c?.lighting}/${c?.position}`) ? REGISTRY.codes[`${c.lighting}/${c.position}`] : null);
export const validComposition = (c) => exact(c, COMPOSITION_KEYS) && REGISTERED_LAYOUTS.includes(c.layout) && compositionCode(c) !== null;

// "authorize" asks for the pins; "deliver" must already hold them.
export function validTarget(t) {
  if (!exact(t, TARGET_KEYS) || !slug(t.environment) || !validProducerOrigin(t.producerOrigin) || !validScope(t.scope)) return false;
  if (t.channel !== PLACEMENT.channel || t.profile !== NATIVE_DESKTOP.profile || !uuid(t.grantId) || !slug(t.grantRevision) || !slug(t.mappingRevision) || !validComposition(t.composition)) return false;
  const held = [t.mediaGrantId, t.mediaAccessRevision, t.registryRevision, t.pinsDigest];
  if (t.operation === "authorize") return held.every((v) => v === null);
  return t.operation === "deliver" && uuid(t.mediaGrantId) && slug(t.mediaAccessRevision) && revision(t.registryRevision) && t.registryRevision !== "0" && sha(t.pinsDigest);
}

export function validPins(p) {
  if (!exact(p, PINS_KEYS) || p.contract !== NATIVE_PINS_CONTRACT || p.issuer !== PRODUCER || p.audience !== CONSUMER || p.gatewayAudience !== NATIVE_GATEWAY_AUDIENCE) return false;
  if (!slug(p.environment) || !validProducerOrigin(p.producerOrigin) || !validScope(p.scope) || !validRevisions(p.revisions)) return false;
  if (!exact(p.placement, Object.keys(PLACEMENT)) || !Object.keys(PLACEMENT).every((k) => p.placement[k] === PLACEMENT[k])) return false;
  if (!exact(p.grant, ["grantId", "grantRevision", "mappingRevision"]) || !uuid(p.grant.grantId) || !slug(p.grant.grantRevision) || !slug(p.grant.mappingRevision)) return false;
  const i = p.identity, factory = i?.sourceKind === "factory";
  if (!exact(i, IDENTITY_KEYS) || !uuid(i.artworkId) || ![i.compositionSha, i.sourceSha, i.backgroundSha].every(sha)) return false;
  // Used and CPO never take factory or representative artwork.
  if (!(p.condition === "new" ? factory : ["used", "cpo"].includes(p.condition) && i.sourceKind === "actual-enhanced")) return false;
  if (factory ? !(sha(i.appearanceSha) && sha(i.configurationSha)) : !(i.appearanceSha === null && i.configurationSha === null)) return false;
  if (!validNativeRendition(p.rendition)) return false;
  const c = p.composition;
  if (!exact(c, [...COMPOSITION_KEYS, "code", "registryRevision"]) || !validComposition({ layout: c.layout, lighting: c.lighting, position: c.position })) return false;
  if (c.code !== compositionCode(c) || c.registryRevision !== p.revisions.head) return false;
  return exact(p.lineage, ["historicalManifestSha256", "ancestrySha256"]) && sha(p.lineage.historicalManifestSha256) && sha(p.lineage.ancestrySha256);
}

export const validNativeRendition = (r) => exact(r, RENDITION_KEYS) && uuid(r.versionId) && sha(r.objectSha) && r.mime === NATIVE_DESKTOP.mime
  && Number.isInteger(r.byteCount) && r.byteCount >= 1 && r.byteCount <= 16777216
  && r.profile === NATIVE_DESKTOP.profile && r.width === NATIVE_DESKTOP.width && r.height === NATIVE_DESKTOP.height;

// The pins must describe exactly what this target asked for.
export const pinsMatchTarget = (p, t) => p.environment === t.environment && p.producerOrigin === t.producerOrigin
  && SCOPE_KEYS.every((k) => p.scope[k] === t.scope[k]) && p.placement.channel === t.channel && p.rendition.profile === t.profile
  && ["grantId", "grantRevision", "mappingRevision"].every((k) => p.grant[k] === t[k])
  && COMPOSITION_KEYS.every((k) => p.composition[k] === t.composition[k])
  && (t.operation === "authorize" || p.composition.registryRevision === t.registryRevision);

// The `expected` argument of validateCrossPlatformArtwork, built from pins and the
// caller's own current authority. The booleans state what the caller verified.
export const crossPlatformExpected = (p, expiresAt) => Object.freeze({
  scope: p.scope, condition: p.condition, placement: p.placement, revisions: p.revisions, identity: p.identity, rendition: p.rendition, expiresAt,
  transportVerified: true, current: true, entitled: true, placementAuthorized: true, custodyVerified: true, inStock: true,
});
