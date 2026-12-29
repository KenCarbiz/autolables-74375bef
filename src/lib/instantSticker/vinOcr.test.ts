import { afterEach, describe, expect, it, vi } from "vitest";
import {
  VIN_OCR_WHITELIST, confirmableVin, fakeVinOcrEngine, flattenForOcr, lazyVinOcr, likelyPolarity, loadTesseractEngine, lumaOf, ocrPreparations,
  ocrPreselect, readVin, readingFromTesseract, sameOriginTesseractPaths, stretchForOcr, tesseractWorkerOptions, vinOcrCandidates,
  type OcrReading, type VinOcrCandidate, type VinOcrEngine,
} from "./vinOcr";
import { FIXTURE_OCR_TEXT, READY_VIN } from "./fixtures/backend";

const tesseract = vi.hoisted(() => {
  const worker = { setParameters: vi.fn(async () => ({})), recognize: vi.fn(), terminate: vi.fn(async () => ({})) };
  return { worker, createWorker: vi.fn(async () => worker) };
});
vi.mock("tesseract.js", () => {
  const api = { createWorker: tesseract.createWorker, OEM: { LSTM_ONLY: 1 }, PSM: { SINGLE_BLOCK: "6" } };
  return { ...api, default: api };
});
afterEach(() => { tesseract.createWorker.mockClear(); tesseract.worker.setParameters.mockClear(); });

const VIN = "1HGCM82633A004352";
const text = (t: string, confidence = 85): OcrReading => ({ text: t, confidence });

