// Synthetic world for the native delivery suite and the cross-repository fixtures.
// Every identifier, digest, VIN and key is invented; the keys are repeated bytes and
// are test keys only. world.rows is what the fake database returns; tests mutate it.
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadHistoricalDigests } from "./historical-digest-gate.mjs";
import { syntheticWebp } from "./webp-inspect.mjs";

export const NOW = Date.parse("2027-01-04T15:00:00.000Z");
export const VIN = "TESTCAR1234567890";
export const ORIGIN = "https://producer.autolabels.example";
export const ENVIRONMENT = "fixture";
export const id = (n) => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const digest = (s) => createHash("sha256").update(s).digest("hex");
const iso = (ms) => new Date(ms).toISOString();
const fill = (b) => b.toString(16).padStart(2, "0").repeat(32);
export const TEST_KEY = Object.freeze({ id: "TEST-ONLY-key-1", requestKey: fill(0x11), responseKey: fill(0x22) });
export const TEST_MEDIA_KEYS = JSON.stringify({ [ENVIRONMENT]: { keyId: "TEST-ONLY-media-1", secret: fill(0x33) } });
export const keyBytes = (h) => Uint8Array.from(h.match(/../g), (b) => parseInt(b, 16));
export const HISTORICAL = digest("synthetic-historical-record");

const CODES = { "dusk/center": "MP-01", "dusk/right": "MP-02", "daylight/center": "MP-03", "daylight/right": "MP-04" };
const CONFIG = { model_year: 2027, make: "INFINITI", model: "QX60", trim: "AUTOGRAPH", paint_code: "T01", roof_code: "T02", wheel_code: "T03" };

