// Camera calibration evidence for the generation program. Read-only: it never
// writes the database. A value counts only when it is verified (measurement
// evidence digest, a measurer and a different independent reviewer); estimates
// are reported and never become a registration.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";

const here = (p) => new URL(p, import.meta.url);
const SHA = /^[a-f0-9]{64}$/;
const ACTOR = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{1,79}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// physical-survey: measured on a real capture rig; virtual-reference-capture: set
// exactly in a published virtual scene (scene digest); image-estimate: fitted to
// marks on a rendered reference, which can only ever be an estimate.
const METHOD_KINDS = ["physical-survey", "virtual-reference-capture", "image-estimate"];
const BOX = ["vehicle_box", "text_overlay_box", "logo_exclusion_box", "crop_guard_box"];
const OBJECT_FIELDS = {
  ground_plane: (v) => Array.isArray(v) && v.length === 9 && v.every(Number.isFinite) && v[8] !== 0,
  shadow: (v) => v && typeof v === "object" && Object.keys(v).sort().join() === "azimuth_deg,elevation_deg,softness_px"
    && v.azimuth_deg >= -180 && v.azimuth_deg <= 180 && v.elevation_deg > 0 && v.elevation_deg <= 90 && v.softness_px >= 0 && v.softness_px <= 512,
  reflection: (v) => v && typeof v === "object" && Object.keys(v).sort().join() === "falloff_px,reflectance"
    && v.reflectance >= 0 && v.reflectance <= 1 && v.falloff_px >= 0 && v.falloff_px <= 4096,
};

export const canonical = (v) => JSON.stringify(v, (_, x) => x && typeof x === "object" && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x);
export const sha256 = (v) => createHash("sha256").update(canonical(v)).digest("hex");

export function loadInputs() {
  const spec = JSON.parse(readFileSync(here("./camera-calibration-spec-v1.json"), "utf8"));
  const contract = JSON.parse(readFileSync(here("./composition-contract-v1.json"), "utf8"));
  const native = JSON.parse(readFileSync(here("./native-screen-profiles-r2.pinned.json"), "utf8"));
  return {spec, contract, native};
}

export function validateSpec(spec, contract, native) {
  if (spec?.schema !== "mp-camera-calibration-spec-v1" || spec.approved !== false || spec.production_eligible !== false)
    throw Error("calibration spec must stay unapproved and ineligible");
  if (spec.composition_contract?.revision !== contract.revision) throw Error("composition contract revision mismatch");
  if (spec.native_profiles?.revision !== native.revision) throw Error("native profile revision mismatch");
  const dims = new Map(native.profiles.map((p) => [p.id, p]));
  const contractCams = new Map(contract.camera_profiles.map((c) => [c.id, c]));
  const seen = new Set();
  for (const cam of spec.cameras) {
    if (seen.has(cam.id)) throw Error("duplicate camera: " + cam.id);
    seen.add(cam.id);
    for (const id of cam.native_profiles) if (!dims.has(id)) throw Error("unknown native profile: " + id);
    if (cam.destination === "customer-room") {
      if (contractCams.has(cam.id) || cam.held !== "customer-room-design-pending") throw Error("Customer Room camera must stay independent and held");
      if (!cam.native_profiles.every((id) => dims.get(id).family === "customer-room-signature")) throw Error("Customer Room camera uses another destination's geometry");
      continue;
    }
    const c = contractCams.get(cam.id);
    if (!c || c.family !== cam.family || c.wheels !== cam.wheels) throw Error("camera not in the composition contract: " + cam.id);
    const codes = contract.compositions.filter((x) => x.camera_profile === cam.id).map((x) => x.code).sort();
    if (codes.join() !== [...cam.compositions].sort().join()) throw Error("camera compositions mismatch: " + cam.id);
    const allowed = contract.device_profiles.by_family[cam.family];
    for (const id of cam.native_profiles) if (!allowed.includes(id)) throw Error("profile outside camera family: " + id);
  }
  for (const c of contractCams.keys()) if (!seen.has(c)) throw Error("contract camera missing from spec: " + c);
  return true;
}

