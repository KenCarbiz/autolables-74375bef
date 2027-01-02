// The planted defects. Each starts from a world that delivers, changes one thing and
// names the refusal it must produce. The suite runs all of them; the fixture builder
// publishes the first one of every refusal class. H1, H2, H3 and M name the review finding.
import { HISTORICAL, VIN, digest, id } from "./native-delivery-test-fixtures.mjs";

const PHOTO = "actual-vin-photo", NEUTRAL = "neutral-scenery";
const both = (w, k, v) => { w.rows.reference[`raw_${k}`] = v; w.rows.reference[`expected_${k}`] = v; };
const row = (w, name) => w.rows.digests.get(w.digests[name]);
const late = "2027-01-04T14:59:00.000Z", ahead = "2027-01-04T15:01:00.000Z", impossible = "2027-13-01T12:00:00.000Z";
const p = (finding, name, reason, mutate, fallback = PHOTO, world = {}) => ({ finding, name, reason, mutate, fallback, world });

export const PLANTS = Object.freeze([
  // H1: what was requested against what is independently authorized.
  p("H1", "requested layout is not the rooftop's layout", "composition", (w) => { w.rows.layout.rooftop_layout = "02-advisor"; }),
  p("H1", "requested lighting is not the selected composition", "composition", (w) => { w.rows.composition.composition = "MP-01"; }),
  p("H1", "requested position is not the selected composition", "composition", (w) => { w.rows.composition.composition = "MP-04"; }),
  p("H1", "artwork registered under another composition", "composition", (w) => { w.rows.registry.composition_code = "MP-04"; }),
  p("H1", "artwork not approved for the requested layout", "composition", (w) => { w.rows.registry.approved_layouts = ["02-advisor"]; }),
  p("H1", "registry head differs from revisions.head", "registry", (w) => { w.rows.registry.head_revision = "8"; }),
  p("H1", "artwork revision differs from revisions.head", "registry", (w) => { w.rows.registry.artwork_revision = "6"; }),
  p("H1", "superseded head", "registry", (w) => { w.rows.registry.superseded_by = id(12); }),
  p("H1", "registry names another tenant", "registry", (w) => { w.rows.registry.tenant_id = id(99); }),
  p("H1", "registry object digest differs", "registry", (w) => { w.rows.registry.object_sha = digest("other"); }),
  p("H1", "registry background digest differs", "registry", (w) => { w.rows.registry.background_sha = digest("other"); }),
  p("H1", "vehicle record for another inventory instance", "vehicle", (w) => { w.rows.vehicle.instance_id = id(99); }, NEUTRAL),
  p("H1", "vehicle record for another VIN", "vehicle", (w) => { w.rows.vehicle.vin = "TESTCAR1234567891"; }, NEUTRAL),
  p("H1", "reference for another rooftop", "vehicle", (w) => both(w, "store_id", id(99))),
  p("H1", "grant revision moved", "grant", (w) => { w.rows.authority.grant_revision = "5"; }, null),
  p("H1", "mapping revision moved", "grant", (w) => { w.rows.authority.mapping_revision = "3"; }, null),

  // H2: every applicable digest, every ancestor, no calibration, current approvals.
  p("H2", "revoked background", "revoked", (w) => { row(w, "background").revoked = true; }),
  p("H2", "revoked composite object", "revoked", (w) => { row(w, "object").revoked = true; }),
  p("H2", "revoked vehicle source", "revoked", (w) => { row(w, "source").revoked = true; }),
  p("H2", "revoked intermediate ancestor", "revoked", (w) => { row(w, "master").revoked = true; }),
  p("H2", "revoked composition identity", "revoked", (w) => { row(w, "composition").revoked = true; }),
  p("H2", "revocation state not stated", "revoked", (w) => { row(w, "background").revoked = null; }),
  p("H2", "ancestor is a calibration render", "calibration", (w) => { row(w, "master").calibration = true; }),
  p("H2", "ancestor calibration flag absent", "calibration", (w) => { delete row(w, "master").calibration; }),
  p("H2", "ancestor is on the 2560x1440 calibration canvas but flagged false", "calibration", (w) => { Object.assign(row(w, "master"), { width: 2560, height: 1440 }); }),
  p("H2", "historical ancestor", "historical", (w) => { w.rows.edges.push({ child_sha: w.digests.source, parent_sha: HISTORICAL }); }),
  p("H2", "digest evidence missing for an ancestor", "lineage", (w) => { w.rows.digests.delete(w.digests.master); }),
  p("H2", "digest evidence repeated", "lineage", (w) => { w.replaceDigests = (a) => (a.p_digests.length > 1 ? [...a.p_digests, a.p_digests[0]].map((x) => w.rows.digests.get(x)) : null); }),
  p("H2", "digest evidence stale", "evidence-stale", (w) => { row(w, "background").as_of = late; }),
  p("H2", "digest evidence from the future", "evidence-stale", (w) => { row(w, "background").as_of = ahead; }),
  p("H2", "parentless ancestor without an attestation", "lineage", (w) => { row(w, "source").origin = null; }),
  p("H2", "provider receipt not held by the server", "lineage", (w) => { w.trust.receipts.clear(); }),
  p("H2", "trust row for a digest nobody asked about", "lineage", (w) => { w.trust.registry.add(digest("stranger")); }),
  p("H2", "composite not descended from its background", "lineage", (w) => { w.rows.edges = w.rows.edges.filter((e) => e.parent_sha !== w.digests.background); }),
  p("H2", "composite not descended from its vehicle source", "lineage", (w) => { w.rows.edges = w.rows.edges.filter((e) => e.parent_sha !== w.digests.source); const r = digest("receipt-master"); w.trust.receipts.set(r, w.digests.master); Object.assign(row(w, "master"), { origin: "original-provider-generation", provider_receipt_sha256: r }); }),
  p("H2", "lineage cycle", "lineage", (w) => { w.rows.edges.push({ child_sha: w.digests.source, parent_sha: w.digests.object }); }),
  p("H2", "malformed ancestry row", "lineage", (w) => { w.rows.edges.push({ child_sha: w.digests.source, parent_sha: null }); }),
  p("H2", "background approval withdrawn", "approval", (w) => { w.rows.registry.background_status = "revoked"; }),
  p("H2", "object approval withdrawn", "approval", (w) => { w.rows.registry.object_status = "pending"; }),
  p("H2", "stored object not verified", "approval", (w) => { w.rows.registry.storage_verified = null; }),
  p("H2", "database approvals not current", "approval", (w) => { w.rows.approvals = false; }),
  p("H2", "registry record stale", "evidence-stale", (w) => { w.rows.registry.as_of = late; }),
  p("H2", "revocation read unavailable", "evidence-unavailable", (w) => { w.onCall = (n, c) => { if (n === "mp_native_delivery_digest_evidence" && c > 1) throw Error("down"); }; }),

  // H3: the port reads inventory, policy, approval and the reference itself.
  p("H3", "vehicle sold", "custody", (w) => { w.rows.authority.in_stock = false; w.rows.authority.current = false; }, null),
  p("H3", "custody not verified", "custody", (w) => { w.rows.authority.custody_verified = false; w.rows.authority.current = false; }, null),
  p("H3", "platform or rooftop controls closed", "permission", (w) => { w.rows.preferences = { ...w.rows.preferences, channels: [], reason: "disabled", fenceCurrent: false }; }, null),
  p("H3", "only Customer Room and Inventory channels granted", "permission", (w) => { w.rows.preferences.channels = ["customer-room", "website-vdp"]; }, null),
  p("H3", "rooftop preference older than the platform control", "permission", (w) => { w.rows.preferences.fenceCurrent = false; }, null),
  p("H3", "rooftop layout outside Super Admin's set", "permission", (w) => { w.rows.layout.platform_layouts = ["02-advisor"]; }),
  p("H3", "no rooftop layout recorded and the requested one outside Super Admin's set", "permission", (w) => { w.rows.layout.rooftop_layout = null; w.rows.layout.platform_layouts = ["02-advisor"]; }),
  p("H3", "rooftop layout field absent", "permission", (w) => { delete w.rows.layout.rooftop_layout; }),
  p("H3", "new vehicle without a verified OEM decode", "vehicle", (w) => { w.rows.vehicle.decode_verified = false; }),
  p("H3", "new vehicle with an unrecorded paint code", "vehicle", (w) => { w.rows.vehicle.paint_code = null; }),
  p("H3", "factory artwork not permitted by policy", "permission", (w) => { w.rows.preferences.newMode = "original"; }),
  p("H3", "control revision moved after the reference", "evidence-stale", (w) => { w.rows.preferences.rooftopRevision = "99"; }),
  p("H3", "no approved artwork", "unmatched", (w) => { w.rows.reference = null; }),
  p("H3", "no approved artwork and no authorized VIN photo", "unmatched", (w) => { w.rows.reference = null; w.rows.vehicle.photo_authorized = false; }, NEUTRAL),
  p("H3", "VIN photo belongs to another VIN", "unmatched", (w) => { w.rows.reference = null; w.rows.vehicle.photo_vin = "TESTCAR1234567891"; }, NEUTRAL),
  p("H3", "VIN photo revoked", "unmatched", (w) => { w.rows.reference = null; row(w, "photo").revoked = true; }, NEUTRAL),
  p("H3", "approved binding is another rendition", "registry", (w) => { w.rows.composition.renditionId = id(98); }),
  p("H3", "approved binding withdrawn", "registry", (w) => { w.rows.composition.status = "fallback"; }),
  p("H3", "fenced lookup disagrees with the primary record", "reference", (w) => { w.rows.reference.raw_object_sha = digest("other"); }),
  p("H3", "evidence function missing", "evidence-unavailable", (w) => { w.onCall = (n) => { if (n === "mp_native_delivery_registry") throw Error("missing"); }; }),
  p("H2", "trust read unavailable", "evidence-unavailable", (w) => { w.onCall = (n) => { if (n === "mp_native_delivery_trust") throw Error("down"); }; }),

  // Medium findings and the standing rules.
  p("M", "non-numeric head revision", "revisions", (w) => both(w, "head", "r7")),
  p("M", "zero snapshot revision", "revisions", (w) => both(w, "snapshot", "0")),
  p("M", "non-canonical source revision", "revisions", (w) => both(w, "source", "source 1")),
  p("M", "impossible calendar date", "evidence-stale", (w) => { w.rows.registry.as_of = impossible; }),
  p("M", "calibration flag absent", "calibration", (w) => { delete w.rows.registry.calibration; }),
  p("M", "calibration flag ambiguous", "calibration", (w) => { w.rows.registry.calibration = "false"; }),
  p("M", "calibration flag true", "calibration", (w) => { w.rows.registry.calibration = true; }),
  p("M", "unregistered layout in the platform set", "permission", (w) => { w.rows.layout.platform_layouts.push("09-new"); }),
  p("rule", "calibration canvas 2560x1440", "rendition", (w) => { both(w, "width", 2560); both(w, "height", 1440); }),
  p("rule", "one pixel short", "rendition", (w) => both(w, "height", 1079)),
  p("rule", "PNG object", "rendition", (w) => both(w, "mime", "image/png")),
  ...["model_year", "model", "trim", "paint_code", "roof_code", "wheel_code"].map((k) => p("rule", `${k} differs from the artwork`, "configuration-mismatch", (w) => { w.rows.registry.matched_configuration[k] = k === "model_year" ? 2026 : "X"; })),
  p("rule", "exterior appearance differs", "configuration-mismatch", (w) => { w.rows.vehicle.appearance_sha = digest("other"); }),
  p("rule", "another brand", "vehicle", (w) => { w.rows.vehicle.make = "NISSAN"; }),
  p("rule", "used vehicle with factory artwork", "source-kind", (w) => { both(w, "source_kind", "factory"); }, PHOTO, { condition: "used" }),
  p("rule", "CPO vehicle with representative artwork", "source-kind", (w) => { both(w, "source_kind", "representative"); }, PHOTO, { condition: "cpo" }),
  p("rule", "used photograph of another VIN", "vin-photo-mismatch", (w) => { w.rows.registry.photo_vin = "TESTCAR1234567891"; }, PHOTO, { condition: "used" }),
  p("rule", "authority expired", "expiry", (w) => { w.rows.authority.expires_at = "2027-01-04T14:59:59.000Z"; }),
]);
if (new Set(PLANTS.map((x) => x.name)).size !== PLANTS.length || VIN.length !== 17) throw Error("plants");
