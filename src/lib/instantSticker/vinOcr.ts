import { vinCheckDigit, type VinCheckDigit } from "@/lib/vinScan";
import { absoluteBase, tesseractAssetPaths, type TesseractAssetPaths } from "./scanAssets";

// Reading a printed VIN (dashboard plate, door-jamb label) from a photo.
//
// The OCR engine is injected. In the app it is tesseract.js, imported only
// when someone asks for a text read, so it never weighs on the page; tests
// pass a fake engine and need no network. Its worker, core and English model
// are served by this app (scanAssets.ts), never by a CDN. The engine's raw
// text is never used as a VIN: it goes through vinOcrCandidates, which keeps
// the VIN alphabet, proposes 1 and 0 for the three letters a VIN cannot hold,
// applies the North American check digit and ranks what is left. A person
// confirms the choice before anything is looked up.

/** The characters a VIN may hold, and so the only ones the engine is allowed to report. */
export const VIN_OCR_WHITELIST = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789";

export interface OcrSymbol { text: string; confidence: number }
export interface OcrWord { text: string; confidence: number; symbols?: OcrSymbol[] }
export interface OcrLine { text: string; confidence: number; words?: OcrWord[] }
/** Confidences are 0 to 100, as engines report them. */
export interface OcrReading { text: string; confidence: number | null; lines?: OcrLine[] }

export type OcrImage = HTMLCanvasElement | Blob | ImageData | string;
/** An image, or one prepared only when the read gets to it (null when it cannot be). */
export type OcrFrame = OcrImage | (() => OcrImage | null);

export interface VinOcrEngine {
  recognize(image: OcrImage): Promise<OcrReading>;
  terminate(): Promise<void>;
}

export interface VinOcrCorrection {
  /** 1-based position in the VIN. */
  position: number;
  read: string;
  as: string;
  /** fold: I, O or Q, which no VIN contains. repair: a look-alike swapped because the check digit failed. */
  kind: "fold" | "repair";
}

export interface VinOcrCandidate {
  vin: string;
  checkDigit: VinCheckDigit;
  corrections: VinOcrCorrection[];
  /** 0 to 1, the engine's confidence in the characters this VIN came from; null when it gave none. */
  confidence: number | null;
  score: number;
  /** The engine's text the candidate was read from. */
  source: string;
  /** A "VIN" label was printed just before it. */
  labelled: boolean;
}

export interface VinOcrRead {
  candidates: VinOcrCandidate[];
  text: string;
  ms: number;
}

const FOLD: Record<string, string> = { I: "1", O: "0", Q: "0" };
// Pairs an engine confuses on stamped and printed plates. Both sides are legal
// VIN characters, so a swap is only ever proposed when the check digit fails,
// and only as a lower-ranked choice the person must pick.
const LOOKALIKE: Record<string, string[]> = {
  "0": ["D"], D: ["0"], "2": ["Z"], Z: ["2"], "5": ["S"], S: ["5"], "6": ["G"], G: ["6"], "8": ["B"], B: ["8"],
};
const MODEL_YEAR = /^[A-HJ-NPR-TV-Y1-9]$/;
const MAX_JOINED = 29;
const MAX_RUN = 40;

interface Token { text: string; confidence: number | null; symbols: OcrSymbol[] | null; labelBefore: boolean }

