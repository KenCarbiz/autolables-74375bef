import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Camera, CameraOff, ImageUp, Loader2, ScanLine, ScanText, X, Zap, ZapOff } from "lucide-react";
import { CHECK_DIGIT_MESSAGE, isChoiceReason, normalizeScannedVin, type VinScanChoiceReason, type VinScanProposal } from "@/lib/vinScan";
import { cameraErrorCopy, type CameraErrorCopy } from "@/lib/cameraError";
import { lumaOf, ocrPreparations, type OcrFrame, type VinOcrRead, type VinOcrReader } from "@/lib/instantSticker/vinOcr";
import VinOcrConfirm from "./VinOcrConfirm";
import VinProposals from "./VinProposals";
import { openBarcodeReader, type BarcodeReader } from "./barcodeEngine";

// ──────────────────────────────────────────────────────────────
// VinBarcodeScanner — in-browser camera VIN scanner.
//
// Barcodes are read by the browser's own BarcodeDetector where it has one
// for the asked-for formats, and otherwise by the self-hosted zxing-wasm
// fallback (barcodeEngine.ts), so iPhone and iPad Safari read the same
// Code 39, Code 128, Data Matrix and QR labels. If neither can load, the
// camera stays open so the user can see what they're framing, and they type
// the 17 characters below. Never blocks them. A caller that passes `ocr`
// also gets "Read printed VIN", which photographs the frame (or a chosen
// photo) and reads the text; the person confirms the VIN before it is used.
//
// A read that is not exactly one VIN (a payload two VINs fit, or typed text
// with I, O or Q), and a typed VIN no check digit can verify, is offered back
// as a choice. Nothing is guessed.
//
// Permissions: getUserMedia triggers the browser's camera prompt.
// We stop the stream when the component unmounts or the scanner
// closes so the LED turns off.
// ──────────────────────────────────────────────────────────────

export type VinDetectedVia = "barcode" | "typed" | "ocr";

interface Props {
  onDetected: (value: string, via?: VinDetectedVia) => void;
  onClose: () => void;
  /** Barcode formats to read; every format a VIN is printed in unless given. */
  formats?: string[];
  /** Turns on reading the printed VIN. Off unless given. */
  ocr?: VinOcrReader;
  /** Replaces how the barcode reader is opened (tests, the fixture screen). */
  openReader?: (formats: string[]) => Promise<BarcodeReader | null>;
}

/** Every barcode a VIN is printed in: door-jamb Code 39 and Code 128, Data Matrix on newer labels, QR on dealer tags. */
export const VIN_BARCODE_FORMATS = ["code_39", "code_128", "data_matrix", "qr_code"];

export const FORMAT_LABEL: Record<string, string> = {
  code_39: "Code 39",
  code_128: "Code 128",
  data_matrix: "Data Matrix",
  qr_code: "QR",
};

export { activeFormats } from "./barcodeEngine";

// The fallback decodes in WebAssembly on the main thread, so it looks a little less often.
const POLL_MS = { native: 200, fallback: 280 } as const;

// The region scaled for the text reader, then each preparation of it
// (vinOcr.ts ocrPreparations: a contrast stretch and the glare-flattened
// copies), most likely to read first. The region is captured now; each
// preparation is drawn only if the read gets to it.
function prepare(source: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, minWidth: number, maxWidth: number): OcrFrame[] {
  const scale = Math.min(maxWidth / sw, Math.max(1, minWidth / sw));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [];
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
  const luma = lumaOf(ctx.getImageData(0, 0, w, h).data);
  return ocrPreparations(luma, w, h).map((make) => () => {
    const gray = make();
    const out = document.createElement("canvas");
    out.width = w;
    out.height = h;
    const octx = out.getContext("2d");
    if (!octx) return null;
    const img = octx.createImageData(w, h);
    for (let i = 0, j = 0; j < gray.length; i += 4, j++) {
      img.data[i] = img.data[i + 1] = img.data[i + 2] = gray[j];
      img.data[i + 3] = 255;
    }
    octx.putImageData(img, 0, 0);
    return out;
  });
}