function fieldValid(spec, cam, field, value) {
  if (field === "safe_area") {
    if (!value || typeof value !== "object" || Object.keys(value).sort().join() !== [...BOX].sort().join()) return false;
    return BOX.every((k) => Array.isArray(value[k]) && value[k].length === 4 && value[k].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)
      && value[k][0] + value[k][2] <= 1 && value[k][1] + value[k][3] <= 1 && value[k][2] > 0 && value[k][3] > 0);
  }
  const f = spec.fields[field];
  if (!f) return false;
  if (OBJECT_FIELDS[field]) return OBJECT_FIELDS[field](value);
  if (!Number.isFinite(value) || value < f.min || value > f.max) return false;
  if (field === "steering_deg") return cam.wheels === "straight" ? value === 0 : value !== 0;
  return true;
}

// Each measurement: {camera, field, native_profile?, value, status, evidence_sha256?, measured_by, reviewed_by?, reviewed_on?, method}
export function evaluate(spec, measurements) {
  const cams = new Map(spec.cameras.map((c) => [c.id, c]));
  const errors = [];
  const cells = new Map();
  for (const [i, m] of measurements.entries()) {
    const at = `measurement ${i}`;
    const cam = cams.get(m?.camera);
    if (!cam) { errors.push(`${at}: unknown camera`); continue; }
    const isSafe = m.field === "safe_area";
    if (isSafe ? !cam.native_profiles.includes(m.native_profile) : (m.native_profile !== undefined || !spec.fields[m.field])) { errors.push(`${at}: field or profile`); continue; }
    if (!["estimated", "verified"].includes(m.status) || !ACTOR.test(m.measured_by ?? "") || typeof m.method !== "string" || m.method.trim().length < 3) { errors.push(`${at}: shape`); continue; }
    if (!METHOD_KINDS.includes(m.method_kind)) { errors.push(`${at}: method_kind must be one of ${METHOD_KINDS.join(", ")}`); continue; }
    if (m.status === "verified" && m.method_kind === "image-estimate") { errors.push(`${at}: a value estimated from an image can never be verified`); continue; }
    if (m.method_kind === "virtual-reference-capture" && !SHA.test(m.scene_sha256 ?? "")) { errors.push(`${at}: a virtual capture names its scene digest`); continue; }
    if (!fieldValid(spec, cam, m.field, m.value)) { errors.push(`${at}: ${m.field} out of range for ${cam.id}`); continue; }
    if (m.status === "verified") {
      if (!SHA.test(m.evidence_sha256 ?? "")) { errors.push(`${at}: verified without evidence digest`); continue; }
      if (!ACTOR.test(m.reviewed_by ?? "") || m.reviewed_by === m.measured_by) { errors.push(`${at}: verified without an independent reviewer`); continue; }
      if (!DAY.test(m.reviewed_on ?? "")) { errors.push(`${at}: review date`); continue; }
    } else if (m.reviewed_by !== undefined) { errors.push(`${at}: an estimate cannot carry a review`); continue; }
    const key = [m.camera, m.field, m.native_profile ?? ""].join("|");
    const cell = cells.get(key) ?? {verified: null, estimates: []};
    if (m.status === "verified") {
      if (cell.verified && canonical(cell.verified.value) !== canonical(m.value)) errors.push(`${at}: conflicting verified values for ${key}`);
      else cell.verified = m;
    } else cell.estimates.push(m);
    cells.set(key, cell);
  }
  const cameras = spec.cameras.map((cam) => {
    const required = [...Object.keys(spec.fields).filter((f) => spec.fields[f].required).map((f) => [f, ""]),
      ...cam.native_profiles.map((p) => ["safe_area", p])];
    const fields = required.map(([field, profile]) => {
      const c = cells.get([cam.id, field, profile].join("|"));
      return {field, native_profile: profile || null, state: c?.verified ? "verified" : c?.estimates.length ? "estimated" : "unmeasured",
        value: c?.verified?.value ?? null, estimate: c?.verified ? null : c?.estimates.at(-1)?.value ?? null};
    });
    const missing = fields.filter((f) => f.state !== "verified");
    return {id: cam.id, destination: cam.destination, wheels: cam.wheels, held: cam.held ?? null,
      complete: missing.length === 0, missing: missing.map((f) => f.native_profile ? `${f.field}@${f.native_profile}` : f.field), fields};
  });
  return {errors, cameras};
}