const tokensOf = (line: OcrLine, lineConfidence: number | null, labelledLine: boolean): Token[] => {
  const words: OcrWord[] = line.words?.length
    ? line.words
    : line.text.split(/\s+/).filter(Boolean).map((text) => ({ text, confidence: lineConfidence ?? -1 }));
  const out: Token[] = [];
  let label = labelledLine;
  for (const w of words) {
    const conf = typeof w.confidence === "number" && w.confidence >= 0 ? w.confidence : lineConfidence;
    const upper = w.text.toUpperCase();
    // A word like "VIN:5N1..." splits at the punctuation; symbol confidences follow the characters kept.
    const symbols = w.symbols && w.symbols.length === w.text.length ? w.symbols : null;
    let current = "";
    let currentSymbols: OcrSymbol[] = [];
    const flush = () => {
      if (!current) return;
      // Under the VIN whitelist the engine reports the printed label "VIN" as V1N or VLN.
      if (/^V[I1L]N$/.test(current)) {
        label = true;
      } else {
        out.push({ text: current, confidence: conf, symbols: symbols ? currentSymbols : null, labelBefore: label });
        label = false;
      }
      current = "";
      currentSymbols = [];
    };
    for (let i = 0; i < upper.length; i++) {
      const c = upper[i];
      if (/[A-Z0-9]/.test(c)) {
        current += c;
        if (symbols) currentSymbols.push(symbols[i]);
      } else flush();
    }
    flush();
  }
  return out;
};

interface Window {
  chars: string;
  aligned: boolean;
  single: boolean;
  confidence: number | null;
  symbols: Array<OcrSymbol | null>;
  labelled: boolean;
  source: string;
}

function windowsOf(tokens: Token[]): Window[] {
  const out: Window[] = [];
  for (let i = 0; i < tokens.length; i++) {
    let joined = "";
    const starts: number[] = [];
    const symbols: Array<OcrSymbol | null> = [];
    const confs: number[] = [];
    for (let j = i; j < tokens.length; j++) {
      starts.push(joined.length);
      joined += tokens[j].text;
      for (let k = 0; k < tokens[j].text.length; k++) symbols.push(tokens[j].symbols ? tokens[j].symbols![k] : null);
      if (tokens[j].confidence !== null) confs.push(tokens[j].confidence!);
      if (joined.length > MAX_RUN) break;
      if (joined.length < 17) continue;
      const ends = new Set(starts.slice(1).concat(joined.length));
      for (let off = 0; off + 17 <= joined.length; off++) {
        // A window that starts inside the first token but beyond its start
        // only belongs to the first run that begins there.
        if (j > i && off + 17 <= starts[starts.length - 1]) continue;
        out.push({
          chars: joined.slice(off, off + 17),
          aligned: starts.includes(off) && ends.has(off + 17),
          single: j === i && joined.length === 17,
          confidence: confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length / 100 : null,
          symbols: symbols.slice(off, off + 17),
          labelled: tokens[i].labelBefore && off === 0,
          source: tokens.slice(i, j + 1).map((t) => t.text).join(" "),
        });
      }
      if (joined.length >= MAX_JOINED) break;
    }
  }
  return out;
}

const score = (c: Omit<VinOcrCandidate, "score">, w: Window): number => {
  let s = 0;
  s += c.checkDigit === "passed" ? 40 : c.checkDigit === "not_applicable" ? 15 : -40;
  for (const fix of c.corrections) s -= fix.kind === "fold" ? 2 : 25;
  if (w.aligned) s += 10;
  if (w.single) s += 10;
  if (w.labelled) s += 8;
  if (!MODEL_YEAR.test(c.vin[9])) s -= 10;
  if (c.confidence !== null) s += Math.round(c.confidence * 20);
  return s;
};

/**
 * Every 17-character run of VIN characters the engine saw, folded, checked
 * and ranked best first. Duplicates keep their best reading. Nothing returned
 * here is looked up until a person confirms it.
 */
