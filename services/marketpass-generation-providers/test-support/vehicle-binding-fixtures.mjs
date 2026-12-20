// Test-only synthetic inputs for the vehicle job binding. The authoritative
// order guides, and so the registered configuration digests, do not exist yet:
// every digest here is derived from a synthetic label, and the plates are
// generated PNGs that no one approved. Production code takes configurations and
// plates as arguments and never imports this module.
import {createHash} from "node:crypto";

const sha256 = (b) => createHash("sha256").update(b).digest("hex");
export const syntheticConfigurationSha = (vin) => sha256("synthetic-configuration:" + vin);

export function syntheticConfigurations(manifest) {
  const out = {};
  for (const v of manifest.vehicles) out[syntheticConfigurationSha(v.vin)] = v.vin;
  return out;
}

const SIZES = {"4x3": [1920, 1440], "3x2": [1920, 1280]};
export async function syntheticPlates(sharp, manifest) {
  const plates = {}, bytes = new Map();
  let shade = 40;
  for (const oem of [...new Set(manifest.vehicle_images.map((v) => v.oem))].sort()) {
    plates[oem] = {};
    for (const [ratio, [w, h]] of Object.entries(SIZES)) {
      const png = new Uint8Array(await sharp(Buffer.alloc(w * h * 3, shade), {raw: {width: w, height: h, channels: 3}}).png().toBuffer());
      shade += 37;
      plates[oem][ratio] = {sha256: sha256(png)};
      bytes.set(sha256(png), png);
    }
  }
  return {plates, bytes, readReference: async (digest) => bytes.get(digest)};
}