describe("vinOcrCandidates", () => {
  it("passes a clean read through with its check digit confirmed", () => {
    const [top] = vinOcrCandidates(text(VIN));
    expect(top).toMatchObject({ vin: VIN, checkDigit: "passed", corrections: [] });
  });

  it("folds I, O and Q to 1, 0 and 0 and says where", () => {
    const [top] = vinOcrCandidates(text("IHGCM82633AOO4352"));
    expect(top.vin).toBe(VIN);
    expect(top.corrections).toEqual([
      { position: 1, read: "I", as: "1", kind: "fold" },
      { position: 12, read: "O", as: "0", kind: "fold" },
      { position: 13, read: "O", as: "0", kind: "fold" },
    ]);
    expect(vinOcrCandidates(text("1HGCM82633AQ04352"))[0]).toMatchObject({ vin: VIN, corrections: [{ position: 12, read: "Q", as: "0" }] });
  });

  it("keeps only the VIN alphabet and finds the VIN after a label, across a gap and inside noise", () => {
    expect(vinOcrCandidates(text(`VIN: ${VIN}`))[0]).toMatchObject({ vin: VIN, labelled: true });
    expect(vinOcrCandidates(text("1HGCM8263 3A004352"))[0].vin).toBe(VIN);
    expect(vinOcrCandidates(text(`MFD 05/03 ${VIN}  GVWR 2245KG`))[0].vin).toBe(VIN);
    expect(vinOcrCandidates(text(`*${VIN.toLowerCase()}*`))[0].vin).toBe(VIN);
  });

  it("ranks a passing check digit above a non-North-American reading above a failed one", () => {
    const ranked = vinOcrCandidates({ text: "", confidence: 80, lines: [
      { text: "1HGCM82643A004352", confidence: 95 },
      { text: "JN1BJ1CW0LW000029", confidence: 60 },
      { text: VIN, confidence: 60 },
    ] });
    expect(ranked.map((c) => c.checkDigit).slice(0, 2)).toEqual(["passed", "not_applicable"]);
    expect(ranked[0].vin).toBe(VIN);
    expect(ranked.find((c) => c.vin === "1HGCM82643A004352")?.checkDigit).toBe("failed");
  });

  it("offers a look-alike swap only when the check digit fails, below any reading that needs none", () => {
    const misread = "1HGCM8Z633A004352";
    const ranked = vinOcrCandidates(text(misread));
    const repaired = ranked.find((c) => c.vin === VIN);
    expect(repaired?.corrections).toEqual([{ position: 7, read: "Z", as: "2", kind: "repair" }]);
    expect(ranked.find((c) => c.vin === misread)?.checkDigit).toBe("failed");
    const both = vinOcrCandidates({ text: "", confidence: 80, lines: [{ text: misread, confidence: 80 }, { text: VIN, confidence: 80 }] });
    expect(both[0]).toMatchObject({ vin: VIN, corrections: [] });
    expect(vinOcrCandidates(text(VIN)).some((c) => c.corrections.some((f) => f.kind === "repair"))).toBe(false);
  });

  it("never proposes a letter in the last four characters, which are digits on every VIN with a check digit (UI2-03)", () => {
    // The plate reads 5N1DL1FS5TC000017, whose check digit fails. Swapping its 14th character, 0, for D would pass.
    const out = vinOcrCandidates(text("5N1DL1FS5TC000017"));
    expect(out.map((c) => c.vin)).not.toContain("5N1DL1FS5TC00D017");
    for (const c of out) for (const f of c.corrections) if (f.kind === "repair" && f.position >= 14) expect(f.as).toMatch(/[0-9]/);
    expect(out.find((c) => c.vin === "5N1DL1FS5TC000017")?.checkDigit).toBe("failed");
    // A letter read there is still turned back into the digit it stands for.
    const back = vinOcrCandidates(text("5N1DL1FS7TC00D017"));
    expect(back.find((c) => c.vin === READY_VIN)?.corrections).toEqual([{ position: 14, read: "D", as: "0", kind: "repair" }]);
  });

  it("offers the North American VIN a first character read as S stands for, for the person to pick", () => {
    const out = vinOcrCandidates(text(`S${READY_VIN.slice(1)}`));
    expect(out.map((c) => [c.vin, c.checkDigit])).toEqual(expect.arrayContaining([[`S${READY_VIN.slice(1)}`, "not_applicable"], [READY_VIN, "passed"]]));
    expect(out.find((c) => c.vin === READY_VIN)!.corrections).toEqual([{ position: 1, read: "S", as: "5", kind: "repair" }]);
    expect(ocrPreselect(out)).toEqual({ kind: "pick", why: "repaired" });
    // A reading that cannot be checked is never swapped anywhere else.
    expect(vinOcrCandidates(text("JN1BJ1CW0LW000029")).every((c) => c.corrections.every((f) => f.position === 1))).toBe(true);
  });

  it("prefers the swap at the character the engine doubted most", () => {
    const misread = "1HGCM8Z633A004352";
    const symbols = misread.split("").map((ch, i) => ({ text: ch, confidence: i === 6 ? 30 : 95 }));
    const ranked = vinOcrCandidates({ text: misread, confidence: 90, lines: [{ text: misread, confidence: 90, words: [{ text: misread, confidence: 90, symbols }] }] });
    expect(ranked[0].vin).toBe(VIN);
  });

  it("returns nothing for text with no 17-character run", () => {
    expect(vinOcrCandidates(text("INFINITI QX60 2026"))).toEqual([]);
    expect(vinOcrCandidates(text(""))).toEqual([]);
  });

  it("reads the fixture screen's canned dashboard text as the ready VIN", () => {
    const [top, second] = vinOcrCandidates(text(FIXTURE_OCR_TEXT));
    expect(top).toMatchObject({ vin: READY_VIN, checkDigit: "passed", labelled: true });
    expect(top.corrections.map((c) => c.read)).toEqual(["I", "O", "O", "O"]);
    expect(second.checkDigit).toBe("not_applicable");
  });
});

describe("confirmableVin", () => {
  it("accepts only what instant-vin would accept", () => {
    expect(confirmableVin("1hgcm82633a004352")).toEqual({ ok: true, vin: VIN, checkDigit: "passed" });
    expect(confirmableVin("JN1BJ1CW0LW000029")).toMatchObject({ ok: true, checkDigit: "not_applicable" });
    expect(confirmableVin("1HGCM82643A004352")).toEqual({ ok: false, reason: "check_digit" });
    expect(confirmableVin("1HGCM82633AO04352")).toEqual({ ok: false, reason: "characters" });
    expect(confirmableVin("1HGCM82633A00435")).toEqual({ ok: false, reason: "length" });
  });
});