export function vinOcrCandidates(reading: OcrReading, limit = 5): VinOcrCandidate[] {
  const lines: OcrLine[] = reading.lines?.length
    ? reading.lines
    : reading.text.split(/\r?\n/).map((text) => ({ text, confidence: reading.confidence ?? -1 }));
  const best = new Map<string, VinOcrCandidate>();
  const offer = (c: VinOcrCandidate) => {
    const prior = best.get(c.vin);
    if (!prior || prior.score < c.score) best.set(c.vin, c);
  };

  let labelledNext = false;
  for (const line of lines) {
    const conf = typeof line.confidence === "number" && line.confidence >= 0 ? line.confidence : reading.confidence;
    const tokens = tokensOf(line, conf, labelledNext);
    // A label alone on its line ("VIN") marks the line after it.
    labelledNext = tokens.length === 0 && /\bV\.?[I1L]\.?N\b/i.test(line.text);
    for (const w of windowsOf(tokens)) {
      const corrections: VinOcrCorrection[] = [];
      let vin = "";
      for (let p = 0; p < 17; p++) {
        const ch = w.chars[p];
        const as = FOLD[ch];
        if (as) corrections.push({ position: p + 1, read: ch, as, kind: "fold" });
        vin += as ?? ch;
      }
      const checkDigit = vinCheckDigit(vin);
      const base = { vin, checkDigit, corrections, confidence: w.confidence, source: w.source, labelled: w.labelled };
      offer({ ...base, score: score(base, w) });
      if (checkDigit === "passed") continue;
      // One look-alike swap that makes the check digit pass. Several can, and
      // each is a different VIN, so all are offered and none is preferred
      // beyond the engine's own doubt about the swapped character. A reading
      // that cannot be checked is tried only at the first character: a 5 read
      // as S (or a 2 as Z) turns a North American VIN into one that seems to
      // come from elsewhere, and so escapes its check digit.
      for (let p = 0; p < (checkDigit === "failed" ? 17 : 1); p++) {
        for (const alt of LOOKALIKE[vin[p]] ?? []) {
          // A VIN that carries a check digit ends in four digits (49 CFR 565.15: the last four characters
          // are numeric for every vehicle type), so a letter is never proposed there.
          if (p >= 13 && !/[0-9]/.test(alt)) continue;
          const repaired = vin.slice(0, p) + alt + vin.slice(p + 1);
          if (vinCheckDigit(repaired) !== "passed") continue;
          const fixes = [...corrections.filter((f) => f.position !== p + 1), { position: p + 1, read: w.chars[p], as: alt, kind: "repair" as const }];
          const candidate = { ...base, vin: repaired, checkDigit: "passed" as const, corrections: fixes.sort((a, b) => a.position - b.position) };
          const doubt = w.symbols[p] ? (100 - w.symbols[p]!.confidence) / 10 : 0;
          offer({ ...candidate, score: score(candidate, w) + Math.round(doubt) });
        }
      }
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score || a.vin.localeCompare(b.vin)).slice(0, limit);
}

/** Whether a VIN typed or picked on the confirm step may be looked up. */
export function confirmableVin(raw: string): { ok: true; vin: string; checkDigit: VinCheckDigit } | { ok: false; reason: "length" | "characters" | "check_digit" } {
  const vin = String(raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (vin.length !== 17) return { ok: false, reason: "length" };
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return { ok: false, reason: "characters" };
  const checkDigit = vinCheckDigit(vin);
  return checkDigit === "failed" ? { ok: false, reason: "check_digit" } : { ok: true, vin, checkDigit };
}

export type OcrPick = "several_verified" | "repaired" | "unverified" | "failed";

/**
 * Which reading, if any, the confirm step may hold ready. Only a single
 * reading whose check digit passes, read as printed (a fold of I, O or Q
 * aside), is preselected; it still waits for the person's tap. When several
 * pass, when the only pass needs a look-alike swap, or when nothing can be
 * checked, nothing is selected and the person picks or types the VIN. A
 * reading that passes only after a swap is never counted as verified, however
 * many of them there are.
 */
export function ocrPreselect(candidates: VinOcrCandidate[]): { kind: "verified"; vin: string } | { kind: "pick"; why: OcrPick } | { kind: "none" } {
  if (!candidates.length) return { kind: "none" };
  const verified = candidates.filter((c) => c.checkDigit === "passed");
  // A look-alike swap is this reader's guess, not what the plate showed, so it never outranks a reading that passes as printed.
  const asRead = verified.filter((c) => !c.corrections.some((f) => f.kind === "repair"));
  if (asRead.length === 1) return { kind: "verified", vin: asRead[0].vin };
  if (asRead.length > 1) return { kind: "pick", why: "several_verified" };
  if (verified.length) return { kind: "pick", why: "repaired" };
  return { kind: "pick", why: candidates.some((c) => c.checkDigit === "not_applicable") ? "unverified" : "failed" };
}

const passesAsRead = (c: VinOcrCandidate): boolean => c.checkDigit === "passed" && !c.corrections.some((f) => f.kind === "repair");

/**
 * Reads the images in order (the tight crop of the plate before the whole
 * frame, and each in the preparations most likely to suit it first) and stops
 * at the first one that holds a VIN whose check digit passes as printed.
 * Otherwise every reading's candidates are pooled, each VIN keeping its best.
 */
export async function readVin(engine: VinOcrEngine, images: OcrFrame[], now: () => number = () => performance.now()): Promise<VinOcrRead> {
  const started = now();
  const texts: string[] = [];
  const pooled = new Map<string, VinOcrCandidate>();
  const ranked = () => [...pooled.values()].sort((a, b) => b.score - a.score || a.vin.localeCompare(b.vin)).slice(0, 5);
  for (const frame of images) {
    const image = typeof frame === "function" ? frame() : frame;
    if (image === null) continue;
    const reading = await engine.recognize(image);
    const said = reading.text.trim();
    if (said && !texts.includes(said)) texts.push(said);
    const candidates = vinOcrCandidates(reading);
    for (const c of candidates) {
      const prior = pooled.get(c.vin);
      if (!prior || prior.score < c.score) pooled.set(c.vin, c);
    }
    if (candidates.some(passesAsRead)) return { candidates: ranked(), text: texts.join("\n"), ms: now() - started };
  }
  return { candidates: ranked(), text: texts.join("\n"), ms: now() - started };
}

// Preparing a photo for the text reader. A dashboard plate is light stamped
// characters on dark metal under uneven windshield light; a door-jamb label
// is dark print on a pale sticker. The engine reads dark strokes on white
// best, so each frame is offered as a plain contrast stretch and as a
// flattened copy (the local background subtracted, which removes the glare
// gradient) for each stroke polarity, most likely first.

export type OcrPolarity = "dark_on_light" | "light_on_dark";

/** Luma (BT.601) of RGBA pixels. */
export function lumaOf(rgba: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length / 4);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j++) out[j] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  return out;
}

