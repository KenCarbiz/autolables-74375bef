import { afterEach, describe, expect, it, vi } from "vitest";
import { openBarcodeReader, openFallbackReader, openNativeReader, sameOriginZxingWasm, type BarcodeReader } from "./barcodeEngine";

const FORMATS = ["code_39", "code_128", "data_matrix", "qr_code"];
const setDetector = (value: unknown) => Object.defineProperty(window, "BarcodeDetector", { configurable: true, writable: true, value });
afterEach(() => { delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector; });

const fakePonyfill = (supported: string[]) => {
  const prepare = vi.fn(async () => ({}));
  class Detector {
    static getSupportedFormats = async () => supported;
    constructor(public opts: { formats: string[] }) {}
    async detect() { return [{ rawValue: "1HGCM82633A004352", format: "code_39" }]; }
  }
  return { prepare, mod: { prepareZXingModule: prepare, BarcodeDetector: Detector } as unknown as typeof import("barcode-detector/ponyfill") };
};

describe("openNativeReader", () => {
  it("uses the browser's detector for the formats it reads", async () => {
    class Detector { static getSupportedFormats = async () => ["code_128", "qr_code", "ean_13"]; async detect() { return []; } }
    setDetector(Detector);
    expect(await openNativeReader(FORMATS)).toMatchObject({ kind: "native", formats: ["code_128", "qr_code"] });
  });

  it("has nothing without a detector, or when the detector reads none of the formats", async () => {
    expect(await openNativeReader(FORMATS)).toBeNull();
    class Detector { static getSupportedFormats = async () => ["ean_13"]; }
    setDetector(Detector);
    expect(await openNativeReader(FORMATS)).toBeNull();
  });
});

describe("openFallbackReader", () => {
  it("loads zxing-wasm with its .wasm from this origin", async () => {
    const { prepare, mod } = fakePonyfill(FORMATS);
    const reader = await openFallbackReader(FORMATS, sameOriginZxingWasm(), async () => mod);
    expect(reader).toMatchObject({ kind: "fallback", formats: FORMATS });
    const [{ overrides, fireImmediately }] = prepare.mock.calls[0] as unknown as [{ overrides: { locateFile: (p: string, prefix: string) => string }; fireImmediately: boolean }];
    expect(fireImmediately).toBe(true);
    const url = overrides.locateFile("zxing_reader.wasm", "https://fastly.jsdelivr.net/npm/zxing-wasm@3.1.8/dist/reader/");
    expect(url).toBe(`${window.location.origin}/barcode/zxing-wasm-3.1.8/zxing_reader.wasm`);
    expect(url).not.toMatch(/jsdelivr|unpkg/);
    expect(await reader!.detect(new Blob())).toEqual([{ rawValue: "1HGCM82633A004352", format: "code_39" }]);
  });

  it("keeps one overrides object per URL, so the compiled module is reused across scanner opens", async () => {
    const { prepare, mod } = fakePonyfill(FORMATS);
    await openFallbackReader(FORMATS, "https://app.example/barcode/a.wasm", async () => mod);
    await openFallbackReader(FORMATS, "https://app.example/barcode/a.wasm", async () => mod);
    const calls = prepare.mock.calls as unknown as Array<[{ overrides: unknown }]>;
    expect(calls[0][0].overrides).toBe(calls[1][0].overrides);
  });
});

describe("openBarcodeReader", () => {
  const reader = (kind: BarcodeReader["kind"]): BarcodeReader => ({ kind, formats: FORMATS, detect: async () => [] });

  it("prefers the browser's own reader and never loads the fallback then", async () => {
    const fallback = vi.fn(async () => reader("fallback"));
    expect((await openBarcodeReader(FORMATS, { native: async () => reader("native"), fallback }))?.kind).toBe("native");
    expect(fallback).not.toHaveBeenCalled();
  });

  it("loads the fallback only when the browser has no reader for these formats (iPhone, iPad, desktop Safari, Firefox)", async () => {
    const fallback = vi.fn(async () => reader("fallback"));
    expect((await openBarcodeReader(FORMATS, { native: async () => null, fallback }))?.kind).toBe("fallback");
    expect(fallback).toHaveBeenCalledWith(FORMATS);
  });

  it("answers null when neither can load, so the screen falls back to typing", async () => {
    expect(await openBarcodeReader(FORMATS, { native: async () => { throw new Error("x"); }, fallback: async () => { throw new Error("404"); } })).toBeNull();
  });
});