describe("readVin and lazyVinOcr", () => {
  it("reads the tight crop first and the whole frame only when the crop held no VIN", async () => {
    const seen: unknown[] = [];
    const engine = fakeVinOcrEngine((image) => { seen.push(image); return text(image === "crop" ? "NO VIN HERE" : VIN); });
    const read = await readVin(engine, ["crop", "frame"]);
    expect(read.candidates[0].vin).toBe(VIN);
    expect(seen).toEqual(["crop", "frame"]);
    const direct = await readVin(fakeVinOcrEngine(VIN), ["crop", "frame"]);
    expect(direct.text).toBe(VIN);
  });

  it("keeps reading past a frame whose only VIN fails or cannot be checked, and pools what every frame saw", async () => {
    const seen: string[] = [];
    const answers: Record<string, string> = { a: "1HGCM82643A004352", b: "JN1BJ1CW0LW000029", c: VIN };
    const engine = fakeVinOcrEngine((image) => { seen.push(image as string); return text(answers[image as string]); });
    const read = await readVin(engine, ["a", "b", "c"]);
    expect(seen).toEqual(["a", "b", "c"]);
    expect(read.candidates[0]).toMatchObject({ vin: VIN, checkDigit: "passed" });
    expect(read.candidates.map((c) => c.vin)).toEqual(expect.arrayContaining(["JN1BJ1CW0LW000029"]));
    expect(read.text.split("\n")).toEqual(["1HGCM82643A004352", "JN1BJ1CW0LW000029", VIN]);
  });

  it("does not stop for a reading that passes only after a look-alike swap", async () => {
    const seen: string[] = [];
    // 5 read as S fails the check digit; swapping it back passes, but that is the reader's guess.
    const engine = fakeVinOcrEngine((image) => { seen.push(image as string); return text(image === "a" ? `S${READY_VIN.slice(1)}` : READY_VIN); });
    const read = await readVin(engine, ["a", "b"]);
    expect(seen).toEqual(["a", "b"]);
    expect(ocrPreselect(read.candidates)).toEqual({ kind: "verified", vin: READY_VIN });
  });

  it("prepares a lazy frame only when the read gets to it, and skips one that cannot be prepared", async () => {
    const later = vi.fn(() => "later");
    const read = await readVin(fakeVinOcrEngine(VIN), ["first", later]);
    expect(read.candidates[0].vin).toBe(VIN);
    expect(later).not.toHaveBeenCalled();
    const seen: unknown[] = [];
    await readVin(fakeVinOcrEngine((image) => { seen.push(image); return text(image === "b" ? VIN : ""); }), [() => null, "b"]);
    expect(seen).toEqual(["b"]);
  });

  it("loads the engine once, on the first read, and terminates it on dispose", async () => {
    const terminate = vi.fn(async () => {});
    const engine: VinOcrEngine = { recognize: async () => text(VIN), terminate };
    const load = vi.fn(async () => engine);
    const reader = lazyVinOcr(load);
    expect(load).not.toHaveBeenCalled();
    expect(reader.ready()).toBe(false);
    await reader.read(["a"]);
    await reader.read(["b"]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(reader.ready()).toBe(true);
    await reader.dispose();
    expect(terminate).toHaveBeenCalledTimes(1);
  });

  it("tries the load again after it failed", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(fakeVinOcrEngine(VIN));
    const reader = lazyVinOcr(load);
    await expect(reader.read(["a"])).rejects.toThrow("offline");
    expect((await reader.read(["a"])).candidates[0].vin).toBe(VIN);
  });
});