const percentile = (values: ArrayLike<number>, q: number): number => {
  const hist = new Uint32Array(256);
  for (let i = 0; i < values.length; i++) hist[Math.max(0, Math.min(255, Math.round(values[i])))] += 1;
  const target = values.length * q;
  let acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= target) return v; }
  return 255;
};

/** A plain contrast stretch: the darkest 2% to black and the brightest 2% to white. */
export function stretchForOcr(luma: Uint8ClampedArray): Uint8ClampedArray {
  const lo = percentile(luma, 0.02);
  const hi = percentile(luma, 0.98);
  const span = Math.max(1, hi - lo);
  const out = new Uint8ClampedArray(luma.length);
  for (let i = 0; i < luma.length; i++) out[i] = ((luma[i] - lo) * 255) / span;
  return out;
}

/** The mean of the (2r+1) square around each pixel, edges clamped, from a summed-area table. */
function boxMean(src: ArrayLike<number>, w: number, h: number, r: number): Float32Array {
  const sat = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x];
      sat[(y + 1) * (w + 1) + x + 1] = sat[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const sum = sat[y1 * (w + 1) + x1] - sat[y0 * (w + 1) + x1] - sat[y1 * (w + 1) + x0] + sat[y0 * (w + 1) + x0];
      out[y * w + x] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/** The background radius for an image: wide against a character, narrow against the frame. */
export const flattenRadius = (w: number, h: number): number => Math.max(6, Math.min(60, Math.round(Math.min(w, h) / 26)));

/** Otsu's threshold: the grey level that best splits the histogram into two classes. */
export function otsuThreshold(values: Uint8ClampedArray): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < values.length; i++) hist[values[i]] += 1;
  let sum = 0;
  for (let v = 0; v < 256; v++) sum += v * hist[v];
  let below = 0, sumBelow = 0, best = 0, at = 127;
  for (let t = 0; t < 256; t++) {
    below += hist[t];
    if (!below) continue;
    const above = values.length - below;
    if (!above) break;
    sumBelow += t * hist[t];
    const between = below * above * (sumBelow / below - (sum - sumBelow) / above) ** 2;
    if (between > best) { best = between; at = t; }
  }
  return at;
}

