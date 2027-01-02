// Server-only producer authority for MarketPASS native desktop delivery.
// derive(target) reads every fact itself through the trusted ports and returns the
// expected pins. It accepts no evidence from the caller and never reads a response.
// No route, credentials, storage write, generation, dispatch or activation.
import { readFileSync } from "node:fs";
import { createArtworkExchangePorts } from "./artwork-exchange-runtime.mjs";
import { validateCrossPlatformArtwork } from "./cross-platform-artwork.mjs";
import { buildLineageGate, lineageReachesHistorical } from "./historical-digest-gate.mjs";
import {
  CALIBRATION_CANVAS, CONSUMER, NATIVE_DESKTOP, NATIVE_GATEWAY_AUDIENCE, NATIVE_PINS_CONTRACT, PLACEMENT, PRODUCER, REGISTERED_LAYOUTS, SCOPE_KEYS, SILENT_REFUSALS,
  compositionCode, crossPlatformExpected, pinsDigest, sha, slug, timestamp, token, uuid, validNativeRendition, validPins, validProducerOrigin, validRevisions, validTarget,
} from "./native-delivery-contract.mjs";

// Database functions this authority calls. The suite checks both lists against the
// SQL in this repository: every existing one is defined there, no pending one is.
export const EXISTING_READS = Object.freeze(["mp_artwork_exchange_authority", "mp_artwork_exchange_reference", "mp_effective_dealer_media_preferences", "mp_composition_resolve", "mp_rendition_approvals_current", "mp_generation_lineage_ancestry",
  "mp_native_delivery_vehicle", "mp_native_delivery_registry", "mp_native_delivery_digest_evidence", "mp_native_delivery_trust", "mp_native_delivery_layout_policy"]);
export const PENDING_READS = Object.freeze([]);

const MATCH_KEYS = ["model_year", "make", "model", "trim", "paint_code", "roof_code", "wheel_code"];
const MAX_AGE_MS = 30000, MAX_SKEW_MS = 5000, MAX_DIGESTS = 512;
const COMMITTED_PIN = JSON.parse(readFileSync(new URL("../../scripts/marketpass-media/artwork-repository-pin.json", import.meta.url), "utf8"));

class Refusal extends Error { constructor(reason) { super(reason); this.reason = reason; } }
const need = (ok, reason) => { if (ok !== true) throw new Refusal(reason); };
const row = (v) => { if (Array.isArray(v)) { if (v.length > 1) throw Error("ambiguous row"); v = v[0] ?? null; } if (v !== null && typeof v !== "object") throw Error("row"); return v; };