/** The reticle's strip of the frame first, then the whole frame. */
function framesFromVideo(video: HTMLVideoElement): OcrFrame[] {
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
  return [...prepare(video, sx, sy, sw, sh, 1200, 2000), ...prepare(video, 0, 0, vw, vh, 0, 1600)];
}

async function framesFromFile(file: File): Promise<OcrFrame[]> {
  const bitmap = typeof createImageBitmap === "function" ? await createImageBitmap(file).catch(() => null) : null;
  if (!bitmap) return [file];
  const frames = prepare(bitmap, 0, 0, bitmap.width, bitmap.height, 1200, 2000);
  bitmap.close?.();
  return frames.length ? frames : [file];
}

type Choice = { reason: VinScanChoiceReason; proposals: VinScanProposal[]; from: "barcode" | "typed" };

export const VinBarcodeScanner = ({
  onDetected,
  onClose,
  formats = VIN_BARCODE_FORMATS,
  ocr,
  openReader = openBarcodeReader,
}: Props) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const readerRef = useRef<BarcodeReader | null>(null);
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
  const [engine, setEngine] = useState<"starting" | BarcodeReader["kind"] | "none">("starting");
  const [reading, setReading] = useState<"idle" | "loading" | "reading">("idle");
  const [ocrRead, setOcrRead] = useState<VinOcrRead | null>(null);
  const [ocrFailed, setOcrFailed] = useState(false);
  const [live, setLive] = useState<string[]>([]);
  const [choice, setChoice] = useState<Choice | null>(null);

  const accept = (vin: string, via: VinDetectedVia) => {
    pausedRef.current = true;
    setChoice(null);
    setDetected(vin);
    onDetected(vin, via);
  };

  // A barcode that is one VIN is used; one that two VINs fit is put to the person.
  const takeBarcode = (raw: string): boolean => {
    const read = normalizeScannedVin(raw, "barcode");
    if (read.ok) {
      if (read.checkDigit === "failed") return false;
      accept(read.vin, "barcode");
      return true;
    }
    if (isChoiceReason(read.reason) && read.proposals.length) {
      pausedRef.current = true;
      setChoice({ reason: read.reason, proposals: read.proposals, from: "barcode" });
      return true;
    }
    return false;
  };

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
      } catch (err) {
        if (!cancelled) setError(cameraErrorCopy(err));
      }

      // 2. A barcode reader for the formats asked for: the browser's own, else the
      // self-hosted fallback. Without a camera it is only worth loading for photo reads.
      if (cancelled) return;
      if (!streamRef.current && !ocr) { setEngine("none"); return; }
      const reader = await openReader(formats).catch(() => null);
      if (cancelled) return;
      readerRef.current = reader;
      setEngine(reader ? reader.kind : "none");
      setLive(reader ? reader.formats : []);
      if (reader && streamRef.current) scheduleScan();
    };

    const scheduleScan = () => {
      const reader = readerRef.current;
      if (cancelled || !reader) return;
      pollRef.current = window.setTimeout(scanFrame, POLL_MS[reader.kind]);
    };

    const scanFrame = async () => {
      if (cancelled) return;
      const video = videoRef.current;
      const reader = readerRef.current;
      if (pausedRef.current || !video || !reader || video.readyState < 2) {
        scheduleScan();
        return;
      }
      try {
        const found = await reader.detect(video);
        for (const r of found) {
          // A door-jamb Code 39 payload is not always the bare VIN, so the
          // shared reader decides what counts — not a second regex here.
          if (!pausedRef.current && takeBarcode(r.rawValue || "")) return;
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

  const runOcr = async (images: () => Promise<OcrFrame[]>, file?: File) => {
    if (!ocr) return;
    pausedRef.current = true;
    setOcrFailed(false);
    setChoice(null);
    setReading(ocr.ready() ? "reading" : "loading");
    try {
      // A photo of the door-jamb barcode is read as a barcode first: exact, and no text model to load.
      const reader = readerRef.current;
      if (file && reader) {
        const codes = await reader.detect(file).catch(() => []);
        for (const c of codes) if (takeBarcode(c.rawValue || "")) return;
      }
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
    if (file) void runOcr(() => framesFromFile(file), file);
  };

  const resume = () => {
    setOcrRead(null);
    setChoice(null);
    pausedRef.current = false;
  };

  const typeIt = () => { resume(); requestAnimationFrame(() => manualRef.current?.focus()); };

  const onManual = (value: string) => {
    const typed = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    setManual(typed);
    setChoice((c) => (c?.from === "typed" ? null : c));
    // Silence until they have typed a full VIN's worth, then say what
    // is wrong with it — a dead field that does nothing is worse.
    if (typed.length < 17) { setManualError(null); return; }
    const read = normalizeScannedVin(typed, "typed");
    if (read.ok) {
      if (read.checkDigit === "failed") { setManualError(CHECK_DIGIT_MESSAGE); return; }
      setManualError(null);
      // A typed VIN no check digit can verify waits for a press: one wrong key would still buy a lookup.
      if (read.checkDigit === "not_applicable") {
        setChoice({ reason: "unverified", proposals: [{ vin: read.vin, checkDigit: read.checkDigit, corrections: [], dropped: read.dropped }], from: "typed" });
        return;
      }
      accept(read.vin, "typed");
      return;
    }
    if (isChoiceReason(read.reason) && read.proposals.length) {
      setManualError(null);
      setChoice({ reason: read.reason, proposals: read.proposals, from: "typed" });
      return;
    }
    setManualError(read.message);
  };

  const busy = reading !== "idle";
  const supported = engine === "native" || engine === "fallback";
  const fallbackLoading = engine === "starting";

  return (
    <div className="fixed inset-0 z-50 bg-black text-white flex flex-col" role="dialog" aria-modal="true" aria-label="Scan VIN">
      {/* Top bar */}
      <div className="flex items-center justify-between px-4 h-14 flex-shrink-0 bg-black/60 backdrop-blur">
        <div className="flex items-center gap-2">
          <Camera className="h-6 w-6 flex-shrink-0 text-[#3BB4FF]" aria-hidden="true" />
          <div className="text-[15px] font-semibold">Scan VIN barcode</div>
        </div>
        <div className="flex items-center gap-1">
          {torchSupportedRef.current && (
            <button
              onClick={toggleTorch}
              className="h-11 w-11 rounded-full bg-white/10 flex items-center justify-center"
              aria-label="Toggle flashlight"
              aria-pressed={torch}
            >
              {torch ? <Zap className="h-6 w-6 text-amber-300" aria-hidden="true" /> : <ZapOff className="h-6 w-6" aria-hidden="true" />}
            </button>
          )}
          <button
            onClick={onClose}
            className="h-11 w-11 rounded-full bg-white/10 flex items-center justify-center"
            aria-label="Close scanner"
          >
            <X className="h-6 w-6" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Camera surface */}
      <div className="relative flex-1 overflow-hidden">
        {error ? (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <div className="max-w-sm text-center space-y-3">
              <CameraOff className="w-10 h-10 text-white/50 mx-auto" aria-hidden="true" />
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
          </>
        )}
        {/* Status */}
        {!ocrRead && !choice && (
          <div className="absolute bottom-6 left-0 right-0 px-6">
            {detected ? (
              <div className="mx-auto max-w-md rounded-xl bg-emerald-500 text-white px-4 py-3 text-center shadow-lg">
                <div className="text-[12px] font-bold uppercase tracking-label opacity-90">
                  VIN detected
                </div>
                <div className="font-mono font-bold text-lg tracking-wider">{detected}</div>
              </div>
            ) : !error ? (
              <div className="mx-auto max-w-md rounded-xl bg-white/10 backdrop-blur px-4 py-3 text-center" aria-live="polite" data-barcode-engine={engine}>
                <div className="flex items-center justify-center gap-2 text-sm">
                  {busy || fallbackLoading
                    ? <Loader2 className="h-5 w-5 flex-shrink-0 animate-spin text-[#3BB4FF]" aria-hidden="true" />
                    : <ScanLine className="h-5 w-5 flex-shrink-0 text-[#3BB4FF]" aria-hidden="true" />}
                  <span className="min-w-0">
                    {busy
                      ? reading === "loading" ? "Loading the text reader (first read only), then reading the VIN" : "Reading the printed VIN"
                      : fallbackLoading
                        ? "Starting the barcode reader"
                        : supported
                          ? ocr ? "Point at the VIN barcode, or frame the printed VIN and tap Read printed VIN" : "Point at the VIN barcode on the driver's door jamb"
                          : ocr ? "The barcode reader could not start. Frame the printed VIN and tap Read printed VIN, or type it below" : "Camera on. The barcode reader could not start, so type the 17 characters below"}
                  </span>
                </div>
                {live.length > 0 && !busy && (
                  <div className="mt-1 text-[12px] text-white/70">Reads {live.map((f) => FORMAT_LABEL[f] ?? f).join(", ")}</div>
                )}
                {ocrFailed && <div role="alert" className="mt-1 text-[12px] text-amber-300">The text reader could not read that photo. Try again closer to the plate, or type the VIN.</div>}
              </div>
            ) : ocrFailed ? (
              <div role="alert" className="mx-auto max-w-md rounded-xl bg-white/10 px-4 py-3 text-center text-[12px] text-amber-300">The text reader could not read that photo. Try again closer to the plate, or type the VIN.</div>
            ) : busy ? (
              <div className="mx-auto flex max-w-md items-center justify-center gap-2 rounded-xl bg-white/10 px-4 py-3 text-sm" aria-live="polite">
                <Loader2 className="h-5 w-5 flex-shrink-0 animate-spin text-[#3BB4FF]" aria-hidden="true" /> Reading the photo
              </div>
            ) : null}
          </div>
        )}
        {choice && (
          <div className="absolute inset-x-0 bottom-0 max-h-full overflow-y-auto p-3">
            <VinProposals
              dark
              reason={choice.reason}
              proposals={choice.proposals}
              onUse={(vin) => accept(vin, choice.from)}
              onDismiss={choice.from === "barcode" ? resume : () => { setChoice(null); manualRef.current?.focus(); }}
              dismissLabel={choice.from === "barcode" ? "Scan again" : "Edit what I typed"}
              className="mx-auto max-w-lg"
            />
          </div>
        )}
        {ocrRead && (
          <div className="absolute inset-x-0 bottom-0 max-h-full overflow-y-auto p-3">
            <VinOcrConfirm
              candidates={ocrRead.candidates}
              text={ocrRead.text}
              onConfirm={(vin) => { setOcrRead(null); accept(vin, "ocr"); }}
              onRetry={resume}
              onType={typeIt}
            />
          </div>
        )}
      </div>

      {/* Manual entry fallback — always available so nobody's stuck; hidden while the read is being checked, which offers Type it. */}
      {!ocrRead && (
        <div className="flex-shrink-0 p-4 bg-black/60 backdrop-blur">
          {ocr && (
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
          <label className="text-[12px] font-bold uppercase tracking-label text-white/70" htmlFor="vin-scanner-manual">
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
            spellCheck={false}
            onChange={(e) => onManual(e.target.value)}
            placeholder="17-character VIN"
            aria-describedby={manualError ? "vin-scanner-manual-error" : undefined}
            className="mt-1 w-full h-11 rounded-lg bg-white/10 border border-white/20 text-white px-3 font-mono text-[16px] tracking-widest text-center focus:outline-none focus:border-[#3BB4FF]"
          />
          {manualError && <p id="vin-scanner-manual-error" role="alert" className="mt-2 text-[13px] leading-[18px] text-amber-300">{manualError}</p>}
        </div>
      )}
    </div>
  );
};

export default VinBarcodeScanner;