/**
 * Strokes of the given polarity, drawn black on white with the lighting
 * removed: each pixel is compared with the mean around it, so a glare band or
 * a shadow across the plate no longer swallows the characters in it. The
 * result is split into black and white at Otsu's threshold, because the soft
 * halo the subtraction leaves around a stroke is enough to make the engine
 * see an extra character.
 */
export function flattenForOcr(luma: Uint8ClampedArray, w: number, h: number, polarity: OcrPolarity, radius = flattenRadius(w, h)): Uint8ClampedArray {
  // Two box passes approximate a Gaussian background.
  const bg = boxMean(boxMean(luma, w, h, radius), w, h, radius);
  const diff = new Float32Array(luma.length);
  for (let i = 0; i < luma.length; i++) diff[i] = Math.max(0, polarity === "light_on_dark" ? luma[i] - bg[i] : bg[i] - luma[i]);
  const top = Math.max(1, percentile(diff, 0.995));
  const soft = new Uint8ClampedArray(luma.length);
  for (let i = 0; i < luma.length; i++) soft[i] = (diff[i] * 255) / top;
  const cut = otsuThreshold(soft);
  const out = new Uint8ClampedArray(luma.length);
  for (let i = 0; i < luma.length; i++) out[i] = soft[i] > cut ? 0 : 255;
  return out;
}

/** A dark scene (a plate through the windshield) most likely holds light characters. */
export const likelyPolarity = (luma: Uint8ClampedArray): OcrPolarity => (percentile(luma, 0.5) < 110 ? "light_on_dark" : "dark_on_light");

/** The preparations of one frame, most likely to read first. Each is computed only when called. */
export function ocrPreparations(luma: Uint8ClampedArray, w: number, h: number): Array<() => Uint8ClampedArray> {
  const stretched = () => stretchForOcr(luma);
  const flat = (polarity: OcrPolarity) => () => flattenForOcr(luma, w, h, polarity);
  return likelyPolarity(luma) === "light_on_dark"
    ? [flat("light_on_dark"), stretched, flat("dark_on_light")]
    : [stretched, flat("dark_on_light"), flat("light_on_dark")];
}

interface TesseractWordLike { text: string; confidence: number; symbols?: Array<{ text: string; confidence: number }> }
interface TesseractLineLike { text: string; confidence: number; words?: TesseractWordLike[] }
interface TesseractPageLike {
  text: string;
  confidence: number;
  blocks?: Array<{ paragraphs?: Array<{ lines?: TesseractLineLike[] }> }> | null;
}

export function readingFromTesseract(page: TesseractPageLike): OcrReading {
  const lines: OcrLine[] = [];
  for (const block of page.blocks ?? []) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        lines.push({
          text: line.text.replace(/\n$/, ""),
          confidence: line.confidence,
          words: (line.words ?? []).map((w) => ({
            text: w.text,
            confidence: w.confidence,
            symbols: w.symbols?.map((s) => ({ text: s.text, confidence: s.confidence })),
          })),
        });
      }
    }
  }
  return { text: page.text, confidence: page.confidence, lines: lines.length ? lines : undefined };
}

type TesseractModule = typeof import("tesseract.js");

/** The text reader's files on this app's own origin. */
export const sameOriginTesseractPaths = (): TesseractAssetPaths =>
  tesseractAssetPaths(absoluteBase(import.meta.env.BASE_URL, window.location.href));

