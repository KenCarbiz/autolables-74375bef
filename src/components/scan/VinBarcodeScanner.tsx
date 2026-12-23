import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Camera, CameraOff, ImageUp, Loader2, ScanLine, ScanText, X, Zap, ZapOff } from "lucide-react";
import { normalizeScannedVin } from "@/lib/vinScan";
import { cameraErrorCopy, type CameraErrorCopy } from "@/lib/cameraError";
import type { OcrImage, VinOcrRead, VinOcrReader } from "@/lib/instantSticker/vinOcr";
import VinOcrConfirm from "./VinOcrConfirm";

// ──────────────────────────────────────────────────────────────
// VinBarcodeScanner — in-browser camera VIN scanner.
//
// Uses the browser-native BarcodeDetector API where the browser has it
// (Chrome and Edge on Android, ChromeOS and macOS, Samsung Internet).
// Detects Code-39 (the format VIN barcodes on door jambs use) plus QR /
// Code-128 for windshield stock-number labels by default; a caller may
// add Data Matrix (VIN_BARCODE_FORMATS). Only the formats the browser
// says it supports are asked for.
//
// Fallback path: if BarcodeDetector isn't in the window, we open
// the camera anyway so the user can see what they're framing, and
// they manually type the 17 chars below. Never blocks them. A caller
// that passes `ocr` also gets "Read printed VIN", which photographs the
// frame (or a chosen photo) and reads the text; the person confirms
// the VIN before it is used.
//
// Permissions: getUserMedia triggers the browser's camera prompt.
// We stop the stream when the component unmounts or the scanner
// closes so the LED turns off.
// ──────────────────────────────────────────────────────────────

export type VinDetectedVia = "barcode" | "typed" | "ocr";

interface Props {
  onDetected: (value: string, via?: VinDetectedVia) => void;
  onClose: () => void;
  formats?: string[]; // default Code-39 + Code-128 + QR
  /** Turns on reading the printed VIN. Off unless given. */
  ocr?: VinOcrReader;
}

/** Every barcode a VIN is printed in: door-jamb Code 39 and Code 128, Data Matrix on newer labels, QR on dealer tags. */
export const VIN_BARCODE_FORMATS = ["code_39", "code_128", "data_matrix", "qr_code"];

export const FORMAT_LABEL: Record<string, string> = {
  code_39: "Code 39",
  code_128: "Code 128",
  data_matrix: "Data Matrix",
  qr_code: "QR",
};

const hasBarcodeDetector = (): boolean =>
  typeof (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector === "function";

interface BarcodeDetectorResult {
  rawValue: string;
  format: string;
}

interface BarcodeDetectorInstance {
  detect: (source: HTMLVideoElement | ImageBitmap) => Promise<BarcodeDetectorResult[]>;
}

interface BarcodeDetectorCtor {
  new (opts: { formats: string[] }): BarcodeDetectorInstance;
  getSupportedFormats?: () => Promise<string[]>;
}

/** The requested formats this browser can actually read. */
export async function activeFormats(requested: string[]): Promise<string[]> {
  const Ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (!Ctor) return [];
  if (typeof Ctor.getSupportedFormats !== "function") return requested;
  try {
    const supported = await Ctor.getSupportedFormats();
    return requested.filter((f) => supported.includes(f));
  } catch {
    return requested;
  }
}

// Grey and stretched to full contrast, which is what the text reader does best with.
function prepare(source: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, minWidth: number, maxWidth: number): HTMLCanvasElement | null {
  const scale = Math.min(maxWidth / sw, Math.max(1, minWidth / sw));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const y = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    d[i] = y;
    hist[y] += 1;
  }
  const total = d.length / 4;
  let lo = 0, hi = 255, acc = 0;
  for (; lo < 255 && (acc += hist[lo]) < total * 0.02; lo++);
  acc = 0;
  for (; hi > 0 && (acc += hist[hi]) < total * 0.02; hi--);
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, Math.round(((d[i] - lo) * 255) / span)));
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** The reticle's strip of the frame first, then the whole frame. */
function framesFromVideo(video: HTMLVideoElement): OcrImage[] {
  const vw = video.videoWidth, vh = video.videoHeight;
  const rect = video.getBoundingClientRect();
  if (!vw || !vh || !rect.width || !rect.height) return [];
  const cover = Math.max(rect.width / vw, rect.height / vh);
  const offX = (vw * cover - rect.width) / 2, offY = (vh * cover - rect.height) / 2;
  const retW = Math.min(rect.width * 0.86, 448);
  const retH = (retW / 4) * 1.6;
  const sx = Math.max(0, (rect.width / 2 - retW / 2 + offX) / cover);
  const sy = Math.max(0, (rect.height / 2 - retH / 2 + offY) / cover);
  const sw = Math.min(vw - sx, retW / cover), sh = Math.min(vh - sy, retH / cover);
  return [prepare(video, sx, sy, sw, sh, 1200, 2000), prepare(video, 0, 0, vw, vh, 0, 1600)].filter((c): c is HTMLCanvasElement => !!c);
}

