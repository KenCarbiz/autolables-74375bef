import assert from "node:assert/strict";
import {loadInputs, validateSpec, evaluate, registration, evidencePacket} from "./camera-calibration.mjs";

const {spec, contract, native} = loadInputs();
let n = 0;
const t = (name, fn) => { fn(); n++; };
const ev = "e".repeat(64);
const SAFE = {vehicle_box: [0.1, 0.4, 0.8, 0.5], text_overlay_box: [0.05, 0.05, 0.5, 0.2], logo_exclusion_box: [0.8, 0.05, 0.15, 0.1], crop_guard_box: [0.02, 0.02, 0.96, 0.96]};
const VALUES = (wheels) => ({camera_height_m: 0.9, camera_yaw_deg: 30, camera_pitch_deg: -2, focal_length_mm: 50, vehicle_yaw_deg: 35,
  steering_deg: wheels === "turned" ? 12 : 0, vehicle_anchor_x: 0.5, vehicle_ground_y: 0.82, vehicle_length_fraction: 0.7,
  ground_plane: [1, 0, 0, 0, 1, 0, 0, 0.002, 1], horizon_y: 0.45, shadow: {azimuth_deg: 40, elevation_deg: 35, softness_px: 12},
  reflection: {reflectance: 0.1, falloff_px: 80}});
const full = (camId, status = "verified", over = {}) => {
  const cam = spec.cameras.find((c) => c.id === camId);
  const extra = status === "verified" ? {evidence_sha256: ev, reviewed_by: "reviewer-b", reviewed_on: "2026-12-15"} : {};
  return [...Object.entries(VALUES(cam.wheels)).map(([field, value]) => ({camera: camId, field, value, status, measured_by: "measurer-a", method: "total station survey", method_kind: "physical-survey", ...extra, ...(over[field] ?? {})})),
    ...cam.native_profiles.map((p) => ({camera: camId, field: "safe_area", native_profile: p, value: SAFE, status, measured_by: "measurer-a", method: "native canvas overlay", method_kind: "physical-survey", ...extra}))];
};

