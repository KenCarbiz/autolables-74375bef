import { absoluteBase, zxingWasmUrl } from "@/lib/instantSticker/scanAssets";

// One barcode reader for the scanner. The browser's own BarcodeDetector is
// used where it reads at least one of the asked-for formats (Chrome and Edge
// on Android, ChromeOS and macOS). Everywhere else, iPhone and iPad Safari
// among them, zxing-wasm stands in through the barcode-detector ponyfill:
// imported only then, with its WebAssembly served from this origin.

export type BarcodeSource = HTMLVideoElement | HTMLCanvasElement | ImageBitmap | ImageData | Blob;

export interface DetectedCode {
  rawValue: string;
  format: string;
}

export interface BarcodeReader {
  kind: "native" | "fallback";
  /** The formats this reader was opened for, in the browser's naming (code_39, code_128, data_matrix, qr_code). */
  formats: string[];
  detect(source: BarcodeSource): Promise<DetectedCode[]>;
}

interface BarcodeDetectorLike {
  detect(source: BarcodeSource): Promise<Array<{ rawValue: string; format: string }>>;
}

interface BarcodeDetectorCtor {
  new (opts: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<readonly string[]>;
}

const nativeCtor = (): BarcodeDetectorCtor | null => {
  if (typeof window === "undefined") return null;
  const Ctor = (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
  return typeof Ctor === "function" ? (Ctor as BarcodeDetectorCtor) : null;
};

/** The requested formats a detector class says it reads; all of them when it cannot say. */
export async function supportedOf(Ctor: BarcodeDetectorCtor | null, requested: string[]): Promise<string[]> {
  if (!Ctor) return [];
  if (typeof Ctor.getSupportedFormats !== "function") return requested;
  try {
    const supported = await Ctor.getSupportedFormats();
    return requested.filter((f) => supported.includes(f));
  } catch {
    return requested;
  }
}

/** The requested formats this browser's own BarcodeDetector can read. */
export const activeFormats = (requested: string[]): Promise<string[]> => supportedOf(nativeCtor(), requested);

export async function openNativeReader(requested: string[]): Promise<BarcodeReader | null> {
  const Ctor = nativeCtor();
  const formats = await supportedOf(Ctor, requested);
  if (!Ctor || !formats.length) return null;
  const detector = new Ctor({ formats });
  return { kind: "native", formats, detect: (source) => detector.detect(source) };
}

export const sameOriginZxingWasm = (): string => zxingWasmUrl(absoluteBase(import.meta.env.BASE_URL, window.location.href));

type Ponyfill = typeof import("barcode-detector/ponyfill");

// zxing-wasm reuses its compiled module only while the overrides object is
// the same one (shallow equality), so each wasm URL keeps one.
const overridesByUrl = new Map<string, { locateFile: (path: string, prefix: string) => string }>();
const overridesFor = (wasmUrl: string) => {
  let o = overridesByUrl.get(wasmUrl);
  if (!o) {
    o = { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path) };
    overridesByUrl.set(wasmUrl, o);
  }
  return o;
};

/** zxing-wasm behind the BarcodeDetector interface, its .wasm fetched from wasmUrl and nowhere else. */
export async function openFallbackReader(
  requested: string[],
  wasmUrl: string = sameOriginZxingWasm(),
  load: () => Promise<Ponyfill> = () => import("barcode-detector/ponyfill"),
): Promise<BarcodeReader | null> {
  const mod = await load();
  // fireImmediately compiles the module now, so a missing file fails here rather than on the first frame.
  await mod.prepareZXingModule({ overrides: overridesFor(wasmUrl), fireImmediately: true });
  const Ctor = mod.BarcodeDetector as unknown as BarcodeDetectorCtor;
  const formats = await supportedOf(Ctor, requested);
  if (!formats.length) return null;
  const detector = new Ctor({ formats });
  return { kind: "fallback", formats, detect: (source) => detector.detect(source) };
}

export interface OpenReaderDeps {
  native?: (formats: string[]) => Promise<BarcodeReader | null>;
  fallback?: (formats: string[]) => Promise<BarcodeReader | null>;
}

/** The browser's reader when it has one for these formats; otherwise the self-hosted fallback, or null when that cannot load. */
export async function openBarcodeReader(requested: string[], deps: OpenReaderDeps = {}): Promise<BarcodeReader | null> {
  const native = await (deps.native ?? openNativeReader)(requested).catch(() => null);
  if (native) return native;
  return (deps.fallback ?? ((f: string[]) => openFallbackReader(f)))(requested).catch(() => null);
}