// The database registration for one camera, or the reasons it is withheld.
// Only verified values are used; the spec reference digests exactly those values.
export function registration(spec, measurements, cameraId) {
  const {errors, cameras} = evaluate(spec, measurements);
  const cam = cameras.find((c) => c.id === cameraId);
  if (!cam) return {register: false, reasons: ["unknown camera"]};
  const reasons = [...errors.filter((e) => e.includes(cameraId))];
  if (errors.length) reasons.push("measurement set has errors");
  if (cam.held) reasons.push(cam.held);
  if (!cam.complete) reasons.push("unverified: " + cam.missing.join(", "));
  if (reasons.length) return {register: false, reasons};
  const v = Object.fromEntries(cam.fields.map((f) => [f.native_profile ? `safe_area@${f.native_profile}` : f.field, f.value]));
  const specRef = "mp-camera-calibration-spec-v1:" + sha256({revision: spec.revision, camera: cameraId, values: v});
  return {register: true, reasons: [], spec_ref: specRef, values: v,
    call: ["mp_generation_record_calibration", cameraId, cam.wheels, v.vehicle_yaw_deg, v.camera_height_m, v.focal_length_mm, v.steering_deg, specRef],
    then: "Super Admin submits camera evidence for the resulting geometry fingerprint; a different Super Admin reviews it (mp_admin_submit_camera_evidence / mp_admin_review_camera_evidence)."};
}

export function evidencePacket(spec, measurements) {
  const {errors, cameras} = evaluate(spec, measurements);
  const lines = [`# Camera calibration evidence packet (${spec.revision})`, "",
    "For owner review. Nothing here is registered; a camera can be registered only when every required value is verified by an independent reviewer.", "",
    `Measurement records: ${measurements.length}. Errors: ${errors.length}.`, ""];
  for (const e of errors) lines.push(`- ERROR ${e}`);
  for (const c of cameras) {
    const r = registration(spec, measurements, c.id);
    lines.push("", `## ${c.id} (${c.destination}, ${c.wheels} wheels)${c.held ? " - HELD: " + c.held : ""}`, "",
      `Registration: ${r.register ? "ready, " + r.spec_ref : "withheld"}`, "", "| Value | Native profile | State | Verified | Latest estimate |", "|---|---|---|---|---|");
    for (const f of c.fields) lines.push(`| ${f.field} | ${f.native_profile ?? "-"} | ${f.state} | ${f.value === null ? "-" : canonical(f.value)} | ${f.estimate === null ? "-" : canonical(f.estimate)} |`);
  }
  lines.push("", "## How each value is measured", "");
  for (const [k, f] of Object.entries(spec.fields)) lines.push(`- ${k} (${f.unit}): ${f.measure}`);
  lines.push("- safe_area per native profile: vehicle_box, text_overlay_box, logo_exclusion_box and crop_guard_box as [x, y, w, h] canvas fractions, measured on the native canvas, never scaled from another profile.");
  return lines.join("\n") + "\n";
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const {spec, contract, native} = loadInputs();
  validateSpec(spec, contract, native);
  const file = process.argv[2];
  const measurements = file ? JSON.parse(readFileSync(file, "utf8")) : spec.measurements;
  process.stdout.write(evidencePacket(spec, measurements));
}