describe("readingFromTesseract", () => {
  it("flattens blocks into lines, words and symbols", () => {
    const reading = readingFromTesseract({
      text: `VIN ${VIN}\n`, confidence: 88,
      blocks: [{ paragraphs: [{ lines: [{ text: `VIN ${VIN}\n`, confidence: 88, words: [
        { text: "VIN", confidence: 90, symbols: [] },
        { text: VIN, confidence: 87, symbols: VIN.split("").map((c) => ({ text: c, confidence: 87 })) },
      ] }] }] }],
    });
    expect(reading.lines?.[0]).toMatchObject({ text: `VIN ${VIN}`, words: [{ text: "VIN" }, { text: VIN }] });
    expect(vinOcrCandidates(reading)[0]).toMatchObject({ vin: VIN, labelled: true, confidence: 0.87 });
  });
});

describe("the self-hosted text reader", () => {
  it("loads its worker, core and English model from this origin, never a CDN", async () => {
    const paths = sameOriginTesseractPaths();
    const origin = window.location.origin;
    expect(paths).toEqual({
      workerPath: `${origin}/ocr/tesseract-7.0.0/worker.min.js`,
      corePath: `${origin}/ocr/tesseract-core-7.0.0`,
      langPath: `${origin}/ocr/eng-4.0.0_best_int`,
    });
    await loadTesseractEngine();
    expect(tesseract.createWorker).toHaveBeenCalledTimes(1);
    const [lang, oem, options] = tesseract.createWorker.mock.calls[0] as unknown as [string, number, Record<string, unknown>];
    expect(lang).toBe("eng");
    expect(oem).toBe(1);
    expect(options).toMatchObject({ ...paths, workerBlobURL: false, cacheMethod: "none", gzip: true });
    expect(JSON.stringify(options)).not.toMatch(/jsdelivr|unpkg|cdn\./);
  });

  it("allows only the VIN alphabet, so I, O and Q never come back from the engine", async () => {
    expect(VIN_OCR_WHITELIST).toBe("ABCDEFGHJKLMNPRSTUVWXYZ0123456789");
    expect(/^[A-HJ-NPR-Z0-9]+$/.test(VIN_OCR_WHITELIST)).toBe(true);
    await loadTesseractEngine();
    expect(tesseract.worker.setParameters).toHaveBeenCalledWith(expect.objectContaining({ tessedit_char_whitelist: VIN_OCR_WHITELIST, tessedit_pageseg_mode: "6" }));
  });

  it("passes load progress through when asked", () => {
    const seen: unknown[] = [];
    const opts = tesseractWorkerOptions(sameOriginTesseractPaths(), (p) => seen.push(p)) as { logger?: (m: unknown) => void };
    opts.logger?.({ status: "loading language traineddata", progress: 0.5 });
    expect(seen).toEqual([{ status: "loading language traineddata", progress: 0.5 }]);
    expect("logger" in tesseractWorkerOptions(sameOriginTesseractPaths())).toBe(false);
  });

  it("still finds the label when the whitelist makes the engine print VIN as V1N", () => {
    expect(vinOcrCandidates(text(`V1N ${VIN}`))[0]).toMatchObject({ vin: VIN, labelled: true });
    expect(vinOcrCandidates(text(`VLN\n${VIN}`))[0]).toMatchObject({ vin: VIN, labelled: true });
  });
});