export function createNativeDeliveryAuthority(config, ports) {
  const { brand, environment, producerOrigin, historicalGate: gate } = config ?? {};
  const pin = config?.historicalPin ?? COMMITTED_PIN, deadlineMs = config?.deadlineMs ?? 2000;
  if (!validProducerOrigin(producerOrigin)) throw new Error("native-delivery: fixed producer origin required");
  if (!token(brand)) throw new Error("native-delivery: brand required");
  if (!slug(environment)) throw new Error("native-delivery: environment required");
  // Only the gate loadHistoricalDigests built from the pinned manifest; a bare predicate is refused.
  if (gate?.ok !== true || typeof gate.isHistorical !== "function" || gate.manifestSha256 !== pin.manifest_sha256 || gate.size !== pin.expected_records) throw new Error("native-delivery: pinned historical gate required");
  if (!["rpc", "now"].every((k) => typeof ports?.[k] === "function")) throw new Error("native-delivery: server ports required");
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > 10000) throw new Error("native-delivery: deadline");
  const { now } = ports;
  const exchange = createArtworkExchangePorts({ rpc: ports.rpc, now, deadlineMs });

  const bounded = (call) => new Promise((resolve, reject) => {
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(Error("deadline")); reject(Error("deadline")); }, deadlineMs);
    const options = Object.freeze({ signal: controller.signal, statementTimeoutMs: deadlineMs });
    Promise.resolve().then(() => call(options)).then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
  const read = (name, args) => bounded((o) => ports.rpc(name, args, o));
  const clock = () => { const n = now(); if (!Number.isSafeInteger(n) || n < 1e12) throw new Refusal("clock"); return n; };
  const fresh = (r) => { const at = timestamp(r?.as_of), n = clock(); need(at >= n - MAX_AGE_MS && at <= n + MAX_SKEW_MS, "evidence-stale"); };

  // Revocation, calibration and history for exactly the digests asked about. A missing,
  // repeated or extra row is incomplete evidence, never a clean answer.
  async function digestEvidence(tenantId, digests) {
    const wanted = [...new Set(digests)];
    need(wanted.length > 0 && wanted.length <= MAX_DIGESTS && wanted.every(sha), "lineage");
    need(!wanted.some((d) => gate.isHistorical(d)), "historical");
    const rows = await read("mp_native_delivery_digest_evidence", { p_tenant: tenantId, p_digests: wanted });
    need(Array.isArray(rows), "evidence-unavailable");
    const by = new Map(rows.map((r) => [r?.sha256, r]));
    need(rows.length === wanted.length && by.size === wanted.length && wanted.every((d) => by.has(d)), "lineage");
    for (const r of rows) {
      fresh(r);
      need(r.revoked === false, "revoked");
      need(r.calibration === false && !(r.width === CALIBRATION_CANVAS.width && r.height === CALIBRATION_CANVAS.height), "calibration");
    }
    return by;
  }

  // Certifies an object and everything it was made from: each ancestor is recorded,
  // attested, not historical, not revoked and explicitly not a calibration render.
  async function certify({ tenantId, objectSha, sourceSha, backgroundSha, compositionSha = null }) {
    const roots = [objectSha, sourceSha, backgroundSha];
    need(uuid(tenantId) && roots.every(sha) && (compositionSha === null || sha(compositionSha)), "lineage");
    const edges = await read("mp_generation_lineage_ancestry", { p_roots: roots });
    need(Array.isArray(edges) && edges.length <= MAX_DIGESTS && edges.every((e) => sha(e?.child_sha) && sha(e?.parent_sha)), "lineage");
    const lineage = [...new Set([...roots, ...edges.flatMap((e) => [e.child_sha, e.parent_sha])])].sort();
    const by = await digestEvidence(tenantId, compositionSha === null ? lineage : [...lineage, compositionSha]);
    // What the server vouches for is read apart from the records it vouches for.
    const vouched = await read("mp_native_delivery_trust", { p_digests: lineage });
    need(Array.isArray(vouched) && vouched.every((v) => ["receipt", "registry"].includes(v?.kind) && lineage.includes(v.sha256) && (v.kind === "registry" || sha(v.reference))), "lineage");
    const registry = new Set(vouched.filter((v) => v.kind === "registry").map((v) => v.sha256));
    const receipts = new Map(vouched.filter((v) => v.kind === "receipt").map((v) => [v.reference, v.sha256]));
    const records = Object.fromEntries(lineage.map((d) => { const r = by.get(d); return [d, { origin: r.origin, providerReceiptSha256: r.provider_receipt_sha256, registryId: r.registry_id, registrySha256: r.registry_sha256 }]; }));
    const walk = buildLineageGate({ gate, ancestryRows: edges, records, registry, receipts });
    need(lineageReachesHistorical(gate, roots, walk.parentsOf, { rootAttested: walk.rootAttested }).clean, "lineage");
    // A composite that does not descend from its own pinned vehicle and background contradicts them.
    const made = new Set(), queue = [objectSha];
    while (queue.length) for (const p of walk.parentsOf(queue.pop()) ?? []) if (!made.has(p)) { made.add(p); queue.push(p); }
    need(made.has(sourceSha) && made.has(backgroundSha), "lineage");
    return pinsDigest({ lineage, edges: edges.map((e) => `${e.child_sha}>${e.parent_sha}`).sort() });
  }

  // What the byte gateway re-certifies on each of its two reads. Its request carries neither the composition digest
  // nor the approval to deliver it, so both are taken from the registry's current record for this version, never
  // from the caller: a composite whose digest or delivery approval was withdrawn after the signature is not served.
  async function current({ tenantId, storeId, versionId, objectSha, sourceSha, backgroundSha }) {
    need(uuid(tenantId) && uuid(storeId) && uuid(versionId), "registry");
    const cur = row(await read("mp_native_delivery_registry", { p_tenant: tenantId, p_store: storeId, p_version: versionId }));
    need(cur !== null, "registry");
    fresh(cur);
    need(cur.tenant_id === tenantId && cur.version_id === versionId && cur.object_sha === objectSha && cur.source_sha === sourceSha && cur.background_sha === backgroundSha, "registry");
    need(cur.superseded_by === null, "registry");
    need(cur.calibration === false, "calibration");
    need(sha(cur.composition_sha) && typeof cur.composition_code === "string" && Array.isArray(cur.approved_layouts) && cur.approved_layouts.length > 0 && cur.approved_layouts.every((x) => REGISTERED_LAYOUTS.includes(x)), "composition");
    need(cur.object_status === "approved" && cur.background_status === "approved" && cur.storage_verified === true, "approval");
    return certify({ tenantId, objectSha, sourceSha, backgroundSha, compositionSha: cur.composition_sha });
  }

  async function readGrant(t) {
    const s = t.scope;
    const a = row(await read("mp_artwork_exchange_authority", { p_tenant: s.tenantId, p_store: s.storeId, p_instance: s.instanceId, p_vin: s.vin, p_app: PLACEMENT.app, p_channel: t.channel, p_profile: t.profile, p_grant: t.grantId }));
    need(a?.verified === true && a.entitled === true && a.placement_authorized === true && a.grant_revision === t.grantRevision && a.mapping_revision === t.mappingRevision, "grant");
    need(a.custody_verified === true && a.in_stock === true && uuid(a.stay_id), "custody");
    need(a.current === true, "grant");
    return { stayId: a.stay_id, expiresMs: Date.parse(a.expires_at) };
  }

  async function assemble(t, fallback) {
    const s = t.scope, grant = await readGrant(t), stay = grant.stayId;
    const scoped = { p_tenant: s.tenantId, p_store: s.storeId };

    // Super Admin and rooftop controls, already narrowed by the database: a channel is
    // listed only when the platform allows it and the rooftop kept it on.
    const prefs = row(await read("mp_effective_dealer_media_preferences", scoped));
    need(prefs?.reason === "resolved" && prefs.fenceCurrent === true && Array.isArray(prefs.channels) && prefs.channels.includes(t.channel), "permission");
    fallback.value = "neutral-scenery";

    const v = row(await read("mp_native_delivery_vehicle", { ...scoped, p_stay: stay }));
    need(v !== null, "vehicle");
    fresh(v);
    need(v.tenant_id === s.tenantId && v.store_id === s.storeId && v.stay_id === stay && v.instance_id === s.instanceId && v.vin === s.vin && ["new", "used", "cpo"].includes(v.condition), "vehicle");
    if (v.photo_authorized === true && v.photo_vin === s.vin && sha(v.photo_sha)) {
      try { await digestEvidence(s.tenantId, [v.photo_sha]); fallback.value = "actual-vin-photo"; } catch { /* an unproven photo is never offered */ }
    }
    // Only factory artwork is matched by configuration, so only a new vehicle needs the OEM decode and its codes.
    const known = v.condition === "new" ? MATCH_KEYS : MATCH_KEYS.slice(0, 3);
    need(v.make === brand && known.every((k) => v[k] !== undefined && v[k] !== null && v[k] !== "") && (v.condition !== "new" || v.decode_verified === true), "vehicle");
    const mode = { new: prefs.newMode, used: prefs.usedMode, cpo: prefs.cpoMode }[v.condition];
    need((v.condition === "new" ? ["factory"] : ["actual-enhanced", "intelligent"]).includes(mode), "permission");

    // The layout is Super Admin's allowed set, then the rooftop's own choice inside it.
    const l = row(await read("mp_native_delivery_layout_policy", { ...scoped, p_condition: v.condition }));
    need(l !== null, "permission");
    fresh(l);
    need(l.tenant_id === s.tenantId && l.store_id === s.storeId && l.condition === v.condition && Array.isArray(l.platform_layouts) && l.platform_layouts.every((x) => REGISTERED_LAYOUTS.includes(x)), "permission");
    // An explicit null says AutoLabels holds no rooftop choice: Super Admin's set is then the whole rule.
    need(l.platform_layouts.includes(l.rooftop_layout === null ? t.composition.layout : l.rooftop_layout), "permission");
    need(l.rooftop_layout === null || t.composition.layout === l.rooftop_layout, "composition");

    // Lighting and position are the composition the rooftop selected, resolved by the database.
    const code = compositionCode(t.composition);
    const c = row(await read("mp_composition_resolve", { ...scoped, p_stay: stay, p_channel: t.channel, p_device: NATIVE_DESKTOP.deviceProfile }));
    need(c?.composition === code, "composition");

    const ref = await exchange.readReference({ scope: s, channel: t.channel, profile: t.profile, grantId: t.grantId, expiresMs: clock() + 15000 });
    need(ref !== null, "unmatched");
    const e = ref.expected, i = e.identity, r = e.rendition;
    need(["transportVerified", "current", "entitled", "placementAuthorized", "custodyVerified", "inStock"].every((k) => e[k] === true), "evidence-stale");
    need(SCOPE_KEYS.every((k) => e.scope[k] === s[k]) && e.condition === v.condition, "vehicle");
    need(v.condition === "new" ? i.sourceKind === "factory" : i.sourceKind === "actual-enhanced", "source-kind");
    need(validNativeRendition(r), "rendition");
    need(validRevisions(e.revisions), "revisions");
    need(e.revisions.platform === prefs.platformRevision && e.revisions.rooftop === prefs.rooftopRevision && e.revisions.preferences === prefs.preferenceRevision, "evidence-stale");

    const g = row(await read("mp_native_delivery_registry", { ...scoped, p_version: r.versionId }));
    need(g !== null, "registry");
    fresh(g);
    need(g.tenant_id === s.tenantId && g.version_id === r.versionId && g.artwork_id === i.artworkId && g.object_sha === r.objectSha && g.source_sha === i.sourceSha && g.background_sha === i.backgroundSha && g.composition_sha === i.compositionSha, "registry");
    need(g.head_revision === e.revisions.head && g.artwork_revision === e.revisions.head && g.superseded_by === null, "registry");
    need(g.calibration === false, "calibration");
    need(g.composition_code === code && Array.isArray(g.approved_layouts) && g.approved_layouts.includes(t.composition.layout), "composition");
    need(g.object_status === "approved" && g.background_status === "approved" && g.storage_verified === true, "approval");
    if (v.condition === "new") {
      const m = g.matched_configuration;
      need(!!m && MATCH_KEYS.every((k) => m[k] === v[k]) && i.appearanceSha === v.appearance_sha && i.configurationSha === v.configuration_sha, "configuration-mismatch");
    } else need(g.photo_vin === s.vin, "vin-photo-mismatch");

    // The approved binding must be this rendition, and master, background and rendition approvals current.
    need(c.status === "available" && c.renditionId === i.artworkId && c.deviceProfile === NATIVE_DESKTOP.deviceProfile, "registry");
    need(await read("mp_rendition_approvals_current", { p_tenant: s.tenantId, p_rendition: i.artworkId, p_policy: e.revisions.policy }), "approval");
    const ancestrySha256 = await certify({ tenantId: s.tenantId, objectSha: r.objectSha, sourceSha: i.sourceSha, backgroundSha: i.backgroundSha, compositionSha: i.compositionSha });

    const pins = {
      contract: NATIVE_PINS_CONTRACT, issuer: PRODUCER, audience: CONSUMER, environment, producerOrigin, gatewayAudience: NATIVE_GATEWAY_AUDIENCE,
      scope: { ...e.scope }, condition: e.condition, placement: { ...PLACEMENT },
      grant: { grantId: t.grantId, grantRevision: t.grantRevision, mappingRevision: t.mappingRevision },
      revisions: { ...e.revisions }, identity: { ...i }, rendition: { ...r },
      composition: { ...t.composition, code, registryRevision: g.head_revision },
      lineage: { historicalManifestSha256: gate.manifestSha256, ancestrySha256 },
    };
    need(validPins(pins), "registry");
    const at = clock(), expiresMs = Math.min(grant.expiresMs, timestamp(ref.raw.expiresAt), timestamp(e.expiresAt));
    need(expiresMs > at, "expiry");
    // The fenced lookup's record must equal the pins read from the primary tables.
    const same = validateCrossPlatformArtwork(ref.raw, crossPlatformExpected(pins, e.expiresAt), at);
    need(same.ok, same.reason === "expiry" ? "expiry" : "reference");
    return { pins, reference: ref.raw, stayId: stay, expiresMs };
  }

  const refuse = (reason, fallback) => Object.freeze({ ok: false, reason, fallback: SILENT_REFUSALS.includes(reason) ? null : fallback, publicationAuthorized: false, paidDispatch: false });

  return Object.freeze({
    environment, producerOrigin,
    async derive(target) {
      if (!validTarget(target) || target.environment !== environment || target.producerOrigin !== producerOrigin) return refuse("request", null);
      const t = structuredClone(target), fallback = { value: null };
      try {
        const d = await assemble(t, fallback), digest = pinsDigest(d.pins);
        if (t.operation === "deliver") need(t.registryRevision === d.pins.composition.registryRevision && t.pinsDigest === digest, "pins-stale");
        return Object.freeze({ ok: true, pins: Object.freeze(d.pins), pinsDigest: digest, reference: d.reference, stayId: d.stayId, expiresMs: d.expiresMs, fallback: fallback.value, publicationAuthorized: false, paidDispatch: false });
      } catch (e) { return refuse(e instanceof Refusal ? e.reason : "evidence-unavailable", fallback.value); }
    },
    // For the byte gateway, which re-certifies on both of its authorization reads.
    async certified(version) { try { await current(version); return true; } catch { return false; } },
  });
}
