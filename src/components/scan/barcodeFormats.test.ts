// @vitest-environment node
import { describe, expect, it, beforeAll } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as writer from "zxing-wasm/writer";
import * as reader from "zxing-wasm/reader";
import { SCAN_ASSET_FILES } from "@/lib/instantSticker/scanAssets";
import { normalizeScannedVin } from "@/lib/vinScan";

// The barcode fallback the scanner loads on iPhone and iPad (zxing-wasm,
// through the barcode-detector ponyfill) reads every format a VIN is printed
// in. Each barcode is encoded here, then decoded by the very .wasm file the
// build serves from this origin, and handed to the scanner's VIN reader.

const NODE_MODULES = path.resolve(__dirname, "../../../node_modules");
const SHIPPED = SCAN_ASSET_FILES.find((f) => f.path.endsWith("zxing_reader.wasm"))!;
const VIN = "1HGCM82633A004352";
const JAPAN = "JN1BJ1CW0LW000029";

beforeAll(() => {
  const wasm = readFileSync(path.join(NODE_MODULES, SHIPPED.from));
  expect(createHash("sha256").update(wasm).digest("hex")).toBe(SHIPPED.sha256);
  reader.prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) } });
  const w = readFileSync(path.join(NODE_MODULES, "zxing-wasm/dist/writer/zxing_writer.wasm"));
  writer.prepareZXingModule({ overrides: { wasmBinary: w.buffer.slice(w.byteOffset, w.byteOffset + w.byteLength) } });
});

const encode = async (text: string, format: "Code39" | "Code128" | "DataMatrix" | "QRCode"): Promise<Uint8Array> => {
  const out = await writer.writeBarcode(text, { format, scale: 4 });
  if (!out.image) throw new Error(out.error || "no image");
  return new Uint8Array(await out.image.arrayBuffer());
};

describe("self-hosted barcode fallback", () => {
  it.each([
    ["Code39", "door-jamb label"],
    ["Code128", "door-jamb label"],
    ["DataMatrix", "newer labels"],
    ["QRCode", "dealer tags"],
  ] as const)("reads a VIN in %s (%s)", async (format, _where) => {
    const found = await reader.readBarcodes(await encode(VIN, format), { formats: [format] });
    expect(found.map((f) => [f.format, f.text, f.isValid])).toEqual([[format, VIN, true]]);
    expect(normalizeScannedVin(found[0].text, "barcode")).toMatchObject({ ok: true, vin: VIN, checkDigit: "passed" });
  });

  it("finds the VIN in a Code 39 payload that carries the leading I delimiter", async () => {
    const [found] = await reader.readBarcodes(await encode(`I${VIN}`, "Code39"), { formats: ["Code39"] });
    expect(found.text).toBe(`I${VIN}`);
    expect(normalizeScannedVin(found.text, "barcode")).toMatchObject({ ok: true, vin: VIN, dropped: { before: "I", after: "" } });
  });

  it("takes a non-North-American VIN from a barcode as printed", async () => {
    const [found] = await reader.readBarcodes(await encode(JAPAN, "DataMatrix"), { formats: ["DataMatrix"] });
    expect(normalizeScannedVin(found.text, "barcode")).toMatchObject({ ok: true, vin: JAPAN, checkDigit: "not_applicable" });
  });
});