export function createWorld({ lighting = "daylight", position = "center", layout = "01-overview", condition = "new" } = {}) {
  const factory = condition === "new", tag = `${lighting}-${position}-${condition}`;
  const bytes = syntheticWebp(1920, 1080, tag);
  const d = { object: createHash("sha256").update(bytes).digest("hex"), master: digest(`master-${tag}`), source: digest(`source-${tag}`), background: digest(`background-${tag}`), composition: digest(`composition-${tag}`), photo: digest("vin-photo"), appearance: digest("appearance"), configuration: digest("configuration") };
  const w = { now: NOW, bytes, digests: d, seen: new Set(), calls: [], stored: null, onCall: null };
  const asOf = iso(NOW - 500);
  const group = (p) => ({
    [`${p}tenant_id`]: id(1), [`${p}store_id`]: id(2), [`${p}instance_id`]: id(3), [`${p}vin`]: VIN, [`${p}condition`]: condition,
    [`${p}platform`]: "11", [`${p}rooftop`]: "12", [`${p}preferences`]: "13", [`${p}snapshot`]: "14", [`${p}head`]: "7", [`${p}custody_seq`]: "3",
    [`${p}source`]: "source-1", [`${p}publication`]: "publication-1", [`${p}media`]: "media-1", [`${p}policy`]: "policy-1", [`${p}climate`]: "mpcl1:1:1:northeast:winter", [`${p}sign`]: "sign-1",
    [`${p}artwork_id`]: id(10), [`${p}composition_sha`]: d.composition, [`${p}source_kind`]: factory ? "factory" : "actual-enhanced",
    [`${p}appearance_sha`]: factory ? d.appearance : null, [`${p}configuration_sha`]: factory ? d.configuration : null, [`${p}source_sha`]: d.source, [`${p}background_sha`]: d.background,
    [`${p}version_id`]: id(11), [`${p}object_sha`]: d.object, [`${p}mime`]: "image/webp", [`${p}byte_count`]: bytes.length, [`${p}width`]: 1920, [`${p}height`]: 1080, [`${p}profile`]: "wide-16x9",
  });
  const receipt = (x) => digest(`receipt-${x}`);
  const evidence = (x, root) => ({ sha256: x, revoked: false, calibration: false, width: null, height: null, origin: root ? "original-provider-generation" : null, provider_receipt_sha256: root ? receipt(x) : null, registry_id: null, registry_sha256: null, as_of: asOf });
  w.trust = { registry: new Set(), receipts: new Map([d.source, d.background].map((x) => [receipt(x), x])) };
  w.rows = {
    authority: { verified: true, current: true, entitled: true, placement_authorized: true, custody_verified: true, in_stock: true, grant_revision: "4", mapping_revision: "2", stay_id: id(4), expires_at: iso(NOW + 20000) },
    preferences: { newMode: "factory", usedMode: "actual-enhanced", cpoMode: "actual-enhanced", channels: ["marketpass"], fenceCurrent: true, reason: "resolved", platformRevision: "11", rooftopRevision: "12", preferenceRevision: "13" },
    vehicle: { tenant_id: id(1), store_id: id(2), stay_id: id(4), instance_id: id(3), vin: VIN, condition, ...CONFIG, appearance_sha: d.appearance, configuration_sha: d.configuration, decode_verified: true, photo_authorized: true, photo_vin: VIN, photo_sha: d.photo, as_of: asOf },
    layout: { tenant_id: id(1), store_id: id(2), condition, platform_layouts: ["01-overview", "02-advisor", "07-dealership"], rooftop_layout: layout, revision: "1", as_of: asOf },
    composition: { status: "available", composition: CODES[`${lighting}/${position}`], deviceProfile: "mp-ref02-desktop", renditionId: id(10) },
    reference: { authority_verified: true, authority_current: true, authority_entitled: true, authority_placement_authorized: true, authority_custody_verified: true, authority_in_stock: true, authority_expires_at: iso(NOW + 20000), raw_expires_at: iso(NOW + 3600000), ...group("raw_"), ...group("expected_") },
    registry: {
      tenant_id: id(1), version_id: id(11), artwork_id: id(10), object_sha: d.object, source_sha: d.source, background_sha: d.background, composition_sha: d.composition, head_revision: "7", artwork_revision: "7", superseded_by: null,
      calibration: false, composition_code: CODES[`${lighting}/${position}`], approved_layouts: ["01-overview", "02-advisor", "07-dealership"], object_status: "approved", background_status: "approved", storage_verified: true,
      matched_configuration: factory ? { ...CONFIG } : null, photo_vin: factory ? null : VIN, as_of: asOf,
    },
    approvals: true,
    edges: [[d.object, d.master], [d.master, d.source], [d.object, d.background]].map(([child_sha, parent_sha]) => ({ child_sha, parent_sha })),
    digests: new Map([evidence(d.object, false), evidence(d.master, false), evidence(d.source, true), evidence(d.background, true), evidence(d.composition, false), evidence(d.photo, false)].map((r) => [r.sha256, r])),
    mediaGrant: { verified: true, current: true, expires_ms: String(NOW + 60000) },
  };
  w.replaceDigests = null;
  const reads = {
    mp_artwork_exchange_authority: () => [w.rows.authority],
    mp_effective_dealer_media_preferences: () => w.rows.preferences,
    mp_native_delivery_vehicle: () => (w.rows.vehicle ? [w.rows.vehicle] : []),
    mp_native_delivery_layout_policy: () => (w.rows.layout ? [w.rows.layout] : []),
    mp_composition_resolve: () => w.rows.composition,
    mp_artwork_exchange_reference: () => (w.rows.reference ? [w.rows.reference] : []),
    mp_native_delivery_registry: () => (w.rows.registry ? [w.rows.registry] : []),
    mp_rendition_approvals_current: () => w.rows.approvals,
    mp_generation_lineage_ancestry: () => w.rows.edges,
    mp_native_delivery_digest_evidence: (a) => w.replaceDigests?.(a) ?? a.p_digests.filter((x) => w.rows.digests.has(x)).map((x) => w.rows.digests.get(x)),
    mp_native_delivery_trust: () => [...[...w.trust.receipts].map(([reference, sha256]) => ({ kind: "receipt", reference, sha256 })), ...[...w.trust.registry].map((sha256) => ({ kind: "registry", reference: "synthetic", sha256 }))],
    mp_claim_artwork_exchange_nonce: (a) => { const k = `${a.p_issuer}:${a.p_nonce}`; if (w.seen.has(k)) return false; w.seen.add(k); return true; },
  };
  w.rpc = async (name, args) => {
    w.calls.push(name);
    w.onCall?.(name, w.calls.filter((c) => c === name).length);
    if (!reads[name]) throw Error(`unknown function ${name}`);
    return structuredClone(reads[name](args));
  };
  // cap is mp_authority_cap: now plus 30 seconds, rounded down to 20.
  // The existing byte path: signed-request grant, evidence, billing and fenced lookup.
  w.execute = async (sql, p) => {
    const r = w.rows.reference, scope = { tenant_id: p[0], store_id: p[1], stay_id: p[2], channel: p[3], profile: p[4] }, cap = Math.floor((w.now + 30000) / 20000) * 20000, until = String(cap);
    if (sql.includes("mp_media_request_grant_current")) return [{ grant_id: p[0], issuer: p[1], audience: p[2], environment: p[3], tenant_id: p[4], store_id: p[5], stay_id: p[6], channel: p[7], profile: p[8], version_id: p[9], access_revision: p[10], ...w.rows.mediaGrant, expires_ms: String(Math.min(Number(w.rows.mediaGrant.expires_ms), cap)) }];
    if (sql.includes("mp_media_delivery_evidence")) return [{ verified: true, current: true, placement_approved: true, appearance_verified: true, region_verified: true, evidence_revision: "evidence-1", policy_revision: r.expected_policy, settings_revision: "mpc1:11:12:13", source_kind: r.expected_source_kind, configuration_sha: r.expected_configuration_sha, master_source_sha: r.expected_source_sha, background_sha: r.expected_background_sha, source_revision: r.expected_source, publication_revision: r.expected_publication, media_revision: r.expected_media, custody_seq: r.expected_custody_seq, snapshot_revision: r.expected_snapshot, snapshot_sha: digest("snapshot"), expires_ms: until }];
    if (sql.includes("mp_media_billing_mapping")) return [{ upstream_tenant_id: id(1), upstream_rooftop_id: id(5), mapping_revision: "2", verified: true, current: true, expires_ms: until }];
    if (sql.includes("mp_media_billing_authority")) return [{ authority: "autocurb-billing-v1", verified: true, current: true, tenant_id: p[0], rooftop_id: p[1], app: p[2], tenant_active: true, rooftop_active: true, status: "active", subscription_revision: "s1", rooftop_grant_revision: "g1", product_ids: ["autolabels"], current_period_end_ms: until, grant_expires_ms: until }];
    if (sql.includes("mp_private_rendition_lookup_service")) return [{ ...scope, policy_revision: p[5], settings_revision: p[6], snapshot_revision: r.expected_snapshot, snapshot_sha: digest("snapshot"), version_id: p[7], head_revision: r.expected_head, rendition_id: r.expected_artwork_id, object_sha: r.expected_object_sha, mime_type: r.expected_mime, byte_count: String(r.expected_byte_count), width: r.expected_width, height: r.expected_height, eligible_until: iso(w.eligibleUntil ?? NOW + 600000), source_revision: r.expected_source, publication_revision: r.expected_publication, media_revision: r.expected_media, custody_seq: r.expected_custody_seq }];
    throw Error("unknown statement");
  };
  w.target = (over = {}) => ({
    environment: ENVIRONMENT, producerOrigin: ORIGIN, operation: "authorize", scope: { tenantId: id(1), storeId: id(2), instanceId: id(3), vin: VIN }, channel: "marketpass", profile: "wide-16x9",
    grantId: id(20), grantRevision: "4", mappingRevision: "2", mediaGrantId: null, mediaAccessRevision: null, composition: { layout, lighting, position }, registryRevision: null, pinsDigest: null, ...over,
  });
  w.deliverTarget = (pins, pinsDigest, over = {}) => w.target({ operation: "deliver", mediaGrantId: id(21), mediaAccessRevision: "1", registryRevision: pins.revisions.head, pinsDigest, ...over });
  const manifest = new TextEncoder().encode(JSON.stringify({ record_count: 1, records: [{ sha256: HISTORICAL }] }));
  const pin = { schema: "mp-artwork-repository-pin-v1", manifest_sha256: createHash("sha256").update(manifest).digest("hex"), expected_records: 1 };
  w.config = { enabled: true, brand: "INFINITI", environment: ENVIRONMENT, producerOrigin: ORIGIN, historicalGate: loadHistoricalDigests(manifest, pin), historicalPin: pin, exchangeKeys: JSON.stringify([TEST_KEY]), mediaProofKeys: TEST_MEDIA_KEYS };
  w.ports = {
    rpc: w.rpc, execute: w.execute, now: () => w.now,
    readPrivate: async (tenant, key) => (key === `${tenant}/${w.rows.reference.expected_object_sha}.webp` ? { private: true, mime: "image/webp", bytes: w.bytes } : null),
    sha256: async (b) => createHash("sha256").update(b).digest("hex"),
  };
  return w;
}

