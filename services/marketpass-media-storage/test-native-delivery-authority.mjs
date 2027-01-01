// node services/marketpass-media-storage/test-native-delivery-authority.mjs
// Synthetic fixtures only. Every refusal is planted against a passing baseline,
// so each pin is shown able to fail.
import { createNativeDeliveryAuthority, effectiveMarketpassPermission, pinsDigest, canonicalJson } from "./native-delivery-authority.mjs";
import { validateCrossPlatformArtwork, ARTWORK_CONTRACT } from "./cross-platform-artwork.mjs";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("✗", m); } };
const h = (c) => c.repeat(64);
const NOW = Date.parse("2027-01-01T12:00:00.000Z");
const LAYOUTS = ["L1", "L2", "L3", "L4", "L5", "L6", "L7", "L8"];
const auth = createNativeDeliveryAuthority({ approvedLayouts: LAYOUTS, producerOrigin: "https://producer.example", brand: "INFINITI" });

const vehicle = { vin: "5N1AL1HZ6VC346379", condition: "new", modelYear: 2027, make: "INFINITI", model: "QX60", trim: "AUTOGRAPH", paintCode: "KAD", roofCode: "G41", wheelCode: "W21", appearanceSha: h("a"), configurationSha: h("b") };
function base() {
  return {
    scope: { tenantId: "11111111-1111-4111-8111-111111111111", storeId: "22222222-2222-4222-8222-222222222222", instanceId: "33333333-3333-4333-8333-333333333333", vin: vehicle.vin },
    vehicle: { ...vehicle },
    policy: { superAdmin: { marketpass: "enabled" }, rooftop: { marketpass: "enabled" } },
    inStock: true, custodyVerified: true, vinPhotoAuthorized: true,
    artwork: {
      artworkId: "44444444-4444-4444-8444-444444444444", sourceKind: "factory", revision: "r7",
      matchedConfiguration: { modelYear: 2027, make: "INFINITI", model: "QX60", trim: "AUTOGRAPH", paintCode: "KAD", roofCode: "G41", wheelCode: "W21" },
      appearanceSha: h("a"), configurationSha: h("b"), compositionSha: h("c"), sourceSha: h("d"), backgroundSha: h("e"),
      rendition: { versionId: "55555555-5555-4555-8555-555555555555", objectSha: h("f"), mime: "image/png", byteCount: 2400000, width: 1920, height: 1080, profile: "wide-16x9", calibration: false },
      composition: { lighting: "dusk", position: "center", layout: "L3" },
    },
    registry: { artworkId: "44444444-4444-4444-8444-444444444444", headRevision: "r7", supersededBy: null, approved: true },
    revoked: new Set(), historicalGate: { ok: true, isHistorical: () => false },
    revisions: { platform: "1", rooftop: "2", preferences: "3", snapshot: "4", head: "5", custodySeq: "6", source: "s1", publication: "p1", media: "m1", policy: "po1", climate: "c1", sign: "sg1" },
    expiresAt: "2027-01-01T12:00:20.000Z",
    transport: { verified: true, origin: "https://producer.example" },
  };
}

// Baseline passes and is accepted by the shared validator unchanged.
const good = auth.deriveExpected(base(), NOW);
ok(good.ok === true, "baseline derives expected pins");
ok(good.publicationAuthorized === false && good.paidDispatch === false, "never authorizes publication or dispatch");
ok(/^[a-f0-9]{64}$/.test(good.pinsDigest), "pins digest is sha-256");
const raw = { contract: ARTWORK_CONTRACT, scope: good.expected.scope, condition: "new", placement: good.expected.placement, revisions: good.expected.revisions, identity: good.expected.identity, rendition: good.expected.rendition, disclosure: "Vehicle illustration — not actual VIN photography.", issuedAt: "2027-01-01T11:59:59.000Z", expiresAt: "2027-01-01T12:00:10.000Z" };
ok(validateCrossPlatformArtwork(JSON.parse(JSON.stringify(raw)), good.expected, NOW).ok === true, "shared validator accepts derived expected");
ok(validateCrossPlatformArtwork({ ...raw, rendition: { ...raw.rendition, width: 2560, height: 1440 } }, good.expected, NOW).ok === false, "validator rejects a response that differs from the pins");
ok(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] }) === '{"a":[2,{"c":2,"d":1}],"b":1}', "canonical json orders keys");
ok(pinsDigest({ a: 1, b: 2 }) === pinsDigest({ b: 2, a: 1 }), "digest independent of key order");

