// Vehicle job-queue binding (runbook E2b). bindVehicleItem turns one vehicle
// image of the pilot manifest into the generation-queue job spec; the composer
// is the port's `compose`: from a leased job's spec it resolves the frozen
// prompt, the approved plate reference and the prepared dispatch. Nothing here
// reads a file or the network: configurations (configuration digest -> VIN),
// plates (approved plate digests) and readReference are passed in, and a
// missing or mismatching input refuses. Real dispatch stays locked elsewhere.
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {prepareDispatch} from "../marketpass-media-storage/generation-provider-adapter.mjs";
import {canonicalDigest} from "./pilot-plate-runner.mjs";

// Registered revision of the native profiles (20261214110000 seed); a bound job
// names it so the lifecycle admission gate finds its profile and slot. The
// pilot prompts version is bound by approvedPromptsSha256 and the request digest.
export const NATIVE_MANIFEST_REVISION = "2026-12-11-r2";
export const POSE_CODES = Object.freeze({signature: "RI-01", sport: "RI-02"});
const CODE_POSES = Object.freeze({"RI-01": "signature", "RI-02": "sport"});
const VERIFIER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/marketpass-media/verify_pilot_inputs.py");
export const SPEC_KEYS = Object.freeze(["backgroundVersion", "compositionCode", "configurationSha", "destination", "deviceProfile", "height", "manifestRevision", "oem", "width"]);
// Under the proposed policy hardening (20261217100000) every spec carries the vehicle condition from the dealer inventory
// record (new, used or cpo). A window sticker does not show the condition (used and CPO units carry stickers too), so an
// unknown condition is refused here, used and CPO are refused at admission, and only new is ever composed.
export const HARDENED_SPEC_KEYS = Object.freeze([...SPEC_KEYS, "vehicleCondition"].sort());
const CONDITIONS = new Set(["new", "used", "cpo"]);
const specShape = (spec) => {
  const keys = JSON.stringify(Object.keys(spec).sort());
  if (keys === JSON.stringify(SPEC_KEYS)) return true;
  return keys === JSON.stringify(HARDENED_SPEC_KEYS) && spec.vehicleCondition === "new";
};
const SHA = /^[a-f0-9]{64}$/;
const PROFILE = /^inventory-oem-(classic|signature)-(3x2|4x3)$/;
const POSES = new Set(["signature", "sport"]);
const OEMS = new Set(["infiniti", "hyundai"]);
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const refuse = (message) => Object.assign(new Error(message), {name: "VehicleBindingRefusal", retryable: false});
const own = (o, k) => o !== null && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k);