// Sends one request envelope through the service's HTTP handler. null is the 404.
export async function send(service, request) {
  const r = await service.exchange(new Request(`${ORIGIN}/artwork-exchange/native/v1`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request) }));
  return r.status === 200 ? r.json() : null;
}

// Loads a copy of these modules with one guard removed, to show a suite goes red
// without it. edits: [[file, exact source text, replacement], ...].
export async function mutant(edits) {
  const root = mkdtempSync(join(tmpdir(), "native-mutant-")), dir = join(root, "services/marketpass-media-storage"), here = fileURLToPath(new URL(".", import.meta.url));
  mkdirSync(dir, { recursive: true });
  symlinkSync(join(here, "../../scripts"), join(root, "scripts"));
  for (const f of readdirSync(here)) if (/\.(mjs|json)$/.test(f) && !f.startsWith("test-")) copyFileSync(join(here, f), join(dir, f));
  for (const [file, from, to] of edits) {
    const source = readFileSync(join(dir, file), "utf8");
    if (source.split(from).length !== 2) throw Error(`mutation target not found exactly once in ${file}: ${from}`);
    writeFileSync(join(dir, file), source.replace(from, () => to));
  }
  const load = (f) => import(pathToFileURL(join(dir, f)).href);
  return { load, authority: await load("native-delivery-authority.mjs"), exchange: await load("native-delivery-exchange.mjs"), runtime: await load("native-delivery-runtime.mjs"), dispose: () => rmSync(root, { recursive: true, force: true }) };
}