async function framesFromFile(file: File): Promise<OcrImage[]> {
  const bitmap = typeof createImageBitmap === "function" ? await createImageBitmap(file).catch(() => null) : null;
  if (!bitmap) return [file];
  const canvas = prepare(bitmap, 0, 0, bitmap.width, bitmap.height, 1200, 2000);
  bitmap.close?.();
  return canvas ? [canvas] : [file];
}

export const VinBarcodeScanner = ({
  onDetected,
  onClose,
  formats = ["code_39", "code_128", "qr_code"],
  ocr,
}: Props) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<BarcodeDetectorInstance | null>(null);
  const pollRef = useRef<number | null>(null);
  const torchSupportedRef = useRef(false);
  const pausedRef = useRef(false);
  const manualRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [error, setError] = useState<CameraErrorCopy | null>(null);
  const [detected, setDetected] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);
  const [torch, setTorch] = useState(false);
  const [supported, setSupported] = useState(hasBarcodeDetector());
  const [reading, setReading] = useState<"idle" | "loading" | "reading">("idle");
  const [ocrRead, setOcrRead] = useState<VinOcrRead | null>(null);
  const [ocrFailed, setOcrFailed] = useState(false);
  const [live, setLive] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;

    const start = async () => {
      try {
        // 1. Camera permission + stream
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        // Torch support (Chrome only typically)
        const caps = (track.getCapabilities?.() || {}) as {
          torch?: boolean;
        };
        torchSupportedRef.current = !!caps.torch;

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }

        // 2. Build a BarcodeDetector for the formats this browser reads. If none, user types.
        const usable = hasBarcodeDetector() ? await activeFormats(formats) : [];
        if (cancelled) return;
        if (usable.length) {
          const Ctor = (window as unknown as { BarcodeDetector: BarcodeDetectorCtor }).BarcodeDetector;
          detectorRef.current = new Ctor({ formats: usable });
          setLive(usable);
          scheduleScan();
        } else {
          setSupported(false);
        }
      } catch (err) {
        setError(cameraErrorCopy(err));
      }
    };

    const scheduleScan = () => {
      if (cancelled || !detectorRef.current) return;
      pollRef.current = window.setTimeout(scanFrame, 200);
    };

    const scanFrame = async () => {
      if (cancelled) return;
      const video = videoRef.current;
      const detector = detectorRef.current;
      if (pausedRef.current || !video || !detector || video.readyState < 2) {
        scheduleScan();
        return;
      }
      try {
        const found = await detector.detect(video);
        for (const r of found) {
          // A door-jamb Code 39 payload is not always the bare VIN, so the
          // shared reader decides what counts — not a second regex here.
          const read = normalizeScannedVin(r.rawValue || "", "barcode");
          if (read.ok && !pausedRef.current) {
            setDetected(read.vin);
            onDetected(read.vin, "barcode");
            return;
          }
        }
      } catch {
        /* ignore per-frame errors, keep polling */
      }
      scheduleScan();
    };

    start();

    return () => {
      cancelled = true;
      if (pollRef.current) window.clearTimeout(pollRef.current);
      const s = streamRef.current;
      if (s) s.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupportedRef.current) return;
    try {
      await (track.applyConstraints as (c: unknown) => Promise<void>)({
        advanced: [{ torch: !torch }],
      });
      setTorch((v) => !v);
    } catch {
      /* some Android builds throw when torch isn't really available */
    }
  };

  const runOcr = async (images: () => Promise<OcrImage[]>) => {
    if (!ocr) return;
    pausedRef.current = true;
    setOcrFailed(false);
    setReading(ocr.ready() ? "reading" : "loading");
    try {
      const frames = await images();
      if (!frames.length) throw new Error("no_frame");
      const read = await ocr.read(frames);
      setOcrRead(read);
    } catch {
      setOcrFailed(true);
      pausedRef.current = false;
    } finally {
      setReading("idle");
    }
  };

  const readFrame = () => {
    const video = videoRef.current;
    void runOcr(async () => (video ? framesFromVideo(video) : []));
  };

  const readFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void runOcr(() => framesFromFile(file));
  };

  const resume = () => {
    setOcrRead(null);
    pausedRef.current = false;
  };

  const busy = reading !== "idle";

  return (
    <div className="fixed inset-0 z-50 bg-black text-white flex flex-col" role="dialog" aria-modal="true" aria-label="Scan VIN">
      {/* Top bar */}
      <div className="flex items-center justify-between px-4 h-14 flex-shrink-0 bg-black/60 backdrop-blur">
        <div className="flex items-center gap-2">
          <Camera className="w-5 h-5 text-[#3BB4FF]" />
          <div className="text-sm font-semibold">Scan VIN barcode</div>
        </div>
        <div className="flex items-center gap-1">
          {torchSupportedRef.current && (
            <button
              onClick={toggleTorch}
              className="h-9 w-9 rounded-full bg-white/10 flex items-center justify-center"
              aria-label="Toggle flashlight"
            >
              {torch ? <Zap className="w-4 h-4 text-amber-300" /> : <ZapOff className="w-4 h-4" />}
            </button>
          )}
          <button
            onClick={onClose}
            className="h-9 w-9 rounded-full bg-white/10 flex items-center justify-center"
            aria-label="Close scanner"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Camera surface */}
      <div className="relative flex-1 overflow-hidden">
        {error ? (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <div className="max-w-sm text-center space-y-3">
              <CameraOff className="w-10 h-10 text-white/50 mx-auto" />
              <h3 className="text-lg font-bold">Can't open the camera</h3>
              <p className="text-sm text-white/70">{error.reason}{error.help ? ` ${error.help}` : ""}</p>
            </div>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="absolute inset-0 w-full h-full object-cover"
            />
            {/* Reticle overlay */}
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="relative w-[86%] max-w-md aspect-[4/1]">
                <div className="absolute inset-0 rounded-xl border-2 border-[#3BB4FF]/80 shadow-[0_0_40px_rgba(59,180,255,0.35)]" />
                <div className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-transparent via-[#3BB4FF] to-transparent animate-pulse" />
                <div className="absolute inset-x-0 bottom-0 h-0.5 bg-gradient-to-r from-transparent via-[#3BB4FF] to-transparent animate-pulse" />
              </div>
            </div>
            {/* Status */}
            <div className="absolute bottom-6 left-0 right-0 px-6">
              {detected ? (
                <div className="mx-auto max-w-md rounded-xl bg-emerald-500 text-white px-4 py-3 text-center shadow-lg">
                  <div className="text-[10px] font-bold uppercase tracking-label opacity-80">
                    VIN detected
                  </div>
                  <div className="font-mono font-bold text-lg tracking-wider">{detected}</div>
                </div>
              ) : !ocrRead && (
                <div className="mx-auto max-w-md rounded-xl bg-white/10 backdrop-blur px-4 py-3 text-center" aria-live="polite">
                  <div className="flex items-center justify-center gap-2 text-sm">
                    {busy ? <Loader2 className="w-5 h-5 animate-spin text-[#3BB4FF]" aria-hidden="true" /> : <ScanLine className="w-4 h-4 text-[#3BB4FF]" />}
                    {busy
                      ? reading === "loading" ? "Loading the text reader (first read only), then reading the VIN" : "Reading the printed VIN"
                      : supported
                        ? ocr ? "Point at the VIN barcode, or frame the printed VIN and tap Read printed VIN" : "Point at the VIN barcode on the driver's door jamb"
                        : ocr ? "This device can't read barcodes. Frame the printed VIN and tap Read printed VIN, or type it below" : "Camera on — your device can't auto-detect, type the 17 chars below"}
                  </div>
                  {ocr && live.length > 0 && !busy && (
                    <div className="mt-1 text-[12px] text-white/70">Reads {live.map((f) => FORMAT_LABEL[f] ?? f).join(", ")}</div>
                  )}
                  {ocrFailed && <div role="alert" className="mt-1 text-[12px] text-amber-300">The text reader could not read that photo. Try again closer to the plate, or type the VIN.</div>}
                </div>
              )}
            </div>
          </>
        )}
        {ocrRead && (
          <div className="absolute inset-x-0 bottom-0 max-h-full overflow-y-auto p-3">
            <VinOcrConfirm
              candidates={ocrRead.candidates}
              text={ocrRead.text}
              onConfirm={(vin) => { setOcrRead(null); setDetected(vin); onDetected(vin, "ocr"); }}
              onRetry={resume}
              onType={() => { resume(); requestAnimationFrame(() => manualRef.current?.focus()); }}
            />
          </div>
        )}
      </div>

      {/* Manual entry fallback — always available so nobody's stuck */}
      <div className="flex-shrink-0 p-4 bg-black/60 backdrop-blur">
        {ocr && !ocrRead && (
          <div className="mb-3 flex gap-2">
            {!error && (
              <button
                type="button"
                onClick={readFrame}
                disabled={busy}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-[#3BB4FF] px-3 text-[15px] font-semibold text-black disabled:opacity-60"
              >
                <ScanText className="w-5 h-5" aria-hidden="true" /> Read printed VIN
              </button>
            )}
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={busy}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg border border-white/30 px-3 text-[15px] font-semibold disabled:opacity-60"
            >
              <ImageUp className="w-5 h-5" aria-hidden="true" /> Read a photo
            </button>
            <input ref={fileRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-label="Photo of the VIN" onChange={readFile} />
          </div>
        )}
        <label className="text-[10px] font-bold uppercase tracking-label text-white/60" htmlFor="vin-scanner-manual">
          Or type the VIN
        </label>
        <input
          id="vin-scanner-manual"
          ref={manualRef}
          type="text"
          value={manual}
          maxLength={17}
          autoCapitalize="characters"
          autoComplete="off"
          onChange={(e) => {
            const typed = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
            setManual(typed);
            const read = normalizeScannedVin(typed, "typed");
            if (read.ok) {
              setManualError(null);
              onDetected(read.vin, "typed");
              return;
            }
            // Silence until they have typed a full VIN's worth, then say what
            // is wrong with it — a dead field that does nothing is worse.
            setManualError(typed.length >= 17 ? read.message : null);
          }}
          placeholder="17-character VIN"
          className="mt-1 w-full h-11 rounded-lg bg-white/10 border border-white/20 text-white px-3 font-mono tracking-widest text-center focus:outline-none focus:border-[#3BB4FF]"
        />
        {manualError && <p className="mt-2 text-xs text-amber-300">{manualError}</p>}
      </div>
    </div>
  );
};

export default VinBarcodeScanner;