// Each plant must deny with its reason.
const plant = (name, reason, mut, fallback) => {
  const e = base(); mut(e); const r = auth.deriveExpected(e, NOW);
  ok(r.ok === false && r.reason === reason, `${name} -> ${reason} (got ${r.reason})`);
  if (fallback !== undefined) ok(r.fallback === fallback, `${name} fallback ${fallback} (got ${r.fallback})`);
};
plant("calibration 2560x1440", "rendition", (e) => Object.assign(e.artwork.rendition, { width: 2560, height: 1440 }));
plant("calibration flag at 1920", "rendition", (e) => { e.artwork.rendition.calibration = true; });
plant("resized 1919x1079", "rendition", (e) => Object.assign(e.artwork.rendition, { width: 1919, height: 1079 }));
plant("other profile", "rendition", (e) => { e.artwork.rendition.profile = "ultrawide-3440x1440"; });
for (const k of ["modelYear", "trim", "paintCode", "roofCode", "wheelCode", "model"]) plant(`mismatch ${k}`, "configuration-mismatch", (e) => { e.artwork.matchedConfiguration[k] = k === "modelYear" ? 2026 : "X"; }, "actual-vin-photo");
plant("appearance sha", "appearance-mismatch", (e) => { e.artwork.appearanceSha = h("9"); }, "actual-vin-photo");
plant("configuration sha", "appearance-mismatch", (e) => { e.vehicle.configurationSha = h("8"); }, "actual-vin-photo");
plant("no artwork", "unmatched", (e) => { e.artwork = null; }, "actual-vin-photo");
plant("no artwork, no VIN photo", "unmatched", (e) => { e.artwork = null; e.vinPhotoAuthorized = false; }, "neutral-scenery");
plant("other brand", "vehicle", (e) => { e.vehicle.make = "NISSAN"; });
plant("vin differs from scope", "vehicle", (e) => { e.vehicle.vin = "5N1AL1HZ6VC346370"; });
plant("used with factory art", "source-kind", (e) => { e.vehicle.condition = "used"; }, "actual-vin-photo");
plant("cpo with representative", "source-kind", (e) => { e.vehicle.condition = "cpo"; e.artwork.sourceKind = "representative"; }, "actual-vin-photo");
plant("used photo of another VIN", "vin-photo-mismatch", (e) => { e.vehicle.condition = "used"; e.artwork.sourceKind = "actual-enhanced"; e.artwork.vin = "5N1AL1HZ6VC346370"; });
plant("new with actual photo", "source-kind", (e) => { e.artwork.sourceKind = "actual-enhanced"; });
plant("lighting", "composition", (e) => { e.artwork.composition.lighting = "noon"; });
plant("position", "composition", (e) => { e.artwork.composition.position = "left"; });
plant("layout", "composition", (e) => { e.artwork.composition.layout = "L9"; });
plant("stale revision", "revision", (e) => { e.artwork.revision = "r6"; });
plant("superseded", "revision", (e) => { e.registry.supersededBy = "r8"; });
plant("unapproved", "revision", (e) => { e.registry.approved = false; });
plant("revoked object", "revoked", (e) => { e.revoked = new Set([h("f")]); });
plant("revocation list missing", "revoked", (e) => { e.revoked = []; });
plant("historical source", "historical", (e) => { e.historicalGate = { ok: true, isHistorical: (d) => d === h("d") }; });
plant("historical gate not loaded", "historical", (e) => { e.historicalGate = { ok: false }; });
plant("super admin off, rooftop on", "permission", (e) => { e.policy.superAdmin.marketpass = "disabled"; });
plant("rooftop off", "permission", (e) => { e.policy.rooftop.marketpass = "disabled"; });
plant("customer room grant only", "permission", (e) => { e.policy = { superAdmin: { customerRoom: "enabled" }, rooftop: { customerRoom: "enabled", inventory: "enabled" } }; });
plant("out of stock", "custody", (e) => { e.inStock = false; });
plant("wrong transport origin", "transport", (e) => { e.transport.origin = "https://other.example"; });
plant("expired", "expiry", (e) => { e.expiresAt = "2027-01-01T11:59:59.000Z"; });
plant("revision key missing", "revisions", (e) => { delete e.revisions.sign; });

// Used/CPO actual photography passes with null appearance pins.
{ const e = base(); e.vehicle.condition = "used"; e.artwork.sourceKind = "actual-enhanced"; e.artwork.vin = vehicle.vin;
  const r = auth.deriveExpected(e, NOW); ok(r.ok && r.expected.identity.appearanceSha === null && r.expected.identity.configurationSha === null, "used actual photo derives with null appearance pins"); }
ok(effectiveMarketpassPermission({ superAdmin: { marketpass: "enabled" } }) === false, "rooftop silence is not permission");
let threw = false; try { createNativeDeliveryAuthority({ approvedLayouts: LAYOUTS.slice(0, 7), producerOrigin: "https://p.example", brand: "INFINITI" }); } catch { threw = true; }
ok(threw, "fewer than eight layouts refused at construction");

console.log(`native-delivery-authority: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