describe("ocrPreselect", () => {
  const cand = (vin: string, checkDigit: VinOcrCandidate["checkDigit"], repair = false): VinOcrCandidate => ({
    vin, checkDigit, corrections: repair ? [{ position: 7, read: "Z", as: "2", kind: "repair" }] : [], confidence: 0.9, score: 50, source: vin, labelled: false,
  });

  it("holds ready only the one reading whose check digit passes as printed", () => {
    expect(ocrPreselect([cand(VIN, "passed"), cand("JN1BJ1CW0LW000029", "not_applicable")])).toEqual({ kind: "verified", vin: VIN });
    expect(ocrPreselect([cand(VIN, "passed"), cand("1HGCM82633A004353", "passed", true)])).toEqual({ kind: "verified", vin: VIN });
  });

  it("asks the person when several pass, when the only pass is a look-alike swap, or when nothing can be checked", () => {
    expect(ocrPreselect([cand(VIN, "passed"), cand("5N1DL1FS7TC000017", "passed")])).toEqual({ kind: "pick", why: "several_verified" });
    expect(ocrPreselect([cand(VIN, "passed", true)])).toEqual({ kind: "pick", why: "repaired" });
    // Several readings that pass only after a swap are still not verified readings.
    expect(ocrPreselect([cand(VIN, "passed", true), cand("5N1DL1FS7TC000017", "passed", true)])).toEqual({ kind: "pick", why: "repaired" });
    expect(ocrPreselect([cand("JN1BJ1CW0LW000029", "not_applicable")])).toEqual({ kind: "pick", why: "unverified" });
    expect(ocrPreselect([cand("1HGCM82643A004352", "failed")])).toEqual({ kind: "pick", why: "failed" });
    expect(ocrPreselect([])).toEqual({ kind: "none" });
  });

  it("holds the fixture's dashboard read ready, since exactly one reading passes", () => {
    expect(ocrPreselect(vinOcrCandidates(text(FIXTURE_OCR_TEXT)))).toEqual({ kind: "verified", vin: READY_VIN });
  });
});

describe("preparing a photo for the text reader", () => {
  // A 120x40 plate: light strokes on dark metal, with a glare band brighter than the strokes' surroundings.
  const W = 120, H = 40;
  const plate = (): Uint8ClampedArray => {
    const luma = new Uint8ClampedArray(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const glare = x > 50 && x < 80 ? 130 : 0;
        const stroke = x % 12 >= 4 && x % 12 < 7 && y > 10 && y < 30;
        luma[y * W + x] = (stroke ? 150 : 40) + glare;
      }
    }
    return luma;
  };
  const strokeAt = (x: number, y: number) => x % 12 >= 4 && x % 12 < 7 && y > 10 && y < 30;

  it("reads luma from RGBA", () => {
    expect([...lumaOf(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]))]).toEqual([255, 0, 76]);
  });

  it("calls a dark scene light characters and a pale one dark characters", () => {
    expect(likelyPolarity(plate())).toBe("light_on_dark");
    expect(likelyPolarity(new Uint8ClampedArray(100).fill(220))).toBe("dark_on_light");
  });

  it("draws light strokes dark on white with the glare band flattened away", () => {
    const out = flattenForOcr(plate(), W, H, "light_on_dark", 6);
    // Inside the glare band the metal (170) is brighter than the strokes outside it (150), so no single threshold
    // separates them; yet every stroke comes out dark and every gap light.
    expect([16, 53, 64, 100].every((x) => strokeAt(x, 20)) && [2, 58, 62, 110].every((x) => !strokeAt(x, 20))).toBe(true);
    expect([16, 53, 64, 100].map((x) => out[20 * W + x])).toEqual([0, 0, 0, 0]);
    expect([2, 58, 62, 110].map((x) => out[20 * W + x])).toEqual([255, 255, 255, 255]);
  });

  it("splits the flattened copy into black and white", () => {
    const out = flattenForOcr(plate(), W, H, "light_on_dark", 6);
    expect(new Set(out)).toEqual(new Set([0, 255]));
  });

  it("stretches contrast without inverting", () => {
    const out = stretchForOcr(plate());
    expect(out[20 * W + 16]).toBeGreaterThan(out[20 * W + 2]);
  });

  it("offers the flattened light-stroke copy first for a dark scene and the plain stretch first for a pale one, each computed only when called", () => {
    const dark = ocrPreparations(plate(), W, H);
    expect(dark).toHaveLength(3);
    expect(dark[0]()[20 * W + 16]).toBe(0);
    const pale = new Uint8ClampedArray(W * H).map((_, i) => (strokeAt(i % W, Math.floor(i / W)) ? 30 : 230));
    const first = ocrPreparations(pale, W, H)[0]();
    expect(first[20 * W + 16]).toBe(0);
    expect(first[20 * W + 2]).toBe(255);
  });
});
