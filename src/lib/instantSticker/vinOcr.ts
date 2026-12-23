import { vinCheckDigit, type VinCheckDigit } from "@/lib/vinScan";

// Reading a printed VIN (dashboard plate, door-jamb label) from a photo.
//
// The OCR engine is injected. In the app it is tesseract.js, imported only
// when someone asks for a text read, so it never weighs on the page; tests
// pass a fake engine and need no network. The engine's raw text is never
// used as a VIN: it goes through vinOcrCandidates, which restricts it to the
// VIN alphabet, folds the three letters a VIN cannot hold, applies the North
// American check digit and ranks what is left. A person confirms the choice
// before anything is looked up.

export interface OcrSymbol { text: string; confidence: number }
export interface OcrWord { text: string; confidence: number; symbols?: OcrSymbol[] }
export interface OcrLine { text: string; confidence: number; words?: OcrWord[] }
/** Confidences are 0 to 100, as engines report them. */
export interface OcrReading { text: string; confidence: number | null; lines?: OcrLine[] }

export type OcrImage = HTMLCanvasElement | Blob | ImageData | string;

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
      if (/^V\.?I\.?N$/.test(current) || current === "VIN") {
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
    labelledNext = tokens.length === 0 && /\bV\.?I\.?N\b/i.test(line.text);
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
      if (checkDigit !== "failed") continue;
      // One look-alike swap that makes the check digit pass. Several can, and
      // each is a different VIN, so all are offered and none is preferred
      // beyond the engine's own doubt about the swapped character.
      for (let p = 0; p < 17; p++) {
        for (const alt of LOOKALIKE[vin[p]] ?? []) {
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

export async function readVin(engine: VinOcrEngine, images: OcrImage[], now: () => number = () => performance.now()): Promise<VinOcrRead> {
  const started = now();
  const texts: string[] = [];
  for (const image of images) {
    const reading = await engine.recognize(image);
    texts.push(reading.text.trim());
    const candidates = vinOcrCandidates(reading);
    // A tight crop of the plate is read first; the whole frame only when the crop held no VIN.
    if (candidates.length) return { candidates, text: texts.join("\n"), ms: now() - started };
  }
  return { candidates: [], text: texts.join("\n"), ms: now() - started };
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

/**
 * tesseract.js, fetched the first time a text read is asked for. Its worker,
 * WebAssembly core and English model load from the library's default CDN
 * (cdn.jsdelivr.net) on that first use.
 */
export async function loadTesseractEngine(): Promise<VinOcrEngine> {
  const mod = (await import("tesseract.js")) as TesseractModule & { default?: TesseractModule };
  // CommonJS: the bundler may hand back module.exports as default, named exports, or both.
  const api: TesseractModule = mod.default ?? mod;
  const worker = await api.createWorker("eng", api.OEM.LSTM_ONLY);
  await worker.setParameters({
    tessedit_pageseg_mode: api.PSM.SINGLE_BLOCK,
    // Letters and digits only; I, O and Q stay readable so they can be folded and reported rather than guessed by the engine.
    tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
    preserve_interword_spaces: "1",
  });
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
  read(images: OcrImage[]): Promise<VinOcrRead>;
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