// Production verifier for the composer: the manifest and prompts digests are
// Python canonical JSON (floats such as 0.0 do not survive a JS round trip), so
// the Python that made them checks the files themselves, without a plan. The
// objects handed to the composer must equal what was read from those files.
export function pythonManifestPromptsVerifier({manifestPath, promptsPath, python = "python3", script = VERIFIER}) {
  if (typeof manifestPath !== "string" || typeof promptsPath !== "string") throw new TypeError("manifestPath and promptsPath are required");
  return ({manifest, prompts}) => {
    let out;
    try {
      out = execFileSync(python, ["-I", script, "--manifest", manifestPath, "--prompts", promptsPath], {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
    } catch (e) { out = e.stdout ?? ""; }
    let answer;
    try { answer = JSON.parse(out); } catch { return {ok: false, reason: "input verifier gave no answer"}; }
    if (answer?.ok !== true) return answer;
    try {
      if (canonicalDigest(JSON.parse(readFileSync(manifestPath, "utf8"))) !== canonicalDigest(manifest)
        || canonicalDigest(JSON.parse(readFileSync(promptsPath, "utf8"))) !== canonicalDigest(prompts)) return {ok: false, reason: "inputs differ from the verified files"};
    } catch { return {ok: false, reason: "verified files unreadable"}; }
    return answer;
  };
}

function vehicleItem(manifest, id) {
  if (!Array.isArray(manifest?.vehicle_images)) throw refuse("manifest has no vehicle images");
  if (typeof id !== "string" || !id) throw refuse("item required");
  if (Array.isArray(manifest.plates) && manifest.plates.some((p) => p?.id === id)) throw refuse("a plate item is not a vehicle image");
  const matches = manifest.vehicle_images.filter((v) => v?.id === id);
  if (matches.length !== 1) throw refuse("item is not a vehicle image of the manifest");
  return matches[0];
}

function checkItem(item) {
  const s = item.spec;
  if (!s || typeof s !== "object") throw refuse("vehicle item has no specification");
  if (item.destination !== undefined && item.destination !== "inventory") throw refuse("only the inventory destination is bound");
  if (item.customer_room === true || item.customerRoom === true || s.customer_room === true) throw refuse("Customer Room generation is held");
  if (!OEMS.has(item.oem)) throw refuse("oem outside the pilot");
  if (typeof s.device_profile !== "string" || !PROFILE.test(s.device_profile)) throw refuse("device profile is not an inventory profile");
  if (!POSES.has(s.pose)) throw refuse("pose is not signature or sport");
  const [w, h] = s.canvas ?? [];
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1) throw refuse("canvas invalid");
  return {width: w, height: h};
}

export function bindVehicleItem({manifest, prompts, item, configurationSha, destination = "inventory", manifestRevision = NATIVE_MANIFEST_REVISION, policy = "migrations",
  inventoryCondition}) {
  if (policy !== "migrations" && policy !== "hardened") throw refuse("unknown spec policy");
  if (policy === "hardened" && !CONDITIONS.has(inventoryCondition)) throw refuse("vehicle condition unknown: the dealer inventory record must state new, used or cpo");
  if (destination !== "inventory") throw refuse("only the inventory destination is bound");
  if (!SHA.test(configurationSha ?? "")) throw refuse("configurationSha must be a registered 64-hex digest");
  const id = typeof item === "string" ? item : item?.id;
  const found = vehicleItem(manifest, id);
  if (typeof item === "object" && item !== null && canonicalDigest(item) !== canonicalDigest(found)) throw refuse("item differs from the manifest's vehicle image");
  if (prompts?.manifest_sha256 !== manifest.manifest_sha256) throw refuse("prompts were built from another manifest");
  if (typeof manifestRevision !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(manifestRevision)) throw refuse("manifest revision invalid");
  const {width, height} = checkItem(found);
  return Object.freeze({oem: found.oem, destination: "inventory", deviceProfile: found.spec.device_profile, width, height,
    backgroundVersion: "straight-on", compositionCode: POSE_CODES[found.spec.pose], configurationSha, manifestRevision,
    ...(policy === "hardened" ? {vehicleCondition: inventoryCondition} : {})});
}

// verifyInputs({manifest, prompts}) -> {ok, reason}: the digests of the manifest
// are Python canonical JSON, so the caller supplies the verifier that made them.
// approvedPromptsSha256: the prompts digest approved with the batch. compositions:
// {RI-01, RI-02} -> composition_sha from mp_generation_composition_matrix, so the
// prepared dispatch and the worker's lineage agree. The frozen prompt text is
// bound through providerRequestSha (buildRequest includes it), which the port's
// v2 receipt records. The job's database lineage must equal what is resolved here.
export function createVehicleComposer({manifest, prompts, approvedPromptsSha256, configurations, compositions, plates, readReference,
  manifestPath, promptsPath, verifyInputs = manifestPath && promptsPath ? pythonManifestPromptsVerifier({manifestPath, promptsPath}) : undefined,
  manifestRevision = NATIVE_MANIFEST_REVISION}) {
  if (typeof readReference !== "function" || typeof verifyInputs !== "function") throw new TypeError("readReference and verifyInputs are required");
  if (!SHA.test(approvedPromptsSha256 ?? "")) throw new TypeError("approvedPromptsSha256 is required");
  if (!compositions || typeof compositions !== "object" || !Object.values(POSE_CODES).every((c) => own(compositions, c) && SHA.test(compositions[c] ?? "")))
    throw new TypeError("compositions must map RI-01 and RI-02 to their composition_sha");
  if (!configurations || typeof configurations !== "object" || !plates || typeof plates !== "object") throw new TypeError("configurations and plates are required");
  if (prompts?.prompts_sha256 !== approvedPromptsSha256) throw refuse("prompts file is not the approved prompts digest");
  const checked = verifyInputs({manifest, prompts});
  if (checked?.ok !== true) throw refuse("manifest or prompts did not verify: " + (checked?.reason ?? "no answer"));
  const {prompts_sha256: declared, ...body} = prompts;
  if (canonicalDigest(body) !== declared) throw refuse("prompts file digest does not match its content");
  if (prompts.manifest_sha256 !== manifest.manifest_sha256) throw refuse("prompts were built from another manifest");
  const model = manifest.price_estimate?.model;
  const cents = manifest.price_estimate?.cents_per_attempt?.vehicle;
  if (typeof model !== "string" || !Number.isSafeInteger(cents) || cents < 1) throw refuse("manifest has no vehicle price estimate");

  return async function compose(spec, {dispatchKey, model: jobModel, lineage} = {}) {
    if (!spec || typeof spec !== "object" || !specShape(spec)) throw refuse("job spec has the wrong shape");
    if (spec.destination !== "inventory") throw refuse("only the inventory destination is composed");
    if (spec.backgroundVersion !== "straight-on") throw refuse("background version is not straight-on");
    if (!SHA.test(spec.configurationSha ?? "")) throw refuse("configurationSha is not a digest");
    if (spec.manifestRevision !== manifestRevision) throw refuse("manifestRevision is not the registered native profile revision");
    const pose = own(CODE_POSES, spec.compositionCode) ? CODE_POSES[spec.compositionCode] : undefined;
    if (!pose) throw refuse("composition code is not RI-01 or RI-02");
    const profile = PROFILE.exec(spec.deviceProfile ?? "");
    if (!profile) throw refuse("device profile is not an inventory profile");
    if (jobModel !== undefined && jobModel !== model) throw refuse("job model differs from the manifest's model");
    if (!own(configurations, spec.configurationSha)) throw refuse("configuration digest is not registered");
    const vin = configurations[spec.configurationSha];
    if (typeof vin !== "string" || !/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) throw refuse("registered configuration has no VIN");

    const items = manifest.vehicle_images.filter((v) => v.oem === spec.oem && v.spec?.vin === vin && v.spec?.pose === pose && v.spec?.device_profile === spec.deviceProfile);
    if (items.length !== 1) throw refuse("no single vehicle image for this oem, VIN, pose and profile");
    const item = items[0];
    const {width, height} = checkItem(item);
    if (spec.width !== width || spec.height !== height) throw refuse("job geometry is not the item's canvas");

    const pItem = prompts.items?.find((i) => i.id === item.id);
    if (!pItem || pItem.kind !== "vehicle" || pItem.oem !== spec.oem) throw refuse("no frozen vehicle prompt for this item");
    if (typeof pItem.prompt !== "string" || canonicalDigest(pItem.prompt) !== pItem.prompt_sha256) throw refuse("frozen prompt digest mismatch");
    if (pItem.spec_sha256 !== item.spec_sha256) throw refuse("prompt and manifest describe different specifications");

    const ratio = profile[2];
    const plate = own(plates, spec.oem) && own(plates[spec.oem], ratio) ? plates[spec.oem][ratio] : undefined;
    if (!plate || !SHA.test(plate.sha256 ?? "")) throw refuse("no approved plate for " + spec.oem + " " + ratio);
    const compositionSha = compositions[spec.compositionCode];
    if (!lineage || typeof lineage !== "object") throw refuse("job lineage is required");
    if (lineage.backgroundSha !== plate.sha256) throw refuse("lineage background differs from the approved plate");
    if (lineage.compositionSha !== compositionSha) throw refuse("lineage composition differs from the registered composition");
    if (lineage.configurationSha !== spec.configurationSha) throw refuse("lineage configuration differs from the job's");
    if (!SHA.test(item.spec.evidence_document_sha256 ?? "") || lineage.vehicleSourceSha !== item.spec.evidence_document_sha256) throw refuse("lineage vehicle source differs from the manifest evidence document");
    let bytes;
    try { bytes = await readReference(plate.sha256); } catch { throw refuse("approved plate is unreadable"); }
    if (!(bytes instanceof Uint8Array) || bytes.length < 1 || sha256(bytes) !== plate.sha256) throw refuse("plate bytes do not match the approved digest");

    const prepared = prepareDispatch({dispatchKey, model, spec: {oem: spec.oem, configurationSha: spec.configurationSha, compositionSha,
      backgroundSha: plate.sha256, cameraFingerprint: canonicalDigest(item.spec.camera), deviceProfile: spec.deviceProfile, width, height, destination: "inventory"}},
    {provider: "openai", modelRevision: model, maxChargeCents: cents});
    return {prepared, quality: pItem.quality, prompt: pItem.prompt, references: [{role: "approved-plate", sha256: plate.sha256}],
      referenceBytes: {[plate.sha256]: bytes}};
  };
}

// Guard for any use of the job queue in the pilot: true only when the batch
// controller's step is a send of exactly this vehicle item and the item is a
// vehicle of the verified plan. One job per controller send decision.
export function enqueueGate({plan, controllerStep, item}) {
  const id = typeof item === "string" ? item : item?.id;
  if (typeof id !== "string" || !id) return false;
  if (!controllerStep || controllerStep.action !== "send" || controllerStep.item !== id) return false;
  if (!Array.isArray(plan?.items)) return false;
  const matches = plan.items.filter((i) => i?.id === id);
  return matches.length === 1 && matches[0].kind === "vehicle";
}