t("spec matches the composition contract and native profiles", () => assert.equal(validateSpec(spec, contract, native), true));
t("every value starts unmeasured and nothing registers", () => {
  const {errors, cameras} = evaluate(spec, []);
  assert.deepEqual(errors, []);
  assert.ok(cameras.every((c) => !c.complete && c.fields.every((f) => f.state === "unmeasured")));
  for (const c of spec.cameras) assert.equal(registration(spec, [], c.id).register, false);
});
t("estimates never register", () => {
  const r = registration(spec, full("mp-locked-straight", "estimated"), "mp-locked-straight");
  assert.equal(r.register, false);
  assert.match(r.reasons.join(), /unverified: camera_height_m/);
});
t("verified set registers only through the existing calibration function", () => {
  const r = registration(spec, full("mp-locked-straight"), "mp-locked-straight");
  assert.equal(r.register, true);
  assert.equal(r.call[0], "mp_generation_record_calibration");
  assert.deepEqual(r.call.slice(1, 7), ["mp-locked-straight", "straight", 35, 0.9, 50, 0]);
  assert.match(r.spec_ref, /^mp-camera-calibration-spec-v1:[a-f0-9]{64}$/);
  assert.equal(registration(spec, full("mp-locked-straight"), "mp-locked-straight").spec_ref, r.spec_ref);
});
t("one changed value changes the spec reference", () => {
  const a = registration(spec, full("ri-sport-turned"), "ri-sport-turned").spec_ref;
  const b = registration(spec, full("ri-sport-turned", "verified", {steering_deg: {value: 14}}), "ri-sport-turned").spec_ref;
  assert.notEqual(a, b);
});
t("self-review is rejected", () => {
  const m = full("ri-signature-straight", "verified", {camera_height_m: {reviewed_by: "measurer-a"}});
  const {errors} = evaluate(spec, m);
  assert.match(errors.join(), /independent reviewer/);
  assert.equal(registration(spec, m, "ri-signature-straight").register, false);
});
t("verified without evidence is rejected", () => {
  const {errors} = evaluate(spec, full("ri-signature-straight", "verified", {focal_length_mm: {evidence_sha256: "x"}}));
  assert.match(errors.join(), /without evidence digest/);
});
t("an estimate cannot carry a review", () => {
  const {errors} = evaluate(spec, [{camera: "ri-signature-straight", field: "horizon_y", value: 0.4, status: "estimated", measured_by: "a1", method: "eyeballed", method_kind: "image-estimate", reviewed_by: "b1"}]);
  assert.match(errors.join(), /estimate cannot carry/);
});
t("straight wheels require zero steering and turned wheels require non-zero", () => {
  assert.match(evaluate(spec, full("mp-locked-straight", "verified", {steering_deg: {value: 5}})).errors.join(), /steering_deg out of range/);
  assert.match(evaluate(spec, full("ri-sport-turned", "verified", {steering_deg: {value: 0}})).errors.join(), /steering_deg out of range/);
});
t("out-of-range and malformed values are rejected", () => {
  assert.match(evaluate(spec, full("mp-locked-straight", "verified", {camera_height_m: {value: 40}})).errors.join(), /camera_height_m/);
  assert.match(evaluate(spec, full("mp-locked-straight", "verified", {ground_plane: {value: [1, 2, 3]}})).errors.join(), /ground_plane/);
  assert.match(evaluate(spec, full("mp-locked-straight", "verified", {shadow: {value: {azimuth_deg: 1}}})).errors.join(), /shadow/);
});
t("conflicting verified values fail", () => {
  const m = [...full("mp-locked-straight"), {...full("mp-locked-straight")[0], value: 1.2}];
  assert.match(evaluate(spec, m).errors.join(), /conflicting verified/);
});
t("safe areas are per native profile and cannot borrow another destination's profile", () => {
  const m = full("ri-signature-straight").filter((x) => x.native_profile !== "inventory-oem-signature-4x3");
  assert.match(registration(spec, m, "ri-signature-straight").reasons.join(), /safe_area@inventory-oem-signature-4x3/);
  const bad = [{camera: "ri-signature-straight", field: "safe_area", native_profile: "mp-ref02-desktop", value: SAFE, status: "estimated", measured_by: "a1", method: "overlay", method_kind: "image-estimate"}];
  assert.match(evaluate(spec, bad).errors.join(), /field or profile/);
  const overflow = {...SAFE, vehicle_box: [0.5, 0.5, 0.6, 0.2]};
  assert.match(evaluate(spec, [{...bad[0], native_profile: "inventory-oem-signature-3x2", value: overflow}]).errors.join(), /out of range/);
});
t("Customer Room stays independent and held even when fully verified", () => {
  const r = registration(spec, full("cr-premium-hero"), "cr-premium-hero");
  assert.equal(r.register, false);
  assert.match(r.reasons.join(), /customer-room-design-pending/);
  const s = structuredClone(spec);
  s.cameras.find((c) => c.id === "cr-premium-hero").native_profiles.push("mp-ref02-desktop");
  assert.throws(() => validateSpec(s, contract, native), /another destination/);
});
t("spec cannot claim approval or drift from the contract", () => {
  assert.throws(() => validateSpec({...spec, approved: true}, contract, native), /unapproved/);
  const s = structuredClone(spec);
  s.cameras.find((c) => c.id === "ri-sport-turned").wheels = "straight";
  assert.throws(() => validateSpec(s, contract, native), /not in the composition contract/);
  const d = structuredClone(spec);
  d.cameras = d.cameras.filter((c) => c.id !== "mp-locked-straight");
  assert.throws(() => validateSpec(d, contract, native), /missing from spec/);
});
t("an image estimate can never be verified, even with evidence and a reviewer", () => {
  const m = full("ri-signature-straight", "verified", {focal_length_mm: {method_kind: "image-estimate"}});
  assert.match(evaluate(spec, m).errors.join(), /estimated from an image can never be verified/);
  assert.equal(registration(spec, m, "ri-signature-straight").register, false);
});
t("a virtual reference capture verifies only with its scene digest", () => {
  const bad = full("ri-signature-straight", "verified", {camera_height_m: {method_kind: "virtual-reference-capture"}});
  assert.match(evaluate(spec, bad).errors.join(), /names its scene digest/);
  const ok = full("ri-signature-straight", "verified", Object.fromEntries(Object.keys(spec.fields).map((f) => [f, {method_kind: "virtual-reference-capture", scene_sha256: "c".repeat(64)}])));
  assert.deepEqual(evaluate(spec, ok).errors, []);
});
t("every measurement names how it was obtained", () => {
  const m = full("ri-signature-straight"); delete m[0].method_kind;
  assert.match(evaluate(spec, m).errors.join(), /method_kind must be one of/);
});
t("evidence packet lists every camera and withholds registration", () => {
  const p = evidencePacket(spec, full("ri-sport-turned", "estimated"));
  for (const c of spec.cameras) assert.ok(p.includes(`## ${c.id}`));
  assert.ok(!p.includes("Registration: ready"));
  assert.ok(p.includes("| steering_deg | - | estimated | - | 12 |"));
});
console.log(`${n} camera calibration cases passed (no database writes; estimates never register)`);
