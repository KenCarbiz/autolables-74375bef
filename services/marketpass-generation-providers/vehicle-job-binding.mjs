// Vehicle job-queue binding (runbook E2b). bindVehicleItem turns one vehicle
// image of the pilot manifest into the generation-queue job spec; the composer
// is the port's `compose`: from a leased job's spec it resolves the frozen
// prompt, the approved plate reference and the prepared dispatch. Nothing here
// reads a file or the network: configurations (configuration digest -> VIN),
// plates (approved plate digests) and readReference are passed in, and a
// missing or mismatching input refuses. Real dispatch stays locked elsewhere.
import {createHash} from "node:crypto";
import {prepareDispatch} from "../marketpass-media-storage/generation-provider-adapter.mjs";
import {canonicalDigest} from "./pilot-plate-runner.mjs";

export const REVISION_PREFIX = "pilot-prompts-v1.";
export const SPEC_KEYS = Object.freeze(["backgroundVersion", "compositionCode", "configurationSha", "destination", "deviceProfile", "height", "manifestRevision", "oem", "width"]);
const SHA = /^[a-f0-9]{64}$/;
const PROFILE = /^inventory-oem-(classic|signature)-(3x2|4x3)$/;
const POSES = new Set(["signature", "sport"]);
const OEMS = new Set(["infiniti", "hyundai"]);
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const refuse = (message) => Object.assign(new Error(message), {name: "VehicleBindingRefusal", retryable: false});
const own = (o, k) => o !== null && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k);

export const revisionFor = (prompts) => {
  if (!SHA.test(prompts?.prompts_sha256 ?? "")) throw refuse("prompts file has no digest");
  return REVISION_PREFIX + prompts.prompts_sha256.slice(0, 32);
};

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

export function bindVehicleItem({manifest, prompts, item, configurationSha, destination = "inventory"}) {
  if (destination !== "inventory") throw refuse("only the inventory destination is bound");
  if (!SHA.test(configurationSha ?? "")) throw refuse("configurationSha must be a registered 64-hex digest");
  const id = typeof item === "string" ? item : item?.id;
  const found = vehicleItem(manifest, id);
  if (typeof item === "object" && item !== null && canonicalDigest(item) !== canonicalDigest(found)) throw refuse("item differs from the manifest's vehicle image");
  if (prompts?.manifest_sha256 !== manifest.manifest_sha256) throw refuse("prompts were built from another manifest");
  const {width, height} = checkItem(found);
  return Object.freeze({oem: found.oem, destination: "inventory", deviceProfile: found.spec.device_profile, width, height,
    backgroundVersion: "straight-on", compositionCode: "pilot-" + found.spec.pose, configurationSha, manifestRevision: revisionFor(prompts)});
}

// verifyInputs({manifest, prompts}) -> {ok, reason}: the digests of the manifest
// are Python canonical JSON, so the caller supplies the verifier that made them.
export function createVehicleComposer({manifest, prompts, configurations, plates, readReference, verifyInputs}) {
  if (typeof readReference !== "function" || typeof verifyInputs !== "function") throw new TypeError("readReference and verifyInputs are required");
  if (!configurations || typeof configurations !== "object" || !plates || typeof plates !== "object") throw new TypeError("configurations and plates are required");
  const checked = verifyInputs({manifest, prompts});
  if (checked?.ok !== true) throw refuse("manifest or prompts did not verify: " + (checked?.reason ?? "no answer"));
  const {prompts_sha256: declared, ...body} = prompts;
  if (canonicalDigest(body) !== declared) throw refuse("prompts file digest does not match its content");
  if (prompts.manifest_sha256 !== manifest.manifest_sha256) throw refuse("prompts were built from another manifest");
  const revision = revisionFor(prompts);
  const model = manifest.price_estimate?.model;
  const cents = manifest.price_estimate?.cents_per_attempt?.vehicle;
  if (typeof model !== "string" || !Number.isSafeInteger(cents) || cents < 1) throw refuse("manifest has no vehicle price estimate");

  return async function compose(spec, {dispatchKey, model: jobModel} = {}) {
    if (!spec || typeof spec !== "object" || JSON.stringify(Object.keys(spec).sort()) !== JSON.stringify(SPEC_KEYS)) throw refuse("job spec has the wrong shape");
    if (spec.destination !== "inventory") throw refuse("only the inventory destination is composed");
    if (spec.backgroundVersion !== "straight-on") throw refuse("background version is not straight-on");
    if (!SHA.test(spec.configurationSha ?? "")) throw refuse("configurationSha is not a digest");
    if (spec.manifestRevision !== revision) throw refuse("job was bound to other prompts (manifestRevision does not match the prompts digest)");
    const pose = /^pilot-(signature|sport)$/.exec(spec.compositionCode ?? "")?.[1];
    if (!pose) throw refuse("composition code is not a pilot vehicle pose");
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
    let bytes;
    try { bytes = await readReference(plate.sha256); } catch { throw refuse("approved plate is unreadable"); }
    if (!(bytes instanceof Uint8Array) || bytes.length < 1 || sha256(bytes) !== plate.sha256) throw refuse("plate bytes do not match the approved digest");

    const prepared = prepareDispatch({dispatchKey, model, spec: {oem: spec.oem, configurationSha: spec.configurationSha, compositionSha: pItem.prompt_sha256,
      backgroundSha: plate.sha256, cameraFingerprint: canonicalDigest(item.spec.camera), deviceProfile: spec.deviceProfile, width, height, destination: "inventory"}},
    {provider: "openai", modelRevision: model, maxChargeCents: cents});
    return {prepared, quality: pItem.quality, prompt: pItem.prompt, references: [{role: "approved-plate", sha256: plate.sha256}],
      referenceBytes: {[plate.sha256]: bytes}};
  };
}