export interface OcrLoadProgress {
  /** The library's own step name, for example "loading tesseract core" or "loading language traineddata". */
  status: string;
  /** 0 to 1. */
  progress: number;
}

/** The options handed to tesseract.js createWorker: every file from the given paths, nothing from a CDN. */
export function tesseractWorkerOptions(paths: TesseractAssetPaths, onProgress?: (p: OcrLoadProgress) => void) {
  return {
    workerPath: paths.workerPath,
    corePath: paths.corePath,
    langPath: paths.langPath,
    // A classic worker loaded from this origin. The library's default wraps it in a blob: worker.
    workerBlobURL: false,
    // The model is fetched from this origin when the reader starts (the browser's HTTP cache may keep it); nothing is written to IndexedDB.
    cacheMethod: "none",
    gzip: true,
    ...(onProgress ? { logger: (m: { status?: string; progress?: number }) => onProgress({ status: String(m.status ?? ""), progress: Number(m.progress ?? 0) }) } : {}),
  } as const;
}

/** The engine settings for a VIN plate: one block of text, VIN characters only. */
export const tesseractVinParameters = (psm: string) => ({
  tessedit_pageseg_mode: psm,
  tessedit_char_whitelist: VIN_OCR_WHITELIST,
  preserve_interword_spaces: "1",
});

/**
 * tesseract.js, imported the first time a text read is asked for. Its worker,
 * WebAssembly core and English model are served by this app (scanAssets.ts).
 */
export async function loadTesseractEngine(paths: TesseractAssetPaths = sameOriginTesseractPaths(), onProgress?: (p: OcrLoadProgress) => void): Promise<VinOcrEngine> {
  const mod = (await import("tesseract.js")) as TesseractModule & { default?: TesseractModule };
  // CommonJS: the bundler may hand back module.exports as default, named exports, or both.
  const api: TesseractModule = mod.default ?? mod;
  const worker = await api.createWorker("eng", api.OEM.LSTM_ONLY, tesseractWorkerOptions(paths, onProgress) as Parameters<TesseractModule["createWorker"]>[2]);
  await worker.setParameters(tesseractVinParameters(api.PSM.SINGLE_BLOCK) as Parameters<typeof worker.setParameters>[0]);
  return {
    async recognize(image) {
      const { data } = await worker.recognize(image as Parameters<typeof worker.recognize>[0], {}, { text: true, blocks: true });
      return readingFromTesseract(data as unknown as TesseractPageLike);
    },
    async terminate() {
      await worker.terminate();
    },
  };
}

export interface VinOcrReader {
  read(images: OcrFrame[]): Promise<VinOcrRead>;
  /** True once the engine has loaded, so the screen can say when the first read will be slower. */
  ready(): boolean;
  dispose(): Promise<void>;
}

/** One engine per screen, created on the first read and reused after it. */
export function lazyVinOcr(load: () => Promise<VinOcrEngine> = loadTesseractEngine): VinOcrReader {
  let engine: Promise<VinOcrEngine> | null = null;
  let loaded = false;
  return {
    async read(images) {
      if (!engine) {
        engine = load().then((e) => { loaded = true; return e; });
        engine.catch(() => { engine = null; });
      }
      return readVin(await engine, images);
    },
    ready: () => loaded,
    async dispose() {
      const e = engine;
      engine = null;
      loaded = false;
      if (e) await (await e.catch(() => null))?.terminate();
    },
  };
}

/** A canned engine for the fixture screen and tests: it returns the given text for any image. */
export function fakeVinOcrEngine(answer: string | OcrReading | ((image: OcrImage) => OcrReading), delayMs = 0): VinOcrEngine {
  return {
    async recognize(image) {
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      if (typeof answer === "function") return answer(image);
      return typeof answer === "string" ? { text: answer, confidence: 80 } : answer;
    },
    async terminate() {},
  };
}
