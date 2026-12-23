// The text reader (tesseract.js) and the barcode fallback (zxing-wasm) load
// their worker, WebAssembly and model files by URL at run time. Left to their
// defaults both fetch from cdn.jsdelivr.net, so every file is copied out of
// node_modules into the build under these same-origin paths instead
// (scripts/vite/scanEngineAssets.ts), and the build stops when an installed
// package or a file no longer matches what is pinned here.
//
// This module is imported by vite.config.ts as well as by the app, so it must
// stay free of imports and browser globals.

export interface ScanEnginePackage {
  name: string;
  version: string;
}

export const SCAN_ENGINE_PACKAGES: readonly ScanEnginePackage[] = [
  { name: "tesseract.js", version: "7.0.0" },
  { name: "tesseract.js-core", version: "7.0.0" },
  { name: "@tesseract.js-data/eng", version: "1.0.0" },
  { name: "barcode-detector", version: "3.2.5" },
  { name: "zxing-wasm", version: "3.1.8" },
];

export interface ScanAssetFile {
  /** Served path, relative to the app's base URL. */
  path: string;
  /** Source, relative to node_modules. */
  from: string;
  sha256: string;
  bytes: number;
  contentType: string;
}

const TESSERACT_DIR = "ocr/tesseract-7.0.0";
const CORE_DIR = "ocr/tesseract-core-7.0.0";
// LSTM-only "best_int" English model: the one tesseract.js picks for OEM.LSTM_ONLY.
const ENG_DIR = "ocr/eng-4.0.0_best_int";
const ZXING_DIR = "barcode/zxing-wasm-3.1.8";

const JS = "text/javascript; charset=utf-8";

export const SCAN_ASSET_FILES: readonly ScanAssetFile[] = [
  { path: `${TESSERACT_DIR}/worker.min.js`, from: "tesseract.js/dist/worker.min.js", sha256: "576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d", bytes: 111307, contentType: JS },
  // The worker picks one of the three by the device's WebAssembly SIMD support; only that one is fetched.
  { path: `${CORE_DIR}/tesseract-core-lstm.wasm.js`, from: "tesseract.js-core/tesseract-core-lstm.wasm.js", sha256: "eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680", bytes: 3896484, contentType: JS },
  { path: `${CORE_DIR}/tesseract-core-simd-lstm.wasm.js`, from: "tesseract.js-core/tesseract-core-simd-lstm.wasm.js", sha256: "c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38", bytes: 3899472, contentType: JS },
  { path: `${CORE_DIR}/tesseract-core-relaxedsimd-lstm.wasm.js`, from: "tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js", sha256: "861a536cf9ef8e63cb644d57bab39c388f37f7d6b6f60024b741c5f6b39a59b3", bytes: 3905767, contentType: JS },
  { path: `${ENG_DIR}/eng.traineddata.gz`, from: "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz", sha256: "45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91", bytes: 2952873, contentType: "application/octet-stream" },
  // The same hash barcode-detector 3.2.5 embeds as ZXING_WASM_SHA256.
  { path: `${ZXING_DIR}/zxing_reader.wasm`, from: "zxing-wasm/dist/reader/zxing_reader.wasm", sha256: "8451d7fe72f3d8e9ced56c7b6805e8bab88a0c218bfcd25c47c0a999e8188f3d", bytes: 946307, contentType: "application/wasm" },
];

const join = (base: string, path: string): string => `${base.endsWith("/") ? base : `${base}/`}${path}`;

/** The app's base URL (import.meta.env.BASE_URL) made absolute against the page's address. */
export const absoluteBase = (baseUrl: string | undefined, href: string): string => new URL(baseUrl || "/", href).href;

export interface TesseractAssetPaths {
  workerPath: string;
  /** A folder: the worker appends the core file that suits the device. */
  corePath: string;
  /** A folder: the worker appends eng.traineddata.gz. */
  langPath: string;
}

/** Where the text reader's files are served, under the given absolute base URL. */
export const tesseractAssetPaths = (base: string): TesseractAssetPaths => ({
  workerPath: join(base, `${TESSERACT_DIR}/worker.min.js`),
  corePath: join(base, CORE_DIR),
  langPath: join(base, ENG_DIR),
});

/** Where the barcode reader's WebAssembly is served, under the given absolute base URL. */
export const zxingWasmUrl = (base: string): string => join(base, `${ZXING_DIR}/zxing_reader.wasm`);
